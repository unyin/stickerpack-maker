// One question at a time (SPM-115, SPEC §6; owner 2026-12-09): the sharing
// behind the Editor's Unsaved changes question (src/shared/shared-question.ts).
// No DOM is needed to test it — what the helper shares is a promise, so a
// question answered by hand shows who joins whom. The real question, and the
// joined close and quit, are tests/e2e/quit-guard.e2e.ts's.
import { expect, test } from "bun:test";
import { sharedQuestionSlot } from "../src/shared/shared-question";

/** A question answered by hand: `ask()` opens one, `answer(value)` closes it. */
function question(): { ask: () => Promise<boolean>; answer: (value: boolean) => void; asked: () => number } {
  let asked = 0;
  let settle: ((value: boolean) => void) | null = null;
  const slot = sharedQuestionSlot<boolean, "unsaved">({
    unsaved: () => {
      asked += 1;
      return new Promise<boolean>((resolve) => {
        settle = resolve;
      });
    },
  });
  const ask = slot.unsaved;
  const answer = (value: boolean): void => {
    const resolve = settle;
    settle = null;
    resolve?.(value);
  };
  return { ask, answer, asked: () => asked };
}

test("a second asker joins the open question instead of asking again", async () => {
  const q = question();
  const editor = q.ask(); // Close, opening another image, the Pack Manager's open
  const quit = q.ask(); // a close or quit held under that same question
  expect(q.asked(), "one question, not two").toBe(1);
  expect(quit, "the same promise").toBe(editor);
  q.answer(true);
  expect(await editor).toBe(true);
  expect(await quit).toBe(true);
});

test("the one answer answers every asker: keep editing keeps them all out", async () => {
  const q = question();
  const editor = q.ask();
  const quit = q.ask();
  q.answer(false);
  expect(await editor).toBe(false);
  expect(await quit).toBe(false);
});

test("the next question after one is answered asks afresh", async () => {
  const q = question();
  const first = q.ask();
  q.answer(true);
  expect(await first).toBe(true);
  const second = q.ask();
  expect(q.asked()).toBe(2);
  expect(second).not.toBe(first);
  q.answer(false);
  expect(await second).toBe(false);
});

test("a question that fails frees the slot, so the next ask is a new one", async () => {
  let asked = 0;
  const slot = sharedQuestionSlot<boolean, "unsaved">({
    unsaved: (): Promise<boolean> => {
      asked += 1;
      return Promise.reject(new Error("no dialog to show"));
    },
  });
  const ask = slot.unsaved;
  await expect(ask()).rejects.toThrow("no dialog to show");
  await expect(ask()).rejects.toThrow("no dialog to show");
  expect(asked, "the failure did not leave a dead promise in the slot").toBe(2);
});

/** The Editor's two questions with one slot between them, answered by hand. */
function twoKinds(): {
  unsaved: () => Promise<boolean>;
  goneOrigin: () => Promise<boolean>;
  answer: (value: boolean) => void;
  asked: () => readonly string[];
} {
  let asked: string[] = [];
  let settle: ((value: boolean) => void) | null = null;
  const open = (kind: string) => (): Promise<boolean> => {
    asked = [...asked, kind];
    return new Promise<boolean>((resolve) => {
      settle = resolve;
    });
  };
  const slot = sharedQuestionSlot<boolean, "unsaved" | "goneOrigin">({
    unsaved: open("unsaved"),
    goneOrigin: open("goneOrigin"),
  });
  const answer = (value: boolean): void => {
    const resolve = settle;
    settle = null;
    resolve?.(value);
  };
  return { unsaved: slot.unsaved, goneOrigin: slot.goneOrigin, answer, asked: () => asked };
}

test("the two questions share one slot: the other kind joins the open question", async () => {
  // The Editor's Close opened "Sticker no longer exists"; a Cmd+Q then finds a
  // dirty session (an undo ran under the dialog) and would ask the unsaved
  // question. It joins the one on screen instead.
  const q = twoKinds();
  const editor = q.goneOrigin();
  const quit = q.unsaved();
  expect(q.asked(), "one question, and it is the one already up").toEqual(["goneOrigin"]);
  expect(quit, "the same promise, not a second question above it").toBe(editor);
  q.answer(true);
  expect(await editor, "Close anyway").toBe(true);
  expect(await quit, "answers the held close or quit too: it proceeds").toBe(true);
});

test("the shared slot's one answer keeps every asker of both kinds", async () => {
  const q = twoKinds();
  const editor = q.goneOrigin();
  const quit = q.unsaved();
  q.answer(false);
  expect(await editor, "Keep editing").toBe(false);
  expect(await quit, "keeps the app open as well").toBe(false);
});

test("after a shared answer each kind opens its own question again", async () => {
  const q = twoKinds();
  const first = q.goneOrigin();
  q.answer(false);
  expect(await first).toBe(false);
  const second = q.unsaved();
  expect(q.asked(), "the slot is free, so the next ask is a new question of its own kind").toEqual([
    "goneOrigin",
    "unsaved",
  ]);
  expect(second).not.toBe(first);
  q.answer(true);
  expect(await second).toBe(true);
});
