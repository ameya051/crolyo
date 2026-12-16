import { cn } from "@/lib/utils";

// The Crolyo mark: an open C with a message dot in its opening. The C is
// always brand orange; the dot uses currentColor so it follows the theme's
// text colour. Static copies live in public/logo.svg and app/icon.svg.
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={cn("size-8 shrink-0 text-foreground", className)}>
      <path
        d="M46.14 17.86A20 20 0 1 0 46.14 46.14"
        fill="none"
        stroke="var(--brand)"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <circle cx="50" cy="32" r="5.5" fill="currentColor" />
    </svg>
  );
}
