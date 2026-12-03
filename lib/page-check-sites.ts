import { storage } from 'wxt/utils/storage';
import type { ClickTarget } from './click-targets';
import type { PickResult } from './page-check';

export const PAGE_CHECK_SCRIPT_FILE = '/content-scripts/page-check.js';

export interface SiteSettings {
  automatic: boolean;
  nameSelector: string;
  clickTargets: ClickTarget[];
}

const NO_SETTINGS: SiteSettings = { automatic: false, nameSelector: '', clickTargets: [] };

export type PickOutcome = { site: string } & PickResult;

export const pageChecks = storage.defineItem<boolean>('local:pageChecks', { fallback: false });

export const pageCheckSites = storage.defineItem<Record<string, SiteSettings>>('local:pageCheckSites', {
  fallback: {},
});

export const lastPick = storage.defineItem<PickOutcome | null>('local:lastPick', { fallback: null });

export const wantedAutomaticSite = storage.defineItem<string | null>('session:wantedAutomaticSite', { fallback: null });

export function siteOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? `${parsed.protocol}//${parsed.hostname}` : null;
  } catch {
    return null;
  }
}

export function sitePattern(site: string): string {
  return `${site}/*`;
}

export async function siteSettings(site: string): Promise<SiteSettings> {
  return { ...NO_SETTINGS, ...(await pageCheckSites.getValue())[site] };
}

export async function allSiteSettings(): Promise<Record<string, SiteSettings>> {
  const sites = await pageCheckSites.getValue();
  return Object.fromEntries(Object.entries(sites).map(([site, settings]) => [site, { ...NO_SETTINGS, ...settings }]));
}

export async function updateSites(change: (sites: Record<string, SiteSettings>) => void): Promise<void> {
  const sites = { ...(await pageCheckSites.getValue()) };
  change(sites);
  for (const [site, settings] of Object.entries(sites)) {
    if (!settings.automatic && !settings.nameSelector && !settings.clickTargets?.length) delete sites[site];
  }
  await pageCheckSites.setValue(sites);
}

export function updateSite(site: string, change: Partial<SiteSettings>): Promise<void> {
  return updateSites((sites) => {
    sites[site] = { ...NO_SETTINGS, ...sites[site], ...change };
  });
}
