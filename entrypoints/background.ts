import {
  getInstances,
  getCategories,
  addTorrent,
  addTorrentFile,
  getCrossSeedProposals,
  applyCrossSeed,
  checkAssemble,
  applyAssemble,
  searchTorrents,
  getTorrentsByHash,
  supportsPathAutocomplete,
  listDirectories,
  checkDuplicates,
  checkRelease,
  getTorrentComments,
  type AddTorrentOptions,
} from '@/lib/api';
import { listenForRequests, type FetchTorrentResponse, type TorrentFileData } from '@/lib/messaging';
import { createRequestHandlers, errorMessage, type PageAnswers, type PageDeps, type PageLink } from '@/lib/requests';
import { createAnswerCache, type CacheEntries } from '@/lib/answer-cache';
import { loadConnection, normalizeUrl, saveConnection } from '@/lib/connection';
import {
  PAGE_CHECK_SCRIPT_FILE,
  pageCheckSites,
  sitePattern,
  siteOf,
  updateSite,
  updateSites,
  wantedAutomaticSite,
} from '@/lib/page-check-sites';
import type { PageCheckMessage } from './page-check.content';
import { refreshCache, type RefreshResult } from '@/lib/cache';
import { rebuildMenus } from '@/lib/menus';
import { parseMenuId } from '@/lib/menu-id';
import { fetchTorrentInPage, torrentName } from '@/lib/torrent-file';
import {
  cachedData,
  addPaused,
  skipRecheck,
  crossSeedPending,
  oneTimePathPending,
  enabledInstances,
  enabledInstanceList,
  pageMatches,
  torrentSources,
} from '@/lib/storage';
import { createPendingCrossSeed } from '@/lib/pending-cross-seed';
import { createPendingOneTimePath } from '@/lib/pending-one-time-path';

const CACHE_ALARM = 'refresh-cache';
const MATCHES_KEPT_MS = 10 * 60_000;
const ANSWERS_KEPT = 500;

function sessionStore(item: typeof pageMatches) {
  return { get: () => item.getValue(), set: (entries: CacheEntries) => item.setValue(entries) };
}

const answers: PageAnswers = {
  matches: createAnswerCache(sessionStore(pageMatches), { lifetimeMs: MATCHES_KEPT_MS, max: ANSWERS_KEPT }),
  sources: createAnswerCache(sessionStore(torrentSources), { lifetimeMs: Infinity, max: ANSWERS_KEPT }),
};
const REFRESH_MINUTES = 15;

const pendingCrossSeed = createPendingCrossSeed(crossSeedPending, {
  proposals: getCrossSeedProposals,
  apply: applyCrossSeed,
  check: checkAssemble,
  assemble: applyAssemble,
});

/** The "Add paused" and "Skip recheck" settings from options. */
async function addSettings(): Promise<{ paused: boolean; skipChecking: boolean }> {
  const [paused, skipChecking] = await Promise.all([addPaused.getValue(), skipRecheck.getValue()]);
  return { paused, skipChecking };
}

const pendingOneTimePath = createPendingOneTimePath(oneTimePathPending, {
  addMagnet: addTorrent,
  addFile: addTorrentFile,
  settings: addSettings,
});

// Rebuild also after a failed refresh: an extension update clears the menus,
// and they must come back from the last good data.
async function refreshAndRebuild(): Promise<RefreshResult> {
  try {
    return await refreshCache(cachedData, { instances: getInstances, categories: getCategories });
  } finally {
    await rebuildMenus();
  }
}

// No page waits on the install and alarm refreshes, so a failure stays quiet.
function refreshQuietly(): void {
  refreshAndRebuild().catch(() => {});
}

function notify(title: string, message: string): void {
  browser.notifications.create(`${title}-${Date.now()}`, {
    type: 'basic',
    iconUrl: browser.runtime.getURL('/icon-128.png'),
    title,
    message,
  });
}

async function fetchTorrentFromTab(link: PageLink): Promise<TorrentFileData> {
  let response: FetchTorrentResponse | undefined;
  try {
    const [injection] = await browser.scripting.executeScript({
      target: { tabId: link.tabId, frameIds: [link.frameId] },
      func: fetchTorrentInPage,
      args: [link.linkUrl],
    });
    response = injection?.result as FetchTorrentResponse | undefined;
  } catch (error) {
    // Restricted pages (chrome://, the Web Store, PDF viewer) refuse injection.
    throw new Error(`Cannot read this page to fetch the torrent file: ${error}`);
  }
  if (!response?.success) {
    throw new Error(response?.error ?? 'Could not fetch the torrent file from this tab');
  }
  return response.data;
}

function tabLink(info: Browser.contextMenus.OnClickData, tab: Browser.tabs.Tab | undefined): PageLink | undefined {
  return tab?.id && info.linkUrl ? { tabId: tab.id, frameId: info.frameId ?? 0, linkUrl: info.linkUrl } : undefined;
}

function clickedLink(info: Browser.contextMenus.OnClickData, tab: Browser.tabs.Tab | undefined): PageLink {
  const link = tabLink(info, tab);
  if (!link) throw new Error('No tab context for fetching torrent');
  return link;
}

async function pageAdded(link: PageLink): Promise<void> {
  const message: PageCheckMessage = { type: 'page-check-added', url: link.linkUrl };
  await browser.tabs.sendMessage(link.tabId, message, { frameId: link.frameId }).catch(() => {});
}

async function handleAdd(
  info: Browser.contextMenus.OnClickData,
  tab: Browser.tabs.Tab | undefined,
  instanceId: string,
  instanceName: string,
  category: string,
  savePath?: string,
): Promise<void> {
  const url = info.linkUrl!;
  const target = savePath ?? category;
  try {
    const options: AddTorrentOptions = { ...(await addSettings()), savePath };
    if (url.startsWith('magnet:')) {
      await addTorrent(instanceId, url, category, options);
    } else {
      await addTorrentFile(instanceId, await fetchTorrentFromTab(clickedLink(info, tab)), category, options);
    }
    await answers.matches.clear();
    notify('Torrent Added', `Added to ${instanceName}${target ? ' / ' + target : ''}`);
    const link = tabLink(info, tab);
    if (link) await pageAdded(link);
  } catch (err) {
    notify('Failed to Add Torrent', errorMessage(err));
  }
}

async function instanceNameOf(instanceId: string): Promise<string> {
  const cache = await cachedData.getValue();
  return cache.instances.find((i) => String(i.id) === instanceId)?.name ?? instanceId;
}

async function openCrossSeedPicker(link: () => PageLink, linkUrl: string, instanceId: string): Promise<void> {
  if (linkUrl.startsWith('magnet:')) {
    notify('Failed to Add Cross-seed', 'Cross-seed needs a .torrent file, magnet links have no file list');
    return;
  }
  try {
    // prepare claims the slot before its first await, so call it before any other lookup.
    const pending = await pendingCrossSeed.prepare(async () => {
      const page = link();
      const [file, instanceName] = await Promise.all([fetchTorrentFromTab(page), instanceNameOf(instanceId)]);
      return { instanceId, instanceName, file, page };
    });
    if (!pending) return;
    await browser.windows.create({
      url: `${browser.runtime.getURL('/cross-seed.html')}?id=${pending.id}`,
      type: 'popup',
      width: 600,
      height: 680,
    });
  } catch (err) {
    notify('Failed to Add Cross-seed', errorMessage(err));
  }
}

async function openOneTimePathWindow(
  info: Browser.contextMenus.OnClickData,
  tab: Browser.tabs.Tab | undefined,
  instanceId: string,
): Promise<void> {
  const url = info.linkUrl!;
  try {
    // prepare claims the slot before its first await, so call it before any other lookup.
    // The .torrent file is read now, because only the click grants access to the page.
    const pending = await pendingOneTimePath.prepare(async () => {
      const page = tabLink(info, tab);
      const [torrent, instanceName] = await Promise.all([
        url.startsWith('magnet:') ? url : fetchTorrentFromTab(clickedLink(info, tab)),
        instanceNameOf(instanceId),
      ]);
      return { instanceId, instanceName, torrentName: torrentName(torrent), torrent, page };
    });
    if (!pending) return;
    await browser.windows.create({
      url: `${browser.runtime.getURL('/other-path.html')}?id=${pending.id}`,
      type: 'popup',
      width: 520,
      height: 440,
    });
  } catch (err) {
    notify('Failed to Add Torrent', errorMessage(err));
  }
}

const PAGE_CHECK_SCRIPT = 'qui-page-check';
let siteWork: Promise<unknown> = Promise.resolve();

function oneSiteChangeAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = siteWork.then(job);
  siteWork = run.catch(() => {});
  return run;
}

async function hasSiteAccess(site: string): Promise<boolean> {
  return browser.permissions.contains({ origins: [sitePattern(site)] });
}

async function registerAutomaticSites(): Promise<void> {
  const automatic = Object.entries(await pageCheckSites.getValue()).filter(([, s]) => s.automatic).map(([site]) => site);
  const allowed = await Promise.all(automatic.map(hasSiteAccess));
  const lost = automatic.filter((_, i) => !allowed[i]);
  if (lost.length) {
    await updateSites((sites) => {
      for (const site of lost) sites[site] = { ...sites[site]!, automatic: false };
    });
  }
  const matches = automatic.filter((_, i) => allowed[i]).map(sitePattern);
  const registered = await browser.scripting.getRegisteredContentScripts({ ids: [PAGE_CHECK_SCRIPT] });
  if (registered.length) await browser.scripting.unregisterContentScripts({ ids: [PAGE_CHECK_SCRIPT] });
  if (matches.length) {
    await browser.scripting.registerContentScripts([{
      id: PAGE_CHECK_SCRIPT,
      matches,
      js: [PAGE_CHECK_SCRIPT_FILE],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    }]);
  }
}

function syncAutomaticSites(trigger: string): void {
  oneSiteChangeAtATime(async () => {
    const wanted = await wantedAutomaticSite.getValue();
    if (wanted && await hasSiteAccess(wanted)) {
      await wantedAutomaticSite.removeValue();
      await updateSite(wanted, { automatic: true });
    }
    await registerAutomaticSites();
  }).catch((err) => console.error(`Could not update the automatic sites after ${trigger}:`, err));
}

async function turnOffSite(site: string): Promise<void> {
  await updateSite(site, { automatic: false });
  if (siteOf((await loadConnection()).url) !== site) {
    await browser.permissions.remove({ origins: [sitePattern(site)] });
  }
}

const pages: PageDeps = {
  async instances() {
    const [cache, enabled] = await Promise.all([cachedData.getValue(), enabledInstances.getValue()]);
    return enabledInstanceList(cache.instances, enabled);
  },
  async serverUrl() {
    return normalizeUrl((await loadConnection()).url);
  },
  async openTab(url) {
    await browser.tabs.create({ url });
  },
  async openCrossSeed(link, instanceId) {
    await openCrossSeedPicker(() => link, link.linkUrl, instanceId);
  },
  wantAutomaticSite(site) {
    return oneSiteChangeAtATime(() => wantedAutomaticSite.setValue(site));
  },
  setAutomaticSite(site, on) {
    return oneSiteChangeAtATime(async () => {
      await wantedAutomaticSite.removeValue();
      if (on && !(await hasSiteAccess(site))) throw new Error('The browser did not give access to this site.');
      try {
        if (on) await updateSite(site, { automatic: true });
        else await turnOffSite(site);
      } finally {
        await registerAutomaticSites();
      }
    });
  },
  setNameSelector(site, nameSelector) {
    return oneSiteChangeAtATime(() => updateSite(site, { nameSelector }));
  },
  removeSite(site) {
    return oneSiteChangeAtATime(async () => {
      try {
        await updateSite(site, { nameSelector: '' });
        await turnOffSite(site);
      } finally {
        await registerAutomaticSites();
      }
    });
  },
  pageAdded,
};

export default defineBackground(() => {

  // --- onInstalled: set up alarm and populate initial cache ---
  browser.runtime.onInstalled.addListener(() => {
    browser.alarms.clear(CACHE_ALARM).then(() => {
      browser.alarms.create(CACHE_ALARM, {
        delayInMinutes: 1,
        periodInMinutes: REFRESH_MINUTES,
      });
    });
    refreshQuietly();
    syncAutomaticSites('install');
  });

  browser.runtime.onStartup.addListener(() => {
    rebuildMenus();
    syncAutomaticSites('startup');
  });

  browser.permissions.onAdded.addListener(() => syncAutomaticSites('a permission change'));
  browser.permissions.onRemoved.addListener(() => syncAutomaticSites('a permission change'));

  // --- onAlarm: periodic cache refresh ---
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === CACHE_ALARM) {
      refreshQuietly();
    }
  });

  // --- contextMenus.onClicked: add torrent, or open the cross-seed picker or the other path window ---
  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!info.linkUrl) return;

    const parsed = parseMenuId(info.menuItemId as string);
    if (!parsed) return;

    if (parsed.action === 'cross-seed') {
      await openCrossSeedPicker(() => clickedLink(info, tab), info.linkUrl, parsed.instanceId);
    } else if (parsed.action === 'other-path') {
      await openOneTimePathWindow(info, tab, parsed.instanceId);
    } else {
      const instanceName = await instanceNameOf(parsed.instanceId);
      await handleAdd(info, tab, parsed.instanceId, instanceName, parsed.category, parsed.savePath);
    }
  });

  // --- onMessage: answer the background requests of the pages ---
  listenForRequests(createRequestHandlers({
    qui: {
      getInstances, checkDuplicates, checkRelease, getTorrentComments, searchTorrents, getTorrentsByHash,
      supportsPathAutocomplete, listDirectories,
    },
    crossSeed: pendingCrossSeed,
    oneTimePath: pendingOneTimePath,
    refresh: refreshAndRebuild,
    saveConnection,
    notify,
    pages,
    answers,
  }));

  // --- storage.onChanged: rebuild menus when menu settings change ---
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes['enabledInstances']) answers.matches.clear().catch(() => {});
    if (
      areaName === 'local'
      && (
        changes['favorites']
        || changes['favoritesOnly']
        || changes['enabledInstances']
        || changes['savePaths']
        || changes['crossSeedMenuPosition']
        || changes['otherPathMenuPosition']
      )
    ) {
      rebuildMenus();
    }
  });
});
