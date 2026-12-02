/** Drops the inert tooltip trigger's generated id and marker from rendered markup, so markup tests compare the control's own contract. */
export function stripTooltipIds(markup: string): string {
  return markup.replace(/ id="base-ui-[^"]*"| data-base-ui-tooltip-trigger=""/g, "");
}
