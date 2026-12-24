"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { HashIcon, LockIcon, MessageSquareIcon, RefreshCwIcon, UnplugIcon } from "lucide-react";

import type { Site } from "@/lib/types";
import { SlackConnectOptions } from "@/components/dashboard/slack-connect-options";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { useSites } from "@/components/dashboard/sites-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import posthog from "posthog-js";

export function TabSlack({ site }: { site: Site }) {
  const { refresh, unlinkSlack } = useSites();
  const searchParams = useSearchParams();
  const slackStatus = searchParams.get("slack");

  const workspaceConnected = !!site.slackWorkspaceName;
  const channelConnected = !!site.slackChannelName;

  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isChangingChannel, setIsChangingChannel] = useState(false);
  const [isChangingWorkspace, setIsChangingWorkspace] = useState(false);

  useEffect(() => {
    if (slackStatus === "choose_channel") {
      toast.success("Slack workspace connected", {
        description: "Now choose the channel visitor chats should go to.",
      });
    } else if (slackStatus === "installed") {
      toast.success("Slack connected", {
        description: "Visitor messages will be posted to your chosen channel.",
      });
    } else if (slackStatus === "needs_invite") {
      toast.warning("One more step in Slack", {
        description: "Invite the Crolyo app to the channel you picked (type /invite @Crolyo there) so your replies reach visitors.",
        duration: 15000,
      });
    } else if (slackStatus === "error") {
      toast.error("Slack connection failed", {
        description: "Try connecting again. If it keeps failing, check your Slack app settings.",
      });
    }
  }, [slackStatus]);

  const handleDisconnect = async () => {
    if (!confirm(`Disconnect ${site.name} from Slack? Its visitor messages will stop reaching your team, including in open chats. Your other sites aren't affected.`))
      return;
    setIsDisconnecting(true);
    try {
      const result = await unlinkSlack(site.id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      posthog.capture("slack_disconnected", { site_id: site.id });
      setIsChangingChannel(false);
      toast.success(`${site.name} disconnected from Slack`);
    } finally {
      setIsDisconnecting(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="[--card-spacing:1.5rem]">
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <MessageSquareIcon className="size-5" />
              </span>
              <div>
                <CardTitle>{site.slackWorkspaceName ?? "Not connected"}</CardTitle>
                <CardDescription>
                  {channelConnected
                    ? "Visitor messages route into this Slack workspace"
                    : workspaceConnected
                      ? "Pick a channel to start receiving visitor messages"
                      : "Connect Slack to start receiving visitor messages"}
                </CardDescription>
              </div>
            </div>
            <StatusBadge
              tone={channelConnected ? "success" : workspaceConnected ? "warning" : "muted"}
            >
              {channelConnected ? "Connected" : workspaceConnected ? "Setup incomplete" : "Not connected"}
            </StatusBadge>
          </div>
        </CardHeader>

        {workspaceConnected && isChangingWorkspace ? (
          <CardContent>
            <div className="flex flex-col items-start gap-4">
              <p className="text-sm text-muted-foreground">
                New chats will go to the workspace you choose. Open chats stay in {site.slackWorkspaceName}.
              </p>
              <SlackConnectOptions
                siteId={site.id}
                currentWorkspaceId={site.slackConnectionId}
                onLinked={() => {
                  setIsChangingWorkspace(false);
                  setIsChangingChannel(false);
                }}
              />
              <Button variant="outline" className="h-9 px-4" onClick={() => setIsChangingWorkspace(false)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        ) : workspaceConnected && (!channelConnected || isChangingChannel) ? (
          <CardContent>
            <ChannelPicker
              // Another workspace has other channels, so start over.
              key={site.slackConnectionId}
              site={site}
              onCancel={channelConnected ? () => setIsChangingChannel(false) : undefined}
              onSaved={async () => {
                setIsChangingChannel(false);
                await refresh();
              }}
            />
          </CardContent>
        ) : channelConnected ? (
          <CardContent>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <MessageSquareIcon className="size-3.5" /> Workspace
                </dt>
                <dd className="mt-1 text-sm text-foreground">{site.slackWorkspaceName}</dd>
              </div>
              <div>
                <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <HashIcon className="size-3.5" /> Channel
                </dt>
                <dd className="mt-1 text-sm text-foreground">#{site.slackChannelName}</dd>
              </div>
            </dl>
          </CardContent>
        ) : (
          <CardContent>
            <div className="flex flex-col items-start gap-4">
              <p className="text-sm text-muted-foreground">
                Add Crolyo to Slack, then pick the channel it should post to. Every visitor message will appear there, and your team replies right inside Slack.
              </p>
              <SlackConnectOptions siteId={site.id} />
            </div>
          </CardContent>
        )}

        {workspaceConnected && !isChangingWorkspace && (
          <CardContent>
            <div className="flex flex-wrap gap-3">
              {channelConnected && !isChangingChannel && (
                <Button variant="outline" className="h-9 gap-2 px-4" onClick={() => setIsChangingChannel(true)}>
                  <HashIcon className="size-4" />
                  Change channel
                </Button>
              )}
              <Button variant="outline" className="h-9 gap-2 px-4" onClick={() => setIsChangingWorkspace(true)}>
                <MessageSquareIcon className="size-4" />
                Change workspace
              </Button>
              <Button
                variant="destructive"
                className="h-9 gap-2 px-4"
                disabled={isDisconnecting}
                onClick={handleDisconnect}
              >
                <UnplugIcon className="size-4" />
                {isDisconnecting ? "Disconnecting…" : "Disconnect this site"}
              </Button>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              To remove the workspace from every site, go to{" "}
              <Link href="/settings" className="underline underline-offset-4 hover:text-foreground">
                Settings
              </Link>
              .
            </p>
          </CardContent>
        )}
      </Card>
    </div>
  );
}

type ChannelOption = { id: string; name: string; isPrivate: boolean };
type ChannelsResult = { channels: ChannelOption[] } | { error: string };

async function fetchChannels(siteId: string): Promise<ChannelsResult> {
  try {
    const res = await fetch(`/api/slack/channels?site_id=${siteId}`);
    const data = await res.json();
    if (!res.ok || data.error) return { error: data.error ?? "Could not load channels." };
    return { channels: data.channels };
  } catch {
    return { error: "Could not load channels. Please try again." };
  }
}

function ChannelPicker({
  site,
  onSaved,
  onCancel,
}: {
  site: Site;
  onSaved: () => Promise<void>;
  onCancel?: () => void;
}) {
  const siteId = site.id;
  const { sites } = useSites();
  const [channels, setChannels] = useState<ChannelOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const applyResult = useCallback((result: ChannelsResult) => {
    if ("error" in result) setLoadError(result.error);
    else setChannels(result.channels);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchChannels(siteId).then((result) => {
      if (!cancelled) applyResult(result);
    });
    return () => {
      cancelled = true;
    };
  }, [siteId, applyResult]);

  const load = () => {
    setLoadError(null);
    setChannels(null);
    void fetchChannels(siteId).then(applyResult);
  };

  const handleSave = async () => {
    if (!selected) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/slack/channels?site_id=${siteId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId: selected }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        toast.error(data.error ?? "Could not save the channel.");
        return;
      }
      posthog.capture("slack_channel_saved", {
        site_id: siteId,
        requires_invite: data.status === "needs_invite",
      });
      if (data.status === "needs_invite") {
        toast.warning("One more step in Slack", {
          description: "Invite the Crolyo app to that channel (type /invite @Crolyo there) so your replies reach visitors.",
          duration: 15000,
        });
      } else {
        toast.success("Channel saved", { description: "Visitor messages will be posted there." });
      }
      await onSaved();
    } catch {
      toast.error("Could not save the channel. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const sharedWith = sites.filter(
    (other) =>
      selected &&
      other.id !== siteId &&
      other.slackConnectionId === site.slackConnectionId &&
      other.slackChannelId === selected
  );

  return (
    <div className="flex flex-col items-start gap-3">
      <label htmlFor="slack-channel" className="text-sm font-medium text-foreground">
        Choose a channel for visitor chats
      </label>
      {loadError ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-destructive">{loadError}</p>
          <Button variant="outline" className="h-8 gap-2 px-3" onClick={load}>
            <RefreshCwIcon className="size-3.5" />
            Retry
          </Button>
          <Button
            variant="outline"
            className="h-8 px-3"
            nativeButton={false}
            render={<a href={`/api/slack/install?site_id=${siteId}`} />}
          >
            Reconnect Slack
          </Button>
        </div>
      ) : (
        <div className="flex w-full max-w-md items-center gap-2">
          <select
            id="slack-channel"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            disabled={!channels || isSaving}
            className="h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
          >
            <option value="" disabled>
              {channels ? (channels.length ? "Select a channel…" : "No channels found") : "Loading channels…"}
            </option>
            {channels?.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.isPrivate ? `${channel.name} (private)` : `#${channel.name}`}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            className="h-9 shrink-0 px-2.5"
            aria-label="Refresh channel list"
            disabled={!channels || isSaving}
            onClick={load}
          >
            <RefreshCwIcon className="size-4" />
          </Button>
        </div>
      )}
      {sharedWith.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Also used by {sharedWith.map((other) => other.name).join(", ")}. Each chat says which site it came from.
        </p>
      )}
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <LockIcon className="size-3.5" />
        Private channels show up after you invite @Crolyo to them in Slack.
      </p>
      <div className="mt-1 flex gap-3">
        <Button className="h-9 gap-2 px-4" disabled={!selected || isSaving} onClick={handleSave}>
          <HashIcon className="size-4" />
          {isSaving ? "Saving…" : "Save channel"}
        </Button>
        {onCancel && (
          <Button variant="outline" className="h-9 px-4" disabled={isSaving} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
