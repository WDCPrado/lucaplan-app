import { cn } from "@/lib/utils"

const HEIGHTS = [42, 68, 95]

export function BrandBars({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none flex items-end gap-[7%]", className)}>
      {HEIGHTS.map((height, i) => (
        <span key={height} className="flex-1 origin-bottom -skew-x-[14deg]" style={{ height: `${height}%` }}>
          <i className="brand-bar block size-full bg-remaining" style={{ animationDelay: `${i * 110}ms` }} />
        </span>
      ))}
    </div>
  )
}
