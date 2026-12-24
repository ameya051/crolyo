"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon, CheckIcon } from "lucide-react";
import { toast } from "sonner";

import { useSites } from "@/components/dashboard/sites-provider";
import { EmbedSnippet } from "@/components/dashboard/embed-snippet";
import { Reveal } from "@/components/dashboard/reveal";
import { SlackConnectOptions } from "@/components/dashboard/slack-connect-options";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_SITES_PER_USER } from "@/lib/validations/site";
import posthog from "posthog-js";

export default function NewSitePage() {
  const { sites, createSite } = useSites();
  const router = useRouter();
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [color, setColor] = useState("#f97316");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [created, setCreated] = useState<{ id: string; name: string; domain: string } | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !domain.trim()) {
      toast.error("Add a site name and a domain to continue.");
      return;
    }

    setIsSubmitting(true);
    const result = await createSite({
      name: name.trim(),
      domain: domain.trim(),
      primaryColor: color,
    });
    setIsSubmitting(false);

    if (result.error || !result.site) {
      toast.error(result.error ?? "Could not create site.");
      return;
    }

    posthog.capture("site_created", { site_id: result.site.id });
    setCreated({
      id: result.site.id,
      name: result.site.name,
      domain: result.site.domain,
    });
    toast.success("Site created", {
      description: "Next, connect Slack and drop the widget on your site.",
    });
  };

  if (created) {
    return (
      <Reveal className="mx-auto max-w-2xl space-y-8">
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-slack-green">
            <CheckIcon className="size-5" />
          </span>
          <div>
            <h1 className="font-display text-3xl font-medium text-foreground">
              {created.name} is ready
            </h1>
            <p className="text-xs text-muted-foreground">{created.domain}</p>
          </div>
        </div>

        <Card className="[--card-spacing:1.5rem]">
          <CardHeader>
            <CardTitle>1. Add the widget to your site</CardTitle>
            <CardDescription>
              Paste this before the closing body tag on every page where you want chat
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmbedSnippet siteId={created.id} />
          </CardContent>
        </Card>

        <Card className="[--card-spacing:1.5rem]">
          <CardHeader>
            <CardTitle>2. Connect Slack</CardTitle>
            <CardDescription>
              So visitor messages land in a channel your team already watches
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SlackConnectOptions
              siteId={created.id}
              onLinked={() => router.push(`/sites/${created.id}?tab=slack`)}
            />
          </CardContent>
        </Card>

        <div className="flex items-center justify-between">
          <Link href="/overview" className={buttonVariants({ variant: "ghost", className: "h-9 gap-1.5 px-3" })}>
            <ArrowLeftIcon className="size-4" />
            Back to overview
          </Link>
          <Button
            variant="outline"
            className="h-9 px-4"
            onClick={() => window.location.href = "/overview"}
          >
            Done
          </Button>
        </div>
      </Reveal>
    );
  }

  if (sites.length >= MAX_SITES_PER_USER) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="font-display text-3xl font-medium text-foreground">
          You&apos;ve reached the {MAX_SITES_PER_USER}-site limit
        </h1>
        <p className="text-sm text-muted-foreground">
          Delete a site you no longer use from its Settings tab to add another.
        </p>
        <Link href="/overview" className={buttonVariants({ variant: "outline", className: "h-9 gap-1.5 px-3" })}>
          <ArrowLeftIcon className="size-4" />
          Back to overview
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <div>
        <h1 className="font-display text-3xl font-medium text-foreground">
          Add a new site
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Start with the basics. You can tune the widget and Slack routing next.
        </p>
      </div>

      <Card className="[--card-spacing:1.5rem]">
        <form onSubmit={handleCreate} className="space-y-5">
          <CardHeader>
            <CardTitle>Site details</CardTitle>
            <CardDescription>How your site shows up in the dashboard</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Site name</Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Acme Store"
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="domain">Primary domain</Label>
              <Input
                id="domain"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="acmestore.com"
                className="text-sm"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="color">Widget brand color</Label>
              <div className="flex items-center gap-2">
                <input
                  id="color"
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="size-9 shrink-0 cursor-pointer rounded-lg border border-border bg-background p-1"
                  aria-label="Pick brand color"
                />
                <Input value={color} onChange={(e) => setColor(e.target.value)} className="font-mono text-sm" />
              </div>
            </div>
          </CardContent>
          <div className="flex items-center justify-between gap-3 px-6 pb-6">
            <Link href="/overview" className={buttonVariants({ variant: "ghost", className: "h-9 px-3" })}>
              Cancel
            </Link>
            <Button type="submit" disabled={isSubmitting} className="h-9 px-4">
              {isSubmitting ? "Creating…" : "Create site"}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
