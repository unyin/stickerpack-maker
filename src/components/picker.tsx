import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { Tip } from "./Tip";
import { Command, CommandInput, CommandItem, CommandList } from "./ui/command";

interface PickerProps<T> {
  label: string;
  placeholder?: string;
  tooltip?: string;
  emptyText: string;
  items: readonly T[];
  value: T | null;
  itemKey(item: T): string;
  itemText(item: T): string;
  match(items: readonly T[], query: string): readonly T[];
  onPick(item: T): void;
  renderItem?(item: T): ReactNode;
  fieldStyle?(item: T): CSSProperties;
  rootRef?: Ref<HTMLDivElement>;
  inputRef?: Ref<HTMLInputElement>;
  disabled?: boolean;
  releaseFocusOnPick?: boolean;
  kind: "font" | "pack";
}

/** Search is temporary; the field displays the committed choice again when it closes. */
export function Picker<T>({
  label, placeholder, tooltip, emptyText, items, value, itemKey, itemText, match, onPick,
  renderItem, fieldStyle, rootRef, inputRef, disabled, releaseFocusOnPick, kind,
}: PickerProps<T>) {
  const listId = useId();
  const input = useRef<HTMLInputElement | null>(null);
  const [editing, setEditing] = useState<{ text: string; query: string } | null>(null);
  const [highlight, setHighlight] = useState("");
  const open = editing !== null && !disabled;
  const shown = open ? match(items, editing.query) : [];
  const keyOf = (item: T) => `item:${itemKey(item)}`;
  const active = shown.findIndex((item) => keyOf(item) === highlight);
  const text = value === null ? "" : itemText(value);
  // The font list is detached from the panel body's scroller (see the root's className below), so it does not move
  // when that body scrolls. While it is open, a scroll that moves the field closes it, rather than leaving the list
  // behind as the field slides away; a scroll inside the list moves nothing and keeps it open (SPM-107).
  const detached = kind === "font";
  useEffect(() => {
    if (!open || !detached) return;
    const field = input.current;
    if (!field) return;
    const start = field.getBoundingClientRect();
    const onScroll = () => {
      const now = field.getBoundingClientRect();
      if (now.top !== start.top || now.left !== start.left) setEditing(null);
    };
    // Element scrolls do not bubble, but a capturing listener on the document sees every one of them.
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, [open, detached]);
  // A choice made outside the field — a remembered pack, a pack created inline
  // — closes an open list, so the field shows the committed choice again. The
  // imperative combobox's select() did this; a pick from the list is already
  // closed by its own dismiss().
  const shownValue = useRef(value);
  useEffect(() => {
    if (shownValue.current === value) return;
    shownValue.current = value;
    setEditing(null);
  }, [value]);

  function show(selectText: boolean) {
    if (open || disabled) return;
    setEditing({ text, query: "" });
    setHighlight(value === null ? "" : keyOf(value));
    if (selectText) input.current?.select();
  }

  function dismiss() {
    setEditing(null);
    if (releaseFocusOnPick) input.current?.blur();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (!open && (event.key === "Enter" || event.key === "ArrowDown")) {
      show(true);
    } else if (open && event.key === "Escape") {
      dismiss();
      event.stopPropagation();
    } else if (open && (event.key === "PageDown" || event.key === "PageUp")) {
      const step = event.key === "PageDown" ? 10 : -10;
      const item = shown[Math.min(shown.length - 1, Math.max(0, active + step))];
      if (item !== undefined) setHighlight(keyOf(item));
    } else return;
    event.preventDefault();
  }

  return (
    <Command
      ref={rootRef}
      label={label}
      shouldFilter={false}
      vimBindings={false}
      value={open ? highlight : ""}
      onValueChange={setHighlight}
      // The font root is deliberately NOT positioned (a block, so the popup's static position is
      // right under the field): the popup's containing block is then outside the panel body, whose
      // shrunk-window scroll mode (overflow, SPM-95) cannot clip it. It stays a DOM descendant.
      className={`size-auto min-w-0 overflow-visible rounded-none! bg-transparent p-0 ${detached ? "block" : "relative"}`}
      data-picker={kind}
    >
      <Tip text={tooltip}>
        <CommandInput
          ref={(node) => {
            input.current = node;
            if (typeof inputRef === "function") inputRef(node);
            else if (inputRef) inputRef.current = node;
          }}
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          disabled={disabled}
          value={open ? editing.text : text}
          style={open || value === null ? undefined : fieldStyle?.(value)}
          onFocus={() => show(true)}
          onClick={() => show(true)}
          onBlur={() => setEditing(null)}
          onKeyDown={onKeyDown}
          onValueChange={(query) => {
            setEditing({ text: query, query });
            const first = match(items, query)[0];
            setHighlight(first === undefined ? "" : keyOf(first));
          }}
        />
      </Tip>
      <div
        hidden={!open}
        className={`absolute z-30 mt-1 overflow-hidden rounded-lg border border-input bg-popover shadow-lg ${
          detached ? "w-[300px]" : "top-full left-0 w-full"
        }`}
        data-picker-popup={kind}
        onMouseDown={(event) => {
          // Keep the search field focused while choosing; leave the scrollbar draggable.
          if ((event.target as Element).closest("[cmdk-item]")) event.preventDefault();
        }}
      >
        <CommandList id={listId} label={label} className="max-h-[min(240px,45vh)]">
          {shown.map((item) => (
            <CommandItem
              key={keyOf(item)}
              value={keyOf(item)}
              // cmdk writes data-selected on EVERY item ("false" on the rest), so the
              // highlight matches the value: one item is painted, not the whole list.
              // The rows are flush with the popup's sides (owner, 2026-12-02, SPM-102): square ends, and
              // the popup's own rounded corners (overflow-hidden above) trim the first and last row.
              // The save dialog is a dialog-content, whose rule rounds every command item: beaten here.
              className="cursor-pointer rounded-none! in-data-[slot=dialog-content]:rounded-none! data-[selected=true]:shadow-[inset_3px_0_var(--accent-ink)]"
              onSelect={() => {
                dismiss();
                if (value === null || itemKey(value) !== itemKey(item)) onPick(item);
              }}
            >
              {renderItem?.(item) ?? itemText(item)}
            </CommandItem>
          ))}
          {open && shown.length === 0 && <p role="status" className="m-0 px-3 py-1.5 text-muted-foreground">{emptyText}</p>}
        </CommandList>
      </div>
    </Command>
  );
}
