"use client";

import { useCallback, useEffect, useState } from "react";

import { listSlackWorkspaces } from "@/lib/api/sitesApi";
import type { SlackWorkspacesResponse } from "@/lib/types";

/** The user's connected Slack workspaces; `result` is null until the first load finishes. */
export function useSlackWorkspaces() {
  const [result, setResult] = useState<SlackWorkspacesResponse | null>(null);

  useEffect(() => {
    let active = true;
    void listSlackWorkspaces().then((response) => {
      if (active) setResult(response);
    });
    return () => {
      active = false;
    };
  }, []);

  const reload = useCallback(async () => setResult(await listSlackWorkspaces()), []);

  return { result, reload };
}
