"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import type {
  CreateSiteRequest,
  DeleteSiteRequest,
  Site,
  UpdateSiteRequest,
} from "@/lib/types";
import {
  createSite as createSiteRequest,
  deleteSite as deleteSiteRequest,
  linkSlackWorkspace as linkSlackWorkspaceRequest,
  listSites,
  unlinkSlack as unlinkSlackRequest,
  updateSite as updateSiteRequest,
} from "@/lib/api/sitesApi";

type SitesContextValue = {
  sites: Site[];
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  createSite: (input: CreateSiteRequest) => ReturnType<typeof createSiteRequest>;
  updateSite: (input: UpdateSiteRequest) => ReturnType<typeof updateSiteRequest>;
  deleteSite: (input: DeleteSiteRequest) => ReturnType<typeof deleteSiteRequest>;
  linkSlackWorkspace: typeof linkSlackWorkspaceRequest;
  unlinkSlack: typeof unlinkSlackRequest;
};

const SitesContext = createContext<SitesContextValue | null>(null);

function replaceSite(sites: Site[], site: Site) {
  return sites.map((item) => (item.id === site.id ? site : item));
}

export function SitesProvider({ children }: { children: React.ReactNode }) {
  const [sites, setSites] = useState<Site[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const applyResult = useCallback((result: Awaited<ReturnType<typeof listSites>>) => {
    if (result.error) {
      setError(result.error);
    } else {
      setSites(result.sites);
      setError(null);
    }
    setIsLoading(false);
  }, []);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    applyResult(await listSites());
  }, [applyResult]);

  // Initial load: isLoading already starts true, so state is only set once the
  // request resolves (and not at all if the provider unmounted first).
  useEffect(() => {
    let active = true;
    void listSites().then((result) => {
      if (active) applyResult(result);
    });
    return () => {
      active = false;
    };
  }, [applyResult]);

  const createSite = useCallback(async (input: CreateSiteRequest) => {
    const result = await createSiteRequest(input);
    if (result.site) setSites((current) => [result.site, ...current]);
    return result;
  }, []);

  const updateSite = useCallback(async (input: UpdateSiteRequest) => {
    const result = await updateSiteRequest(input);
    if (result.site) setSites((current) => replaceSite(current, result.site));
    return result;
  }, []);

  const deleteSite = useCallback(async (input: DeleteSiteRequest) => {
    const result = await deleteSiteRequest(input);
    if (result.ok) setSites((current) => current.filter((site) => site.id !== input.id));
    return result;
  }, []);

  const linkSlackWorkspace = useCallback(async (siteId: string, connectionId: string) => {
    const result = await linkSlackWorkspaceRequest(siteId, connectionId);
    if (result.site) setSites((current) => replaceSite(current, result.site));
    return result;
  }, []);

  const unlinkSlack = useCallback(async (siteId: string) => {
    const result = await unlinkSlackRequest(siteId);
    if (result.site) setSites((current) => replaceSite(current, result.site));
    return result;
  }, []);

  const value = useMemo(
    () => ({
      sites,
      isLoading,
      error,
      refresh,
      createSite,
      updateSite,
      deleteSite,
      linkSlackWorkspace,
      unlinkSlack,
    }),
    [sites, isLoading, error, refresh, createSite, updateSite, deleteSite, linkSlackWorkspace, unlinkSlack]
  );

  return <SitesContext.Provider value={value}>{children}</SitesContext.Provider>;
}

export function useSites() {
  const context = useContext(SitesContext);
  if (!context) throw new Error("useSites must be used within a SitesProvider");
  return context;
}
