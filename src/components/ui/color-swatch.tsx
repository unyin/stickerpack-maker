import * as React from "react"
import { cn } from "@/lib/utils"
import { Input } from "./input"

/**
 * A colour swatch: the shadcn Input frame (soft --border, card ground, focus
 * ring) around the OS colour picker (SPEC §2). The native input stays the
 * picking UI; only its frame is Nova's.
 */
function ColorSwatch({ className, ...props }: Omit<React.ComponentProps<"input">, "type">) {
  return (
    <Input
      type="color"
      className={cn("h-8 w-9 shrink-0 cursor-pointer p-0.5", className)}
      {...props}
    />
  )
}

export { ColorSwatch }
