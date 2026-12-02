import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:ring-3 focus-visible:ring-ring active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "border-accent-ink bg-primary text-primary-foreground hover:bg-[var(--accent-hover)]",
        /* aria-pressed paints a pressed toggle (the Editor's Guide and its tool
           buttons): the accent-ink boundary and label, the state look the app
           carried in editor.css until SPM-56. */
        outline:
          "border-input bg-card hover:bg-background aria-expanded:bg-background aria-pressed:border-accent-ink aria-pressed:text-accent-ink",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-background aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        destructive: "tone-danger tone-surface",
        success: "tone-success tone-surface",
        link: "text-accent-ink underline underline-offset-4",
        leaf: "justify-start border-border bg-background text-muted-foreground hover:text-foreground aria-selected:bg-secondary aria-selected:text-secondary-foreground aria-selected:font-semibold",
      },
      size: {
        default:
          "h-9 gap-1.5 px-[11.25px] has-data-[icon=inline-end]:pr-[9px] has-data-[icon=inline-start]:pl-[9px]",
        xs: "h-[27px] gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-[31.5px] gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        /* The Editor's one-row toolbar spacing (SPM-56): ten text actions
           have to sit on one line at the window's 1100px floor, which the Nova
           default's 11.25px side padding cannot do (measured: see SPEC §2).
           The sizes are the 2026-12-01 Nova defaults scaled by 1.125 (owner pick,
           2026-12-02, SPM-95), so the compact button is 36px tall with 4.5px
           of side padding. */
        compact:
          "h-9 gap-1 px-[4.5px] has-data-[icon=inline-end]:pr-[4.5px] has-data-[icon=inline-start]:pl-[4.5px]",
        lg: "h-[40.5px] gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-9",
        "icon-xs":
          "size-[27px] rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-[31.5px] rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-[40.5px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
