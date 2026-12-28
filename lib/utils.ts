import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        "display",
        "title",
        "callout",
        "large-title",
        "hero",
        "title-1",
        "title-3",
        "headline",
        "body",
        "subheadline",
        "footnote",
        "caption",
        "screen-title",
      ],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
