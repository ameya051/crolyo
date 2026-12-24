"use client";

import { useState } from "react";
import { MessageSquareIcon, PlugIcon } from "lucide-react";
import posthog from "posthog-js";
import { toast } from "sonner";

import { useSites } from "@/components/dashboard/sites-provider";
import { useSlackWorkspaces } from "@/components/dashboard/use-slack-workspaces";
import { Button } from "@/components/ui/button";

/**
 * Ways to connect a site to Slack: reuse a workspace the user already connected, or go through
 * Slack to add one. If the workspaces can't be loaded, adding one still works.
 */
export function SlackConnectOptions({
  siteId,
  currentWorkspaceId = null,
  onLinked,
}: {
  siteId: string;
  /** Left out of the list when changing workspace. */
  currentWorkspaceId?: string | null;
  onLinked?: () => void;
}) {
  const { linkSlackWorkspace } = useSites();
  const { result } = useSlackWorkspaces();
  const [linkingId, setLinkingId] = useState<string | null>(null);

  if (!result) return <div className="h-9 w-40 animate-pulse rounded-lg bg-muted" />;

  const workspaces = result.workspaces.filter((workspace) => workspace.id !== currentWorkspaceId);

  const handleLink = async (workspaceId: string) => {
    setLinkingId(workspaceId);
    try {
      const response = await linkSlackWorkspace(siteId, workspaceId);
      if (response.error) {
        toast.error(response.error);
        return;
      }
      posthog.capture("slack_workspace_linked", { site_id: siteId });
      toast.success("Slack workspace connected", {
        description: "Now choose the channel visitor chats should go to.",
      });
      onLinked?.();
    } finally {
      setLinkingId(null);
    }
  };

  return (
    <div className="flex flex-wrap gap-3">
      {workspaces.map((workspace) => (
        <Button
          key={workspace.id}
          className="h-9 gap-2 px-4"
          disabled={linkingId !== null}
          onClick={() => void handleLink(workspace.id)}
        >
          <MessageSquareIcon className="size-4" />
          {linkingId === workspace.id ? "Connecting…" : `Use ${workspace.name}`}
        </Button>
      ))}
      <Button
        variant={workspaces.length ? "outline" : "default"}
        className="h-9 gap-2 px-4"
        nativeButton={false}
        onClick={() => posthog.capture("slack_connect_started", { site_id: siteId })}
        render={<a href={`/api/slack/install?site_id=${siteId}`} />}
      >
        <PlugIcon className="size-4" />
        {workspaces.length || currentWorkspaceId ? "Connect another workspace" : "Connect Slack"}
      </Button>
    </div>
  );
}
