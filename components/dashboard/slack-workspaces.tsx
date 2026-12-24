"use client";

import { useState } from "react";
import posthog from "posthog-js";
import { toast } from "sonner";

import { useSites } from "@/components/dashboard/sites-provider";
import { useSlackWorkspaces } from "@/components/dashboard/use-slack-workspaces";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { SlackWorkspace } from "@/lib/types";

export function SlackWorkspaces() {
  const { sites, refresh } = useSites();
  const { result, reload } = useSlackWorkspaces();

  return (
    <section className="space-y-4">
      <h2 className="text-base font-medium text-foreground">Slack workspaces</h2>
      {!result ? (
        <div className="h-16 animate-pulse rounded-lg border bg-muted/40" />
      ) : result.error ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-destructive">{result.error}</p>
          <Button variant="outline" className="h-8 px-3" onClick={() => void reload()}>
            Retry
          </Button>
        </div>
      ) : !result.workspaces.length ? (
        <p className="text-sm text-muted-foreground">
          No workspaces yet. Connect one from a site&apos;s Slack tab.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {result.workspaces.map((workspace) => (
            <WorkspaceRow
              key={workspace.id}
              workspace={workspace}
              siteNames={sites.filter((site) => site.slackConnectionId === workspace.id).map((site) => site.name)}
              onRemoved={async () => {
                await Promise.all([reload(), refresh()]);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function WorkspaceRow({
  workspace,
  siteNames,
  onRemoved,
}: {
  workspace: SlackWorkspace;
  siteNames: string[];
  onRemoved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);

  const handleRemove = async () => {
    setIsRemoving(true);
    try {
      const res = await fetch(`/api/slack/disconnect?connection_id=${workspace.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || data.error) {
        toast.error(data.error ?? "Could not remove the workspace. Please try again.");
        return;
      }
      posthog.capture("slack_workspace_removed", { site_count: siteNames.length });
      toast.success(`${workspace.name} removed`);
      setOpen(false);
      await onRemoved();
    } catch {
      toast.error("Could not remove the workspace. Please try again.");
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{workspace.name}</p>
        <p className="text-xs text-muted-foreground">
          {siteNames.length ? `Used by ${siteNames.join(", ")}` : "Not used by any site"}
        </p>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger render={<Button variant="outline" className="h-9 shrink-0 px-4" />}>
          Remove workspace
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {workspace.name}?</DialogTitle>
            <DialogDescription>
              {siteNames.length
                ? `Visitor messages from ${siteNames.join(", ")} will stop reaching Slack, including in open chats.`
                : "None of your sites use this workspace."}{" "}
              Crolyo is also uninstalled from Slack, unless another Crolyo account uses this workspace.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={isRemoving} />}>Cancel</DialogClose>
            <Button variant="destructive" disabled={isRemoving} onClick={() => void handleRemove()}>
              {isRemoving ? "Removing…" : "Remove workspace"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}
