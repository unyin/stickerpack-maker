// The IPC contract between the webview and the Rust core: every Tauri
// command name the frontend invokes (found by parsing src/) must be
// registered in src-tauri/src/lib.rs's generate_handler!, and vice versa.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const coreModule = "@tauri-apps/api/core";

function visit(node: ts.Node, check: (node: ts.Node) => void): void {
  check(node);
  node.forEachChild((child) => visit(child, check));
}

function unsupported(node: ts.Node, reason: string): never {
  const source = node.getSourceFile();
  const { line } = source.getLineAndCharacterOfPosition(node.getStart());
  throw new Error(`${source.fileName}:${line + 1}: ${reason}: ${node.getText()}`);
}

function frontendCommands(): Set<string> {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const glob = new Bun.Glob("**/*.{ts,tsx,mts,cts}");
  const files = [...glob.scanSync({ cwd: src, absolute: true })];
  // Only local bindings matter. No need to load declarations from dependencies.
  const program = ts.createProgram(files, { noResolve: true, noLib: true, jsx: ts.JsxEmit.Preserve });
  const checker = program.getTypeChecker();
  const commands = new Set<string>();

  function collectCalls(binding: ts.Identifier, canForward: boolean): void {
    const symbol = checker.getSymbolAtLocation(binding);
    if (!symbol) unsupported(binding, "cannot resolve Tauri command binding");
    visit(binding.getSourceFile(), (node) => {
      if (!ts.isIdentifier(node) || node.text !== binding.text || node === binding) return;
      const parent = node.parent;
      const referenced = ts.isShorthandPropertyAssignment(parent)
        ? checker.getShorthandAssignmentValueSymbol(parent)
        : ts.isExportSpecifier(parent)
          ? checker.getExportSpecifierLocalTargetSymbol(parent)
          : checker.getSymbolAtLocation(node);
      if (referenced !== symbol) return;
      if (!ts.isCallExpression(parent) || parent.expression !== node) {
        unsupported(node, "Tauri command binding must be called directly");
      }
      const command = parent.arguments[0];
      if (command && ts.isStringLiteralLike(command)) {
        commands.add(command.text);
        return;
      }

      // The Editor's binary IPC wrapper passes its first parameter straight to
      // invoke. Follow that private function's call sites, and reject dynamic
      // command arguments that do not have this shape.
      const statement = parent.parent;
      const body = statement.parent;
      const wrapper = body.parent;
      if (canForward && command && ts.isIdentifier(command) &&
          ts.isReturnStatement(statement) && ts.isBlock(body) && body.statements.length === 1 &&
          ts.isFunctionDeclaration(wrapper) && wrapper.name && ts.isSourceFile(wrapper.parent) &&
          !wrapper.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) &&
          checker.getSymbolAtLocation(command)?.valueDeclaration === wrapper.parameters[0]) {
        collectCalls(wrapper.name, false);
        return;
      }
      unsupported(parent, "expected a literal Tauri command or a private forwarding function");
    });
  }

  for (const source of program.getSourceFiles()) {
    visit(source, (node) => {
      if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
          (node.text === "__TAURI_INTERNALS__" || node.text === "__TAURI__")) {
        unsupported(node, "use a named Tauri core import so command calls can be checked");
      }
      if (!ts.isStringLiteralLike(node) ||
          (node.text !== coreModule && node.text !== "@tauri-apps/api")) return;
      if (node.text !== coreModule || !ts.isImportDeclaration(node.parent) || node.parent.moduleSpecifier !== node) {
        unsupported(node, "expected a named import from Tauri core");
      }
      const clause = node.parent.importClause;
      const bindings = clause?.namedBindings;
      if (clause?.name || !bindings || !ts.isNamedImports(bindings)) {
        unsupported(node, "expected named imports from Tauri core");
      }
      for (const specifier of bindings.elements) {
        if ((specifier.propertyName ?? specifier.name).text === "invoke") {
          collectCalls(specifier.name, true);
        }
      }
    });
  }
  return commands;
}

function registeredCommands(): Set<string> {
  const rust = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")
    // Feature-gated handlers carry a cfg attribute (the e2e seams, SPM-110);
    // strip it so the entry list stays a plain comma-separated path list.
    .replace(/#\[cfg\([^)]*\)\]\s*/g, "");
  const handlers = [...rust.matchAll(/\.invoke_handler\(\s*tauri::generate_handler!\s*\[([^\]]*)\]\s*\)/g)];
  expect(handlers).toHaveLength(1);
  const entries = handlers[0][1].trim().replace(/,$/, "").split(",");
  return new Set(entries.map((entry) => {
    const path = entry.trim();
    if (!/^(?:\w+::)*\w+$/.test(path)) throw new Error(`Unsupported generate_handler! entry: ${entry}`);
    return path.split("::").at(-1)!;
  }));
}

test("the webview's Tauri commands match the registered Rust handlers", () => {
  const frontend = frontendCommands();
  const rust = registeredCommands();
  expect({
    missingRustHandlers: [...frontend].filter((name) => !rust.has(name)).sort(),
    rustOnlyHandlers: [...rust].filter((name) => !frontend.has(name)).sort(),
  }).toEqual({
    missingRustHandlers: [],
    // SPM-67 registered these; SPM-68 will wire them to the webview.
    rustOnlyHandlers: ["clipboard_get_image", "clipboard_set_image"],
  });
});
