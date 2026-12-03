import { ArrowUpIcon, XIcon } from "lucide-react";
import { readableTextOn } from "@/widget/contrast";

interface WidgetPreviewProps {
  primaryColor: string;
  welcomeMessage: string;
  siteName: string;
}

// Static mirror of widget/chat.tsx. Uses fixed zinc colors (not theme tokens)
// because the real widget always renders light, whatever the host page theme.
export function WidgetPreview({ primaryColor, welcomeMessage, siteName }: WidgetPreviewProps) {
  const onColor = readableTextOn(primaryColor);
  const initial = siteName.trim().charAt(0).toUpperCase() || "?";

  return (
    <div className="relative overflow-hidden rounded-xl border border-border bg-muted/30 p-5">
      <div className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-muted-foreground/30" />
        <span className="size-2 rounded-full bg-muted-foreground/30" />
        <span className="size-2 rounded-full bg-muted-foreground/30" />
        <span className="ml-2 text-xs text-muted-foreground">{siteName}</span>
      </div>

      <div className="relative mt-4 h-72 rounded-lg border border-border bg-background/60">
        <div className="absolute bottom-4 right-4 flex w-64 flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,.04),0_12px_40px_rgba(0,0,0,.12)]">
          <div className="flex items-center gap-2.5 border-b border-zinc-100 px-3 py-2.5">
            <span
              className="flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
              style={{ backgroundColor: `color-mix(in srgb, ${primaryColor} 12%, #fff)`, color: primaryColor }}
            >
              {initial}
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-xs font-semibold">{siteName}</p>
              <p className="flex items-center gap-1 text-[10px] text-zinc-500">
                <span className="size-1.5 rounded-full bg-green-500" />
                Typically replies in a few minutes
              </p>
            </div>
            <XIcon className="ml-auto size-3.5 text-zinc-500" />
          </div>
          <div className="flex flex-col gap-2 p-3">
            <div className="max-w-[85%] rounded-2xl rounded-bl-md bg-zinc-100 px-3 py-2 text-xs">{welcomeMessage}</div>
            <div
              className="ml-auto max-w-[75%] rounded-2xl rounded-br-md px-3 py-2 text-xs"
              style={{ backgroundColor: primaryColor, color: onColor }}
            >
              Hi! Quick question about pricing.
            </div>
          </div>
          <div className="px-2.5">
            <div className="flex items-center gap-2 rounded-xl border border-zinc-200 py-1 pl-3 pr-1">
              <span className="flex-1 text-xs text-zinc-400">Write a message…</span>
              <span
                className="flex size-6 items-center justify-center rounded-full opacity-40"
                style={{ backgroundColor: primaryColor, color: onColor }}
              >
                <ArrowUpIcon className="size-3.5" />
              </span>
            </div>
          </div>
          <p className="py-1.5 text-center text-[10px] text-zinc-400">
            Made by <span className="font-semibold text-zinc-500">Crolyo</span>
          </p>
        </div>
      </div>
    </div>
  );
}
