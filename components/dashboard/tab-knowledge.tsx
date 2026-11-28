"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { listKnowledgeConflicts, listKnowledgeSources } from "@/app/actions/knowledge";
import { AgentSettingsCard } from "@/components/dashboard/knowledge/agent-settings-card";
import { ConflictsCard } from "@/components/dashboard/knowledge/conflicts-card";
import { SourcesCard } from "@/components/dashboard/knowledge/sources-card";
import type { KnowledgeConflict, KnowledgeSource, Site } from "@/lib/types";

const POLL_INTERVAL_MS = 3_000;

function fetchKnowledge(siteId: string) {
  return Promise.all([listKnowledgeSources(siteId), listKnowledgeConflicts(siteId)]);
}

function isBusy(source: KnowledgeSource): boolean {
  return source.liveJobStatus !== null || source.status === "pending" || source.status === "processing";
}

export function TabKnowledge({ site }: { site: Site }) {
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [conflicts, setConflicts] = useState<KnowledgeConflict[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Polls and post-change refreshes can overlap; only the newest request's
  // response is applied, so an older poll can't bring back a deleted source.
  const latestRequest = useRef(0);

  const apply = useCallback((results: Awaited<ReturnType<typeof fetchKnowledge>>) => {
    const [sourcesResult, conflictsResult] = results;
    if (!sourcesResult.ok) {
      setLoadError(sourcesResult.error);
    } else {
      setSources(sourcesResult.data);
      setLoadError(null);
    }
    if (conflictsResult.ok) setConflicts(conflictsResult.data);
    setIsLoading(false);
  }, []);

  const fail = useCallback(() => {
    setLoadError("Could not load knowledge sources.");
    setIsLoading(false);
  }, []);

  // Never rejects: failures become loadError so the tab can't hang on its skeleton.
  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const results = await fetchKnowledge(site.id);
      if (request === latestRequest.current) apply(results);
    } catch {
      if (request === latestRequest.current) fail();
    }
  }, [apply, fail, site.id]);

  useEffect(() => {
    const requests = latestRequest;
    const request = ++requests.current;
    fetchKnowledge(site.id).then(
      (results) => {
        if (request === requests.current) apply(results);
      },
      () => {
        if (request === requests.current) fail();
      }
    );
    return () => {
      // Invalidate this request when the site changes or the tab unmounts.
      requests.current++;
    };
  }, [apply, fail, site.id]);

  const anyBusy = sources.some(isBusy);
  useEffect(() => {
    if (!anyBusy) return;
    const timer = window.setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [anyBusy, load]);

  const refresh = useCallback(async () => {
    await load();
  }, [load]);

  // null until the first load finishes, so the card doesn't warn about missing sources it hasn't seen yet.
  const readySourceCount =
    isLoading || loadError ? null : sources.filter((source) => source.activeVersion > 0).length;

  return (
    <div className="space-y-6">
      <AgentSettingsCard site={site} readySourceCount={readySourceCount} />
      <SourcesCard
        site={site}
        sources={sources}
        isLoading={isLoading}
        loadError={loadError}
        onChanged={refresh}
      />
      {conflicts.length > 0 ? <ConflictsCard conflicts={conflicts} /> : null}
    </div>
  );
}
