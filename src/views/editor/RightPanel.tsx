// The Editor's right panel (S10, SPM-50): the aside, its tab row and the three
// tab panels. The markup is what tabSet built in editor.ts at 11bacb6: the
// same ids, classes and aria wiring, so editor.css applies unchanged. The shown
// tab is `controller.rightTab` (controller state, so it survives a remount); a
// tab click is the controller's `surfaceRightTab`. The whole aside is hidden
// with no session (today's `layersPanel.hidden = current === null`). SPM-56:
// the three leaves are the Button `leaf` variant, the same component the tools
// panel's tabs use; the 240px column and the leaves' shape stay in editor.css.
import type { ReactElement } from "react";
import { Button } from "../../components/ui/button";
import { editorController as controller, type RightTab } from "../../editor/app/editor-controller";
import { Tip } from "../../components/Tip";
import { ActionsPanel } from "./ActionsPanel";
import { EmojiPanel } from "./EmojiPanel";
import { modifierClickLabel } from "../../platform";
import { LayersPanel } from "./LayersPanel";
import { TabLabel } from "./TabLabel";
import { useToolsBodyScroll } from "./use-tools-body-scroll";

const TABS: readonly { name: RightTab; label: string; title: string }[] = [
  {
    name: "layers",
    label: "Layers",
    title: `Layers — The layer stack, base at the bottom; click a row to select a layer (${modifierClickLabel("-")} toggles)`,
  },
  {
    name: "actions",
    label: "Actions",
    title: "Actions — Every undoable action this session, oldest first (read-only for now)",
  },
  { name: "emoji", label: "Emoji", title: "Emoji — The sticker's Emoji String; 1–20 emoji, empty allowed" },
];

const BODIES: Record<RightTab, (rightTab: RightTab) => ReactElement> = {
  layers: (rightTab) => <LayersPanel rightTab={rightTab} />,
  actions: (rightTab) => <ActionsPanel rightTab={rightTab} />,
  emoji: () => <EmojiPanel />,
};

export function RightPanel() {
  const rightTab = controller.rightTab;
  const bodyScroll = useToolsBodyScroll(rightTab);
  // The Emoji leaf hides in Thumbnail mode (owner decision 2026-11-25); the
  // controller recomputes it before every notify (the pre-notify step).
  const emojiHidden = controller.emojiLeafHidden === true;
  return (
    <aside className="editor-layers" aria-label="Layers, actions and emoji" hidden={controller.session === null}>
      <div className="editor-tabrow" role="tablist" aria-label="Layers, actions and emoji">
        {TABS.map(({ name, label, title }) => (
          <Tip key={name} text={title}>
            <Button
              variant="leaf"
              size="xs"
              className="editor-tool-tab"
              type="button"
              role="tab"
              id={`editor-layer-tab-${name}`}
              aria-selected={rightTab === name}
              aria-controls={`editor-layer-panel-${name}`}
              hidden={name === "emoji" && emojiHidden}
              onClick={() => controller.surfaceRightTab(name)}
            >
              <TabLabel text={label} />
            </Button>
          </Tip>
        ))}
      </div>
      <div className="editor-tools-body" ref={bodyScroll}>
        {TABS.map(({ name }) => (
          <section
            key={name}
            className="editor-tabpanel"
            role="tabpanel"
            id={`editor-layer-panel-${name}`}
            aria-labelledby={`editor-layer-tab-${name}`}
            hidden={rightTab !== name}
          >
            {BODIES[name](rightTab)}
          </section>
        ))}
      </div>
    </aside>
  );
}
