import type { Ref } from "react";
import { Picker } from "../../components/picker";
import { cssFontFamily, matchFonts } from "./geometry";

const faceOf = (family: string) => ({ fontFamily: `${cssFontFamily(family)}, var(--font-ui)` });

export function FontPicker({
  ref, fonts, family, disabled, tooltip, onPick,
}: {
  ref: Ref<HTMLDivElement>;
  fonts: readonly string[];
  family: string;
  disabled: boolean;
  tooltip: string;
  onPick(family: string): void;
}) {
  return (
    <Picker
      rootRef={ref}
      kind="font"
      label="Font"
      emptyText="No font matches."
      items={fonts}
      value={family || null}
      itemKey={(font) => font}
      itemText={(font) => font}
      match={matchFonts}
      renderItem={(font) => <span style={faceOf(font)}>{font}</span>}
      fieldStyle={faceOf}
      disabled={disabled}
      tooltip={tooltip}
      releaseFocusOnPick
      onPick={onPick}
    />
  );
}
