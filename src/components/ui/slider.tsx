import { Slider as SliderPrimitive } from "@base-ui/react/slider"
import { cn } from "@/lib/utils"

/**
 * shadcn (Nova) Slider over Base UI, one thumb. `aria-label` names the thumb's
 * range input (the element the e2e tests and the keyboard reach), and
 * `thumbRef` hands that input to a caller that wants to blur it.
 */
function Slider({
  className,
  "aria-label": ariaLabel,
  thumbRef,
  ...props
}: Omit<SliderPrimitive.Root.Props<number>, "aria-label"> & {
  "aria-label"?: string
  thumbRef?: React.Ref<HTMLInputElement>
}) {
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn("group/slider relative flex h-5 min-w-0 touch-none items-center select-none data-disabled:opacity-50", className)}
      {...props}
    >
      {/* Centre alignment (Base UI's default) needs no measurement: "edge" kept the thumb and fill hidden
          until it had measured the track, which never happened in a hidden tab panel. px-2 (8px) is half the
          size-4 thumb's 16px width (e2e SPM-93 measures both), so the thumb stays inside the slider box at min and max; change them together. */}
      <SliderPrimitive.Control className="flex h-full w-full items-center px-2">
        {/* The track on the panel is a resting control boundary: exempt from 3:1 (owner rule). */}
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="relative h-1.5 w-full grow rounded-full bg-muted"
        >
          {/* The fill is 2.41:1 on the track in Light: exempt from 3:1 (owner, 2026-12-04);
              the thumb marks the value and the fill keeps the Telegram-blue accent. */}
          <SliderPrimitive.Indicator
            data-slot="slider-range"
            className="rounded-full bg-primary"
          />
          <SliderPrimitive.Thumb
            data-slot="slider-thumb"
            inputRef={thumbRef}
            getAriaLabel={ariaLabel ? () => ariaLabel : undefined}
            className="block size-4 rounded-full border border-accent-ink bg-card shadow-sm transition-[box-shadow] outline-none has-focus-visible:ring-3 has-focus-visible:ring-ring data-disabled:cursor-not-allowed"
          />
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}

export { Slider }
