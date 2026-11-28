"use client";

import { useEffect, useRef } from "react";
import posthog from "posthog-js";

import { Topbar } from "@/components/dashboard/topbar";
import { SitesProvider } from "@/components/dashboard/sites-provider";
import { Toaster } from "@/components/ui/sonner";
import type { DashboardUser } from "@/components/dashboard/user-menu";

function PostHogIdentity({ user }: { user: DashboardUser }) {
  const identifiedUserId = useRef<string | null>(null);

  useEffect(() => {
    if (identifiedUserId.current === user.id) return;

    if (identifiedUserId.current) {
      posthog.reset();
    }

    posthog.identify(user.id, {
      name: user.fullName,
      ...(user.email ? { email: user.email } : {}),
    });
    identifiedUserId.current = user.id;
  }, [user.email, user.fullName, user.id]);

  return null;
}

export function DashboardShell({ user, children }: { user: DashboardUser; children: React.ReactNode }) {
  return (
    <SitesProvider>
      <PostHogIdentity user={user} />
      <div className="min-h-screen bg-background text-foreground">
        <Topbar user={user} />
        <main className="mx-auto min-h-[calc(100vh-3.5rem)] w-full max-w-5xl border-x border-border px-4 py-8 sm:px-6 lg:px-8">{children}</main>
        <Toaster richColors position="bottom-right" />
      </div>
    </SitesProvider>
  );
}
