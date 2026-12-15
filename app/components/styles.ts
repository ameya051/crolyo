import { buttonVariants } from "@/components/ui/button";

/* Shared class strings for the marketing pages. */

export const primaryCta = buttonVariants({ className: "h-10 px-5" });

export const secondaryCta = buttonVariants({ variant: "outline", className: "h-10 px-5" });

export const eyebrow = "tracking-wide text-sm font-medium uppercase leading-4 text-brand";

/* Homepage: pill buttons, chevron links and big tight headlines. */

export const pillPrimary =
  "inline-flex h-11 items-center justify-center rounded-full bg-brand px-6 text-[15px] font-medium text-white transition-[background-color,transform] duration-200 hover:bg-[#ea6a0c] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/30";

export const pillSecondary =
  "inline-flex h-11 items-center justify-center rounded-full border border-foreground/15 px-6 text-[15px] font-medium text-foreground transition-[background-color,transform] duration-200 hover:bg-foreground/5 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-foreground/15";

export const chevronLink =
  "group inline-flex items-center gap-1 text-[17px] font-medium text-brand hover:underline underline-offset-4";

export const displayHeading = "text-[40px] font-semibold leading-[1.05] tracking-[-0.035em] sm:text-6xl lg:text-7xl";

export const sectionLead = "text-lg leading-relaxed text-muted-foreground sm:text-xl md:text-2xl md:leading-snug";

export const tileEyebrow = "text-sm font-semibold text-muted-foreground";
