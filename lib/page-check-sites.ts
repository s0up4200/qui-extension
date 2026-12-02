import { storage } from 'wxt/utils/storage';
import type { PickResult } from './page-check';

export const PAGE_CHECK_SCRIPT_FILE = '/content-scripts/page-check.js';

export interface SiteSettings {
  automatic: boolean;
  nameSelector: string;
}

const NO_SETTINGS: SiteSettings = { automatic: false, nameSelector: '' };

export type PickOutcome = { site: string } & PickResult;

export const pageCheckSites = storage.defineItem<Record<string, SiteSettings>>('local:pageCheckSites', {
  fallback: {},
});

export const lastPick = storage.defineItem<PickOutcome | null>('local:lastPick', { fallback: null });

export const nameCheckRefused = storage.defineItem<boolean>('session:nameCheckRefused', { fallback: false });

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
  return (await pageCheckSites.getValue())[site] ?? NO_SETTINGS;
}

export async function updateSites(change: (sites: Record<string, SiteSettings>) => void): Promise<void> {
  const sites = { ...(await pageCheckSites.getValue()) };
  change(sites);
  for (const [site, settings] of Object.entries(sites)) {
    if (!settings.automatic && !settings.nameSelector) delete sites[site];
  }
  await pageCheckSites.setValue(sites);
}

export function updateSite(site: string, change: Partial<SiteSettings>): Promise<void> {
  return updateSites((sites) => {
    sites[site] = { ...NO_SETTINGS, ...sites[site], ...change };
  });
}
