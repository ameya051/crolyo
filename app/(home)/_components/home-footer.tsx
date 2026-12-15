import Link from "next/link";
import Image from "next/image";
import { ModeToggle } from "@/components/ui/mode-toggle";

const columns = [
  {
    title: "Product",
    links: [
      { label: "Features", href: "/#features" },
      { label: "AI agent", href: "/#ai-agent" },
      { label: "Pricing", href: "/pricing" },
    ],
  },
  {
    title: "Get started",
    links: [
      { label: "Sign up", href: "/signup" },
      { label: "Log in", href: "/signin" },
      { label: "Install guide", href: "/docs/install" },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Docs", href: "/docs" },
      { label: "llms.txt", href: "/llms.txt" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Terms", href: "/terms" },
      { label: "Privacy", href: "/privacy" },
      { label: "Refund policy", href: "/refund" },
    ],
  },
];

/* Small, quiet footer in the tile grey. */
export function HomeFooter() {
  return (
    <footer className="bg-tile text-xs text-muted-foreground">
      <div className="mx-auto max-w-6xl px-5 md:px-6">
        <div className="grid grid-cols-2 gap-8 border-b border-border py-10 sm:grid-cols-4">
          {columns.map((column) => (
            <div key={column.title}>
              <p className="mb-3 font-semibold text-foreground">{column.title}</p>
              <ul className="flex flex-col gap-2.5">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="transition-colors hover:text-foreground hover:underline">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="flex flex-col items-center justify-between gap-4 py-5 sm:flex-row">
          <div className="flex items-center gap-2">
            <Image src="/logo.png" alt="" width={20} height={20} className="size-5 object-contain" />
            <p>
              Copyright &copy; {new Date().getFullYear()} Crolyo. Made by{" "}
              <a
                href="https://ameyashr.in"
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground transition-opacity hover:opacity-70"
              >
                Ameya
              </a>
              .
            </p>
          </div>
          <ModeToggle />
        </div>
      </div>
    </footer>
  );
}
