import { LOGO_PATH } from "@/lib/logo"

export function LogoMark() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 32 32"
      fill="currentColor"
      className="size-7 shrink-0 text-primary"
    >
      <path d={LOGO_PATH} />
    </svg>
  )
}
