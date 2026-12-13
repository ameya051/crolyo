import { cn } from "@/lib/utils";

type Tone = "success" | "muted" | "warning" | "brand";

interface StatusBadgeProps {
  tone: Tone;
  children: React.ReactNode;
  dot?: boolean;
  /** Only for work that is actually in progress, like a source being indexed. */
  pulse?: boolean;
  className?: string;
}

// Quiet status: the dot carries the color, the label stays in a text role.
const textClasses: Record<Tone, string> = {
  success: "text-foreground",
  muted: "text-muted-foreground",
  warning: "text-amber-700 dark:text-amber-400",
  brand: "text-foreground",
};

const dotClasses: Record<Tone, string> = {
  success: "bg-slack-green",
  muted: "bg-muted-foreground/60",
  warning: "bg-amber-500 dark:bg-amber-400",
  brand: "bg-brand",
};

export function StatusBadge({ tone, children, dot = true, pulse, className }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-2 text-xs font-medium whitespace-nowrap",
        textClasses[tone],
        className
      )}
    >
      {dot ? (
        <span className="relative flex size-2">
          {pulse ? (
            <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-75 motion-reduce:hidden", dotClasses[tone])} />
          ) : null}
          <span className={cn("relative inline-flex size-2 rounded-full", dotClasses[tone])} />
        </span>
      ) : null}
      {children}
    </span>
  );
}
