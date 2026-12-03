import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { CrossSeedProposals } from '../lib/api';
import type { CrossSeedPending, OneTimePathPending } from '../lib/storage';
import { createPendingCrossSeed, STALE_PICKER, type QuiCrossSeed } from '../lib/pending-cross-seed';
import { createPendingOneTimePath, STALE_WINDOW } from '../lib/pending-one-time-path';
import {
  CONTENT_SCRIPT_REQUESTS,
  createRequestHandlers,
  handleRequest,
  PAGE_CHECKS_NEED_A_SECRET_STORE,
  PAGE_CHECKS_OFF,
  requestSender,
  type RequestDeps,
  type RequestSender,
} from '../lib/requests';
import { createAnswerCache, type CacheEntries } from '../lib/answer-cache';
import type { ClickChoice } from '../lib/click-targets';
import type { PageSize } from '../lib/torrent-links';
import { secretStore } from '../lib/secret-store';

const originalBrowser = Reflect.get(globalThis, 'browser');
Object.assign(globalThis, { browser: fakeBrowser });
const { holdSecrets, loadConnection, saveConnection } = await import('../lib/connection');

afterAll(() => {
  fakeBrowser.reset();
  Object.assign(globalThis, { browser: originalBrowser });
});

const crossSeedMatch: CrossSeedProposals = {
  pack_mode: false,
  assembly_unavailable_reason: '',
  source_name: 'src',
  source_size: 1,
  source_file_count: 1,
  default_tags: [],
  pinned_category: '',
  proposals: [{ hash: 'aa', name: 'Target', size: 1, category: 'tv', overlap_fraction: 1 }],
};

function unused(): never {
  throw new Error('not used in this test');
}

function qui(over: Partial<RequestDeps['qui']> = {}): RequestDeps['qui'] {
  return {
    getInstances: unused,
    checkDuplicates: unused,
    checkRelease: unused,
    findTorrentsBySource: unused,
    searchTorrents: unused,
    getTorrentsByHash: unused,
    supportsPathAutocomplete: unused,
    listDirectories: unused,
    ...over,
  };
}

/** Session storage stand-in for one pending slot. */
function memoryStore<T>() {
  let value: T | null = null;
  return {
    getValue: async () => value,
    setValue: async (next: T) => {
      value = next;
    },
    removeValue: async () => {
      value = null;
    },
  };
}

const file = { base64: '', contentType: 'application/x-bittorrent' };

/** A real cross-seed slot over fake qui calls, with one picker already open. */
async function openPicker(apply: QuiCrossSeed['apply']) {
  const crossSeed = createPendingCrossSeed(memoryStore<CrossSeedPending>(), {
    proposals: async () => crossSeedMatch,
    apply,
    check: unused,
    assemble: unused,
  });
  const picker = await crossSeed.prepare(async () => ({ instanceId: '1', instanceName: 'First', file }));
  return { crossSeed, pendingId: picker!.id };
}

function pages(over: Partial<RequestDeps['pages']> = {}): RequestDeps['pages'] {
  return {
    instances: async () => [{ id: '1', name: 'seedbox' }, { id: '3', name: 'nas' }],
    serverUrl: async () => 'https://qui.test',
    openTab: unused,
    openCrossSeed: unused,
    pageChecksOn: async () => true,
    setPageChecks: unused,
    wantAutomaticSite: unused,
    setAutomaticSite: unused,
    setNameSelector: unused,
    removeSite: unused,
    pageAdded: async () => {},
    nameSelector: unused,
    savePick: unused,
    clickChoices: async () => [],
    openOtherPath: unused,
    setClickTargets: unused,
    addFromPage: unused,
    secretsInReachOfPages: async () => false,
    ...over,
  };
}

function memoryAnswers(): RequestDeps['answers'] {
  let entries: CacheEntries | null = null;
  return createAnswerCache(
    { get: async () => entries, set: async (next: CacheEntries) => { entries = next; } },
    { lifetimeMs: 60_000, max: 50 },
  );
}

/** Fake qui and pending slots. Each test overrides the calls that it needs. */
function setup(over: Partial<RequestDeps> = {}) {
  const notices: [string, string][] = [];
  const deps: RequestDeps = {
    qui: qui(),
    crossSeed: { prepare: unused, read: unused, pin: unused, check: unused, apply: unused },
    oneTimePath: { prepare: unused, read: unused, apply: unused },
    refresh: unused,
    saveConnection: unused,
    readSecrets: unused,
    notify: (title, message) => notices.push([title, message]),
    pages: pages(),
    answers: memoryAnswers(),
    ...over,
  };
  return { handlers: createRequestHandlers(deps), notices, answers: deps.answers };
}

describe('handleRequest', () => {
  test('sends the folder request of the "Other path…" window to qui', async () => {
    const calls: [string, string][] = [];
    const { handlers } = setup({
      qui: qui({
        listDirectories: async (instanceId, dirPath) => {
          calls.push([instanceId, dirPath]);
          return ['/data/films', '/data/tv'];
        },
      }),
    });

    const response = await handleRequest(handlers, { type: 'list-directories', instanceId: '1', dirPath: '/data/' });

    expect(response).toEqual({ success: true, data: ['/data/films', '/data/tv'] });
    expect(calls).toEqual([['1', '/data/']]);
  });

  test('answers an unknown request with an error', async () => {
    const { handlers } = setup();

    for (const message of [{ type: 'get-cached-data' }, { type: 'toString' }, {}, null]) {
      expect(await handleRequest(handlers, message)).toEqual({
        success: false,
        error: { kind: 'other', message: 'Unknown message type' },
      });
    }
  });

  test('marks a stale picker as stale and shows no failure notice', async () => {
    const { crossSeed } = await openPicker(unused);
    const { handlers, notices } = setup({ crossSeed });

    const response = await handleRequest(handlers, {
      type: 'apply-cross-seed', pendingId: 'old-picker', targetHashes: ['aa'], tags: [],
    });

    expect(response).toEqual({ success: false, error: { kind: 'stale', message: STALE_PICKER } });
    expect(notices).toEqual([]);
  });

  test('reports a failed cross-seed apply in the picker and in a notice', async () => {
    const { crossSeed, pendingId } = await openPicker(async () => {
      throw new Error('qui says no');
    });
    const { handlers, notices } = setup({ crossSeed });

    const response = await handleRequest(handlers, {
      type: 'apply-cross-seed', pendingId, targetHashes: ['aa'], tags: [],
    });

    expect(response).toEqual({ success: false, error: { kind: 'other', message: 'qui says no' } });
    expect(notices).toEqual([['Failed to Add Cross-seed', 'qui says no']]);
  });

  test('marks an out-of-date "Other path…" window as stale', async () => {
    const oneTimePath = createPendingOneTimePath(memoryStore<OneTimePathPending>(), {
      addMagnet: unused,
      addFile: unused,
      settings: unused,
    });
    const { handlers } = setup({ oneTimePath });

    expect(await handleRequest(handlers, { type: 'read-one-time-path', pendingId: 'old-window' })).toEqual({
      success: false,
      error: { kind: 'stale', message: STALE_WINDOW },
    });
  });

  test('adds a torrent to a one-time path and shows a success notice', async () => {
    const store = memoryStore<OneTimePathPending>();
    const added: string[] = [];
    const oneTimePath = createPendingOneTimePath(store, {
      addMagnet: async (_instanceId, url, _category, options) => {
        added.push(`${url} -> ${options?.savePath}`);
      },
      addFile: unused,
      settings: async () => ({ paused: false, skipChecking: false }),
    });
    const page = { tabId: 4, frameId: 0, linkUrl: 'magnet:?xt=urn:btih:aa' };
    const window = await oneTimePath.prepare(async () => ({
      instanceId: '1', instanceName: 'First', torrentName: 'film', torrent: 'magnet:?xt=urn:btih:aa', page,
    }));
    const told: unknown[] = [];
    const { handlers, notices } = setup({ oneTimePath, pages: pages({ pageAdded: async (p) => { told.push(p); } }) });

    const response = await handleRequest(handlers, {
      type: 'apply-one-time-path', pendingId: window!.id, category: '', savePath: '/data/films',
    });

    expect(response).toEqual({ success: true, data: undefined });
    expect(added).toEqual(['magnet:?xt=urn:btih:aa -> /data/films']);
    expect(notices).toEqual([['Torrent Added', 'Added to First / /data/films']]);
    expect(told).toEqual([page]);
  });
});


describe('a content script', () => {
  const extension = 'chrome-extension://abcdef/';

  test('is a sender in a tab whose address is not a page of the extension', () => {
    expect(requestSender({ tab: { id: 4 }, frameId: 0, url: 'https://tracker.test/torrents' }, extension))
      .toEqual({ tabId: 4, frameId: 0, url: 'https://tracker.test/torrents', contentScript: true, extensionPage: false });
    expect(requestSender({ tab: { id: 4 }, frameId: 0 }, extension)).toMatchObject({ contentScript: true });
    expect(requestSender({ tab: { id: 5 }, frameId: 0, url: `${extension}options.html` }, extension)).toMatchObject({ contentScript: false });
    expect(requestSender({ url: `${extension}popup.html` }, extension)).toMatchObject({ contentScript: false });
    expect(requestSender({}, extension)).toMatchObject({ contentScript: false });
  });

  test('is never a page of the extension', () => {
    expect(requestSender({ tab: { id: 5 }, frameId: 0, url: `${extension}options.html` }, extension)).toMatchObject({ extensionPage: true });
    expect(requestSender({ url: `${extension}popup.html` }, extension)).toMatchObject({ extensionPage: true });
    expect(requestSender({ url: 'https://tracker.test/torrents' }, extension)).toMatchObject({ extensionPage: false });
    expect(requestSender({}, extension)).toMatchObject({ extensionPage: false });
  });

  test('may send only the requests of a page check', async () => {
    const saved: unknown[] = [];
    const { handlers } = setup({
      saveConnection: async () => { saved.push('connection'); return unused(); },
      pages: pages({ removeSite: async () => { saved.push('remove'); }, savePick: async (...args) => { saved.push(args); } }),
    });
    const page = { tabId: 4, frameId: 0, url: 'https://tracker.test/torrents', contentScript: true };

    for (const request of [
      { type: 'save-connection', url: 'https://evil.test', apiKey: 'x', authUsername: '', authPassword: '' },
      { type: 'remove-site', site: 'https://tracker.test' },
      { type: 'list-directories', instanceId: '1', dirPath: '/' },
      { type: 'set-click-targets', site: 'https://tracker.test', targets: [{ instanceId: '1', category: 'movies' }] },
    ]) {
      expect(await handleRequest(handlers, request, page)).toEqual({
        success: false, error: { kind: 'other', message: 'A web page cannot send this request' },
      });
    }
    expect(await handleRequest(handlers, { type: 'save-pick', result: { ok: false, reason: 'cancelled' } }, page))
      .toEqual({ success: true, data: undefined });
    expect(saved).toEqual([['https://tracker.test/torrents', { ok: false, reason: 'cancelled' }]]);
  });

  test('gets no answer while page checks are off', async () => {
    const { handlers } = setup({ pages: pages({ pageChecksOn: async () => false }) });
    const page = { tabId: 4, frameId: 0, url: 'https://tracker.test/torrents', contentScript: true };

    for (const type of CONTENT_SCRIPT_REQUESTS) {
      expect(await handleRequest(handlers, { type }, page)).toEqual({
        success: false, error: { kind: 'other', message: PAGE_CHECKS_OFF },
      });
    }
  });
});

describe('the page checks switch', () => {
  test('forgets the answers of qui when it turns off', async () => {
    const turned: boolean[] = [];
    const { handlers, answers } = setup({ pages: pages({ setPageChecks: async (on) => { turned.push(on); } }) });
    await answers.lookup().write([['x', 1]]);

    await handleRequest(handlers, { type: 'set-page-checks', on: true });
    expect((await answers.lookup().read(['x'])).size).toBe(1);
    await handleRequest(handlers, { type: 'set-page-checks', on: false });

    expect((await answers.lookup().read(['x'])).size).toBe(0);
    expect(turned).toEqual([true, false]);
  });

  describe('while a script in a page could read the secrets', () => {
    function inReach() {
      const turned: boolean[] = [];
      const checked: string[] = [];
      const { handlers } = setup({
        qui: qui({ checkDuplicates: async () => { checked.push('hashes'); return []; } }),
        pages: pages({
          secretsInReachOfPages: async () => true,
          setPageChecks: async (on) => { turned.push(on); },
          instances: async () => [{ id: '1', name: 'seedbox' }],
        }),
      });
      return { handlers, turned, checked };
    }

    test('does not turn on, and says why', async () => {
      const { handlers, turned } = inReach();

      expect(await handleRequest(handlers, { type: 'set-page-checks', on: true })).toEqual({
        success: false, error: { kind: 'other', message: PAGE_CHECKS_NEED_A_SECRET_STORE },
      });
      expect(await handleRequest(handlers, { type: 'page-checks-blocked' })).toEqual({ success: true, data: true });
      expect(turned).toEqual([]);
    });

    test('still turns off', async () => {
      const { handlers, turned } = inReach();

      expect(await handleRequest(handlers, { type: 'set-page-checks', on: false })).toEqual({ success: true, data: undefined });
      expect(turned).toEqual([false]);
    });

    test('answers no request of a page check, also when it was left on', async () => {
      const { handlers, checked } = inReach();
      const page = { tabId: 4, frameId: 0, url: 'https://tracker.test/torrents', contentScript: true };

      expect(await handleRequest(handlers, { type: 'check-hashes', hashes: ['a'.repeat(40)] }, page)).toEqual({
        success: false, error: { kind: 'other', message: PAGE_CHECKS_OFF },
      });
      expect(checked).toEqual([]);
    });
  });

  test('is not blocked while no script in a page can read the secrets', async () => {
    const { handlers } = setup();

    expect(await handleRequest(handlers, { type: 'page-checks-blocked' })).toEqual({ success: true, data: false });
  });
});

describe('page clicks', () => {
  const page = { tabId: 4, frameId: 2, url: 'https://tracker.test/torrents', contentScript: true };
  const link = { tabId: 4, frameId: 2, linkUrl: 'https://tracker.test/dl/7', pageUrl: page.url };
  const crossSeed: ClickChoice = { kind: 'cross-seed', instanceId: '1', label: 'Cross-seed in qui', instance: 'seedbox' };
  const otherPath: ClickChoice = { kind: 'other-path', instanceId: '1', label: 'Other path…', instance: 'seedbox' };
  const add = (category: string, gone = false, instanceId = '1'): ClickChoice =>
    ({ kind: 'add', target: { instanceId, category }, gone, label: category, instance: 'seedbox' });

  function clicks(choices: ClickChoice[]) {
    const done: unknown[][] = [];
    const asked: (string | undefined)[] = [];
    const { handlers, notices } = setup({
      pages: pages({
        nameSelector: async () => '',
        clickChoices: async (pageUrl) => {
          asked.push(pageUrl);
          return choices;
        },
        addFromPage: async (...args) => void done.push(['add', ...args]),
        openCrossSeed: async (...args) => void done.push(['cross-seed', ...args]),
        openOtherPath: async (...args) => void done.push(['other-path', ...args]),
      }),
    });
    const choose = (choice: ClickChoice, linkUrl = link.linkUrl, sender: RequestSender = page) =>
      handleRequest(handlers, { type: 'click-choice', linkUrl, choice }, sender);
    return { handlers, notices, done, asked, choose };
  }

  test('a page check starts with the click choices of its site', async () => {
    const choices = [crossSeed, add('movies')];
    const { handlers, asked } = clicks(choices);

    expect(await handleRequest(handlers, { type: 'start-page-check' }, page))
      .toMatchObject({ success: true, data: { clickChoices: choices } });
    expect(asked).toEqual(['https://tracker.test/torrents']);
  });

  test('a click choice runs for the link of its tab, with the instance and category that the site has', async () => {
    const { choose, done, asked } = clicks([crossSeed, add('movies'), add('tv'), otherPath]);

    const smuggled = { ...add('tv'), target: { instanceId: '1', category: 'tv', savePath: '/elsewhere' } } as unknown as ClickChoice;
    for (const choice of [smuggled, crossSeed, otherPath]) {
      expect(await choose({ ...choice, label: 'Anything the page says', instance: 'evil' })).toEqual({ success: true, data: undefined });
    }

    expect(done).toEqual([
      ['add', link, { instanceId: '1', category: 'tv' }],
      ['cross-seed', link, '1'],
      ['other-path', link, '1'],
    ]);
    expect(asked).toEqual(Array(3).fill('https://tracker.test/torrents'));
  });

  test('a choice the site does not have runs nothing, and the notice asks for a new click', async () => {
    const { choose, done, notices } = clicks([add('movies')]);

    for (const choice of [add('tv'), add('movies', false, '2'), crossSeed, otherPath]) {
      expect(await choose(choice)).toMatchObject({ success: false });
    }

    expect(done).toEqual([]);
    expect(notices).toEqual(Array(4).fill(['Failed to Add Torrent', 'The click choices of this site changed. Click the link again.']));
  });

  test('a target that is gone adds nothing, and the notice names it', async () => {
    const { choose, done, notices } = clicks([add('movies', true)]);

    expect(await choose(add('movies'))).toMatchObject({ success: false });
    expect(done).toEqual([]);
    expect(notices).toEqual([['Failed to Add Torrent', 'seedbox / movies no longer exists. Pick a new target in options.']]);
  });

  test('a link that is not a magnet or a web link, or no tab, runs nothing', async () => {
    const { choose, done } = clicks([add('movies'), crossSeed, otherPath]);

    for (const choice of [add('movies'), crossSeed, otherPath]) {
      expect(await choose(choice, 'javascript:alert(1)')).toMatchObject({ success: false });
      expect(await choose(choice, 'data:application/x-bittorrent;base64,AA')).toMatchObject({ success: false });
      expect(await choose(choice, link.linkUrl, { ...page, tabId: undefined })).toMatchObject({ success: false });
    }
    expect(done).toEqual([]);
  });

  test('a badge opens the cross-seed picker only for a web link of its tab', async () => {
    const { handlers, done } = clicks([]);
    const open = (linkUrl: string, sender: RequestSender = page) =>
      handleRequest(handlers, { type: 'open-cross-seed-from-page', linkUrl, instanceId: '1' }, sender);

    expect(await open(link.linkUrl)).toEqual({ success: true, data: undefined });
    expect(await open('data:application/x-bittorrent;base64,AA')).toMatchObject({ success: false });
    expect(await open(link.linkUrl, { ...page, tabId: undefined })).toMatchObject({ success: false });
    expect(done).toEqual([['cross-seed', link, '1']]);
  });
});

describe('read-secrets', () => {
  const secrets = { apiKey: 'key', authPassword: 'pass' };
  const read = { type: 'read-secrets' };

  test('gives the secrets to a page of the extension', async () => {
    const { handlers } = setup({ readSecrets: async () => secrets });

    expect(await handleRequest(handlers, read, { tabId: 5, url: 'chrome-extension://abcdef/options.html', extensionPage: true }))
      .toEqual({ success: true, data: secrets });
  });

  test('gives nothing to a sender that is not a page of the extension', async () => {
    const { handlers } = setup({ readSecrets: async () => secrets });
    const refused = { success: false, error: { kind: 'other', message: 'Only a page of the extension can read the secrets' } } as const;

    expect(await handleRequest(handlers, read, { url: 'https://tracker.test/torrents', extensionPage: false })).toEqual(refused);
    expect(await handleRequest(handlers, read, {})).toEqual(refused);
    expect(await handleRequest(handlers, read, { tabId: 4, frameId: 0, url: 'https://tracker.test/torrents', contentScript: true }))
      .toEqual({ success: false, error: { kind: 'other', message: 'A web page cannot send this request' } });
  });
});

describe('save-connection', () => {
  const oldCache = {
    instances: [{ id: '1', name: 'Old server' }],
    categoriesByInstance: { '1': [{ name: 'movies' }] },
  };
  const unauthorized = 'Unauthorized (401). Check the API key and Basic Auth credentials.';

  /** The local storage keys in the order that they changed. */
  function watchWrites(): string[] {
    const writes: string[] = [];
    fakeBrowser.storage.local.onChanged.addListener((changes) => writes.push(...Object.keys(changes)));
    return writes;
  }

  beforeEach(async () => {
    fakeBrowser.reset();
    holdSecrets(secretStore(new IDBFactory()));
    await saveConnection({ url: 'https://old.test', apiKey: 'old-key', authUsername: '', authPassword: '' }, async () => ({ failedInstances: [] }));
    await fakeBrowser.storage.local.set({ cachedData: oldCache });
  });

  test('a new address clears the cache before it saves the address, and a failed refresh keeps it clear', async () => {
    const writes = watchWrites();
    const { handlers } = setup({
      saveConnection,
      refresh: async () => {
        throw new Error('Could not reach qui. Check the server URL, DNS, TLS certificate, or proxy settings.');
      },
    });

    await handleRequest(handlers, {
      type: 'save-connection', url: 'https://new.test/', apiKey: 'new-key', authUsername: '', authPassword: '',
    });

    expect(writes.indexOf('cachedData')).toBeGreaterThanOrEqual(0);
    expect(writes.indexOf('cachedData')).toBeLessThan(writes.indexOf('serverUrl'));
    const stored = await fakeBrowser.storage.local.get(['serverUrl', 'cachedData']);
    expect(stored).toEqual({ serverUrl: 'https://new.test' });
    expect((await loadConnection()).apiKey).toBe('new-key');
  });

  test('the same address with a trailing slash keeps the cache', async () => {
    const { handlers } = setup({ saveConnection, refresh: async () => ({ failedInstances: [] }) });

    const response = await handleRequest(handlers, {
      type: 'save-connection', url: 'https://old.test//', apiKey: 'new-key', authUsername: '', authPassword: '',
    });

    expect(response).toEqual({ success: true, data: { failedInstances: [] } });
    expect(await fakeBrowser.storage.local.get(['serverUrl', 'cachedData'])).toEqual({
      serverUrl: 'https://old.test',
      cachedData: oldCache,
    });
  });

  test('a failed refresh keeps the new settings and returns the error', async () => {
    const { handlers } = setup({
      saveConnection,
      refresh: async () => {
        throw new Error(unauthorized);
      },
    });

    const response = await handleRequest(handlers, {
      type: 'save-connection', url: 'https://new.test', apiKey: 'new-key', authUsername: 'user', authPassword: 'pass',
    });

    expect(response).toEqual({ success: false, error: { kind: 'other', message: unauthorized } });
    expect(await loadConnection()).toEqual({ url: 'https://new.test', apiKey: 'new-key', authUsername: 'user', authPassword: 'pass' });
  });
});


describe('page checks', () => {
  const name = 'Some.Show.S01.1080p.WEB-DL.DDP5.1.H.264-GRP';

  async function checkName(status: number, body: unknown, params: { name: string; size?: PageSize } = { name }) {
    const asked: unknown[] = [];
    const { handlers } = setup({
      qui: qui({
        checkRelease: async (request) => {
          asked.push(request);
          return { status, body };
        },
      }),
    });
    const response = await handleRequest(handlers, { type: 'check-release', ...params });
    if (!response.success) throw new Error(response.error.message);
    return { ...(response.data as { badge: unknown; refused: boolean }), asked };
  }

  function match(over: Record<string, unknown> = {}) {
    return {
      instanceId: 1, instanceName: 'seedbox', torrentHash: 'abc', torrentName: name,
      matchType: 'size', sizeDiff: 0.1, progress: 1, ...over,
    };
  }

  test('a magnet hash that an instance holds gives "you have this torrent"', async () => {
    const asked: [string, string[]][] = [];
    const { handlers } = setup({
      qui: qui({
        checkDuplicates: async (instanceId, hashes) => {
          asked.push([instanceId, hashes]);
          return instanceId === '3'
            ? [{ hash: 'ABCDEF', name: 'Film.2020.1080p-GRP', matched_hashes: ['ABCDEF'] }]
            : [];
        },
      }),
    });

    const response = await handleRequest(handlers, { type: 'check-hashes', hashes: ['abcdef', '012345'] });

    expect(asked).toEqual([['1', ['abcdef', '012345']], ['3', ['abcdef', '012345']]]);
    expect(response).toEqual({
      success: true,
      data: {
        abcdef: { kind: 'have-torrent', instanceId: '3', instanceName: 'nas', hash: 'abcdef', torrentName: 'Film.2020.1080p-GRP', ready: true },
      },
    });
  });

  test('a magnet that matches a held torrent by its other hash opens the held torrent', async () => {
    const { handlers } = setup({
      qui: qui({
        checkDuplicates: async (instanceId) => instanceId === '3'
          ? [{ hash: 'C0FFEE', name: 'Film.2020.1080p-GRP', matched_hashes: ['ABCDEF'] }]
          : [],
      }),
    });

    const response = await handleRequest(handlers, { type: 'check-hashes', hashes: ['abcdef'] });

    expect(response).toEqual({
      success: true,
      data: {
        abcdef: { kind: 'have-torrent', instanceId: '3', instanceName: 'nas', hash: 'c0ffee', torrentName: 'Film.2020.1080p-GRP', ready: true },
      },
    });
  });

  test('an instance that fails the hash check leaves the badges of the others', async () => {
    const { handlers } = setup({
      qui: qui({
        checkDuplicates: async (instanceId) => {
          if (instanceId === '1') throw new Error('HTTP 409: instance is not connected');
          return [{ hash: 'ABCDEF', name: 'Film.2020.1080p-GRP', matched_hashes: ['ABCDEF'] }];
        },
      }),
    });

    const response = await handleRequest(handlers, { type: 'check-hashes', hashes: ['abcdef'] });

    expect(response).toEqual({
      success: true,
      data: {
        abcdef: { kind: 'have-torrent', instanceId: '3', instanceName: 'nas', hash: 'abcdef', torrentName: 'Film.2020.1080p-GRP', ready: true },
      },
    });
  });

  test('the hash check fails when every instance fails', async () => {
    const { handlers } = setup({
      qui: qui({
        checkDuplicates: async () => {
          throw new Error('Could not reach qui.');
        },
      }),
    });

    const response = await handleRequest(handlers, { type: 'check-hashes', hashes: ['abcdef'] });

    expect(response).toEqual({ success: false, error: { kind: 'other', message: 'Could not reach qui.' } });
  });

  test('the name check asks only the enabled instances and sends the size', async () => {
    const { asked } = await checkName(404, { canCrossSeed: false, matches: [], recommendation: 'skip' }, { name, size: { bytes: 5_000, margin: 0 } });
    expect(asked).toEqual([{ name, size: 5_000, instanceIds: ['1', '3'] }]);
  });

  describe('a size match', () => {
    const GiB = 1024 ** 3;
    const stated = { bytes: 8_534_497_185, margin: 0 };
    const shown = { bytes: Math.round(7.95 * GiB), margin: Math.floor(0.005 * GiB) };
    const percentApart = (page: number, held: number) => (Math.abs(page - held) / held) * 100;
    const heldBy = (sizeDiff: number, size: PageSize) =>
      checkName(200, { canCrossSeed: true, matches: [match({ sizeDiff })], recommendation: 'download' }, { name, size });

    test('another file, 100 MB smaller than the size that the page states, gives no badge', async () => {
      const { badge } = await heldBy(percentApart(stated.bytes, Math.round(7.85 * GiB)), stated);
      expect(badge).toEqual({ kind: 'none' });
    });

    test('a file a few bytes off the size that the page states, such as one with edited tags, gives no badge', async () => {
      const page = { bytes: 18_881_841_544, margin: 0 };
      const { badge } = await heldBy(percentApart(page.bytes, 18_881_841_538), page);
      expect(badge).toEqual({ kind: 'none' });
    });

    test('a few extra small files on top of the stated size still give the badge', async () => {
      const { badge } = await heldBy(percentApart(stated.bytes, stated.bytes - 4096), stated);
      expect(badge).toMatchObject({ kind: 'has-release' });
    });

    test('a size that the page rounds gets the rounding as room', async () => {
      const inside = await heldBy(percentApart(shown.bytes, shown.bytes + shown.margin), shown);
      const outside = await heldBy(percentApart(shown.bytes, shown.bytes - shown.margin - 2 * 1024 ** 2), shown);
      expect(inside.badge).toMatchObject({ kind: 'has-release' });
      expect(outside.badge).toEqual({ kind: 'none' });
    });

    test('a size difference that is not a number gives no badge', async () => {
      const { badge } = await checkName(200, {
        canCrossSeed: true, matches: [match({ sizeDiff: 'small' }), match({ matchType: 'exact', sizeDiff: undefined })], recommendation: 'download',
      }, { name, size: stated });
      expect(badge).toEqual({ kind: 'none' });
    });

    test('a match of another size does not hide a match of the same size', async () => {
      const { badge } = await checkName(200, {
        canCrossSeed: true,
        matches: [match({ torrentHash: 'other', sizeDiff: 1.25 }), match({ instanceId: 3, instanceName: 'nas', matchType: 'exact', sizeDiff: undefined })],
        recommendation: 'download',
      }, { name, size: stated });
      expect(badge).toMatchObject({ kind: 'has-release', instanceId: '3' });
    });
  });

  test('a ready match backed by a size gives a green "qui has this release"', async () => {
    const { badge, refused } = await checkName(200, { canCrossSeed: true, matches: [match()], recommendation: 'download' });
    expect(refused).toBe(false);
    expect(badge).toEqual({
      kind: 'has-release', instanceId: '1', instanceName: 'seedbox', hash: 'abc', torrentName: name, ready: true, byNameOnly: false,
    });
  });

  test('a match without a size says that it matched by name only', async () => {
    const { badge } = await checkName(200, {
      canCrossSeed: true, matches: [match({ matchType: 'metadata', sizeDiff: undefined })], recommendation: 'download',
    });
    expect(badge).toMatchObject({ kind: 'has-release', ready: true, byNameOnly: true });
  });

  test('a ready match wins over a match that is still downloading', async () => {
    const { badge } = await checkName(200, {
      canCrossSeed: true,
      matches: [match({ instanceId: 3, instanceName: 'nas', progress: 0.4 }), match()],
      recommendation: 'download',
    });
    expect(badge).toMatchObject({ kind: 'has-release', instanceId: '1', ready: true });
  });

  test('a match that is still downloading gives a grey badge', async () => {
    const { badge } = await checkName(202, {
      canCrossSeed: false, matches: [match({ progress: 0.42 })], recommendation: 'download',
    });
    expect(badge).toMatchObject({ kind: 'has-release', ready: false });
  });

  test('a season pack that qui can assemble gives the episode count', async () => {
    const { badge } = await checkName(200, {
      canCrossSeed: true, matches: [], recommendation: 'download',
      seasonPack: { instanceId: 3, matchedEpisodes: 8, totalEpisodes: 10, coverage: 0.8, thresholdSkipped: false, belowThreshold: false },
    });
    expect(badge).toEqual({ kind: 'episodes', instanceId: '3', instanceName: 'nas', held: 8, total: 10, belowThreshold: false });
  });

  test('a season pack below the threshold of qui gives the episode count, marked as below it, in the same answer', async () => {
    const { badge, asked } = await checkName(404, {
      canCrossSeed: false, matches: [], recommendation: 'skip',
      seasonPack: { instanceId: 1, matchedEpisodes: 5, totalEpisodes: 8, coverage: 0.625, thresholdSkipped: false, belowThreshold: true },
    });
    expect(asked).toHaveLength(1);
    expect(badge).toEqual({ kind: 'episodes', instanceId: '1', instanceName: 'seedbox', held: 5, total: 8, belowThreshold: true });
  });

  test('a season pack with no episode held gives no badge', async () => {
    const { badge } = await checkName(404, {
      canCrossSeed: false, matches: [], recommendation: 'skip',
      seasonPack: { instanceId: 1, matchedEpisodes: 0, totalEpisodes: 8, coverage: 0, thresholdSkipped: false, belowThreshold: true },
    });
    expect(badge).toEqual({ kind: 'none' });
  });

  test('no match gives no badge', async () => {
    const { badge } = await checkName(404, { canCrossSeed: false, matches: [], recommendation: 'skip' });
    expect(badge).toEqual({ kind: 'none' });
  });

  test('a key without cross-seed access gives no badge and reports the refusal', async () => {
    const { badge, refused } = await checkName(403, { error: 'forbidden' });
    expect(badge).toEqual({ kind: 'none' });
    expect(refused).toBe(true);
  });

  test('an answer that is not a refusal reports none', async () => {
    const { refused } = await checkName(404, { matches: [] });
    expect(refused).toBe(false);
  });

  test('an answer that this version does not know gives no badge', async () => {
    const unknown: [number, unknown][] = [
      [201, { canCrossSeed: true, matches: [match()] }],
      [200, { canCrossSeed: true, matches: [match({ matchType: 'fuzzy' })] }],
      [200, { canCrossSeed: true, matches: [match({ progress: 'done' })] }],
      [200, { canCrossSeed: true, matches: 'all of them' }],
      [200, { canCrossSeed: true, matches: [], seasonPack: { instanceId: 3, matchedEpisodes: 'eight' } }],
      [404, { canCrossSeed: false, matches: [], seasonPack: { instanceId: 3, matchedEpisodes: 5, totalEpisodes: 8 } }],
      [500, { canCrossSeed: true, matches: [match()] }],
      [200, { canCrossSeed: true, matches: [match({ instanceId: 9, instanceName: 'not enabled' })] }],
      [200, null],
    ];
    for (const [status, body] of unknown) {
      expect((await checkName(status, body)).badge).toEqual({ kind: 'none' });
    }
  });

  test('a release name over 300 characters gives no badge and asks nothing', async () => {
    const { handlers } = setup();
    expect(await handleRequest(handlers, { type: 'check-release', name: 'A'.repeat(301) })).toEqual({
      success: true, data: { badge: { kind: 'none' }, refused: false },
    });
  });

  test('a name check without enabled instances asks nothing', async () => {
    const { handlers } = setup({ pages: pages({ instances: async () => [] }) });
    expect(await handleRequest(handlers, { type: 'check-release', name })).toEqual({
      success: true, data: { badge: { kind: 'none' }, refused: false },
    });
  });

  test('opens a torrent in qui on its instance page, with the table filtered to its name so its cross-seeds show too', async () => {
    const opened: string[] = [];
    const { handlers } = setup({ pages: pages({ openTab: async (url) => { opened.push(url); } }) });

    await handleRequest(handlers, { type: 'open-torrent-in-qui', instanceId: '3', hash: 'abcdef', name: 'Some Show S01 1080p' });

    expect(opened).toEqual(['https://qui.test/instances/3?q=Some+Show+S01+1080p&torrent=abcdef']);
  });

  test('a badge click opens the cross-seed picker in the tab and frame that sent it', async () => {
    const opened: unknown[] = [];
    const { handlers } = setup({
      pages: pages({ openCrossSeed: async (...args) => { opened.push(args); } }),
    });

    const response = await handleRequest(
      handlers,
      { type: 'open-cross-seed-from-page', linkUrl: 'https://tracker.test/torrents/download/7', instanceId: '1' },
      { tabId: 12, frameId: 3 },
    );

    expect(response).toEqual({ success: true, data: undefined });
    expect(opened).toEqual([[{ tabId: 12, frameId: 3, linkUrl: 'https://tracker.test/torrents/download/7' }, '1']]);
  });

  test('a badge click from outside a tab fails', async () => {
    const { handlers } = setup();
    const response = await handleRequest(
      handlers,
      { type: 'open-cross-seed-from-page', linkUrl: 'https://tracker.test/torrents/download/7', instanceId: '1' },
    );
    expect(response).toMatchObject({ success: false });
  });

  test('a cross-seed from a page picker tells that page', async () => {
    const crossSeed = createPendingCrossSeed(memoryStore<CrossSeedPending>(), {
      proposals: async () => crossSeedMatch,
      apply: async () => {},
      check: unused,
      assemble: unused,
    });
    const page = { tabId: 12, frameId: 0, linkUrl: 'https://tracker.test/torrents/download/7' };
    const picker = await crossSeed.prepare(async () => ({ instanceId: '1', instanceName: 'First', file, page }));
    const told: unknown[] = [];
    const { handlers } = setup({ crossSeed, pages: pages({ pageAdded: async (p) => { told.push(p); } }) });

    await handleRequest(handlers, { type: 'apply-cross-seed', pendingId: picker!.id, targetHashes: ['aa'], tags: [] });

    expect(told).toEqual([page]);
  });
});

describe('remembered answers', () => {
  const name = 'Some.Show.S01.1080p.WEB-DL.DDP5.1.H.264-GRP';
  const found = {
    canCrossSeed: true,
    matches: [{ instanceId: 1, instanceName: 'seedbox', torrentHash: 'abc', torrentName: name, matchType: 'size', progress: 1 }],
    recommendation: 'download',
  };

  function counting(over: Partial<RequestDeps['qui']> = {}) {
    const calls: string[] = [];
    const fake = qui({
      checkRelease: async ({ name: asked }) => {
        calls.push(`release ${asked}`);
        return { status: 200, body: found };
      },
      checkDuplicates: async (instanceId, hashes) => {
        calls.push(`hashes ${instanceId} ${hashes.join(',')}`);
        return [];
      },
      findTorrentsBySource: async (instanceId, host, ids, { refresh } = {}) => {
        calls.push(`sources ${instanceId} ${host} ${ids.join(',')}${refresh ? ' refresh' : ''}`);
        return instanceId === '3' ? [] : [
          { hash: 'abc', name: 'Held.Release-GRP', comment: 'https://album.test/torrents.php?id=9&torrentid=6397286', progress: 0.4 },
          { hash: 'def', name: 'Other.Release-GRP', comment: 'https://album.test/torrents.php?id=6397287&torrentid=5', progress: 1 },
        ];
      },
      ...over,
    });
    return { calls, fake };
  }

  test('a name check asks qui once, and a recheck asks again', async () => {
    const { calls, fake } = counting();
    const { handlers } = setup({ qui: fake });

    const first = await handleRequest(handlers, { type: 'check-release', name, size: { bytes: 5, margin: 0 } });
    const second = await handleRequest(handlers, { type: 'check-release', name, size: { bytes: 5, margin: 0 } });
    await handleRequest(handlers, { type: 'check-release', name, size: { bytes: 6, margin: 0 } });
    await handleRequest(handlers, { type: 'check-release', name, size: { bytes: 5, margin: 1 } });
    await handleRequest(handlers, { type: 'check-release', name, size: { bytes: 5, margin: 0 }, fresh: true });

    expect(second).toEqual(first);
    expect(calls).toEqual([`release ${name}`, `release ${name}`, `release ${name}`, `release ${name}`]);
  });

  test('a name check of a torrent still downloading is not remembered', async () => {
    const { calls, fake } = counting({
      checkRelease: async ({ name: asked }) => {
        calls.push(`release ${asked}`);
        return { status: 200, body: { ...found, matches: [{ ...found.matches[0]!, progress: 0.5 }] } };
      },
    });
    const { handlers } = setup({ qui: fake });

    const first = await handleRequest(handlers, { type: 'check-release', name, size: { bytes: 5, margin: 0 } });
    await handleRequest(handlers, { type: 'check-release', name, size: { bytes: 5, margin: 0 } });

    expect(first).toMatchObject({ data: { badge: { kind: 'has-release', ready: false } } });
    expect(calls).toEqual([`release ${name}`, `release ${name}`]);
  });

  test('a refused name check is not kept', async () => {
    const calls: string[] = [];
    const { handlers } = setup({
      qui: qui({ checkRelease: async () => { calls.push('release'); return { status: 403, body: null }; } }),
    });

    await handleRequest(handlers, { type: 'check-release', name });
    await handleRequest(handlers, { type: 'check-release', name });

    expect(calls).toEqual(['release', 'release']);
  });

  test('a page check starts with the name selector of its site, and knows when name checks cannot run', async () => {
    let instances = [{ id: '1', name: 'seedbox' }];
    let status = 403;
    const { handlers, answers } = setup({
      qui: qui({ checkRelease: async () => ({ status, body: status === 200 ? found : null }) }),
      pages: pages({
        instances: async () => instances,
        nameSelector: async (pageUrl) => pageUrl === 'https://list.test/torrents?page=2' ? 'td.name a' : '',
      }),
    });
    const start = () => handleRequest(handlers, { type: 'start-page-check' }, { tabId: 1, url: 'https://list.test/torrents?page=2' });

    expect(await start()).toEqual({ success: true, data: { nameSelector: 'td.name a', nameChecks: 'allowed', clickChoices: [] } });
    await handleRequest(handlers, { type: 'check-release', name });
    expect(await start()).toMatchObject({ data: { nameChecks: 'refused' } });
    instances = [];
    expect(await start()).toMatchObject({ data: { nameChecks: 'no-instances' } });
    instances = [{ id: '1', name: 'seedbox' }];
    status = 200;
    await answers.clear();
    await handleRequest(handlers, { type: 'check-release', name });
    expect(await start()).toMatchObject({ data: { nameChecks: 'allowed' } });
  });

  test('a hash check asks only for the hashes that it has no answer for', async () => {
    const { calls, fake } = counting();
    const { handlers } = setup({ qui: fake });

    await handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });
    await handleRequest(handlers, { type: 'check-hashes', hashes: ['aa', 'bb'] });
    await handleRequest(handlers, { type: 'check-hashes', hashes: ['aa', 'bb'], fresh: true });

    expect(calls).toEqual(['hashes 1 aa', 'hashes 3 aa', 'hashes 1 bb', 'hashes 3 bb', 'hashes 1 aa,bb', 'hashes 3 aa,bb']);
  });

  test('an answer that arrives after a clear gives no badge, because it may come from the old server', async () => {
    let answerRelease = () => {};
    let answerHashes = () => {};
    const { handlers, answers } = setup({
      qui: qui({
        checkRelease: () => new Promise((resolve) => { answerRelease = () => resolve({ status: 200, body: found }); }),
        checkDuplicates: () => new Promise((resolve) => {
          answerHashes = () => resolve([{ hash: 'aa', name, matched_hashes: ['aa'] } as never]);
        }),
      }),
      pages: pages({ instances: async () => [{ id: '1', name: 'seedbox' }] }),
    });

    const release = handleRequest(handlers, { type: 'check-release', name });
    const hashes = handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await answers.clear();
    answerRelease();
    answerHashes();

    expect(await release).toEqual({ success: true, data: { badge: { kind: 'none' }, refused: false } });
    expect(await hashes).toEqual({ success: true, data: {} });
  });

  test('a hash check that one instance failed is not kept', async () => {
    const calls: string[] = [];
    const { handlers } = setup({
      qui: qui({
        checkDuplicates: async (instanceId) => {
          calls.push(instanceId);
          if (instanceId === '1') throw new Error('instance is not connected');
          return [];
        },
      }),
    });

    await handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });
    await handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });

    expect(calls).toEqual(['1', '3', '1', '3']);
  });

  test('an add, a cross-seed, and a new connection forget the badges', async () => {
    const { calls, fake } = counting();
    const { handlers, answers } = setup({
      qui: fake,
      oneTimePath: { prepare: unused, read: unused, apply: async () => ({ summary: 'Added' }) },
      saveConnection: async () => ({ ok: true }) as never,
    });
    const ask = () => handleRequest(handlers, { type: 'check-release', name });

    await ask();
    await handleRequest(handlers, { type: 'apply-one-time-path', pendingId: 'p', category: '', savePath: '/data' });
    await ask();
    await answers.lookup().write([['x', 1]]);
    await handleRequest(handlers, { type: 'save-connection', url: 'https://qui.test', apiKey: 'k', authUsername: '', authPassword: '' });
    await ask();

    expect(calls).toHaveLength(3);
    expect((await answers.lookup().read(['x'])).size).toBe(0);
  });

  test('a check that qui answers after a new connection keeps nothing of the old server', async () => {
    let answer = (_: unknown) => {};
    const releases: string[] = [];
    const { handlers } = setup({
      qui: qui({
        checkDuplicates: async () => {
          releases.push('asked');
          if (releases.length === 1) await new Promise((resolve) => { answer = resolve; });
          return [{ hash: 'AA', name: 'Old.Server.Torrent', matched_hashes: ['AA'] }];
        },
      }),
      saveConnection: async () => ({ ok: true }) as never,
    });

    const late = handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await handleRequest(handlers, { type: 'save-connection', url: 'https://qui.test', apiKey: 'k', authUsername: '', authPassword: '' });
    answer(undefined);
    await late;
    await handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });

    expect(releases).toEqual(['asked', 'asked', 'asked', 'asked']);
  });

  test('a check with no instance to ask keeps no answer', async () => {
    let instances: { id: string; name: string }[] = [];
    const { calls, fake } = counting();
    const { handlers } = setup({ qui: fake, pages: pages({ instances: async () => instances }) });

    await handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });
    await handleRequest(handlers, { type: 'check-sources', sources: ['album.test:12'] });
    instances = [{ id: '1', name: 'seedbox' }];
    await handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });
    await handleRequest(handlers, { type: 'check-sources', sources: ['album.test:12'] });

    expect(calls).toHaveLength(2);
  });

  test('a check that runs while a new connection is being saved keeps no answer, with or without instances to ask', async () => {
    let instances: { id: string; name: string }[] = [];
    let saved = () => {};
    const asked: string[] = [];
    const { handlers } = setup({
      qui: qui({
        checkDuplicates: async (instanceId) => {
          asked.push(instanceId);
          return instanceId === 'new' ? [{ hash: 'AA', name, matched_hashes: ['AA'] }] : [];
        },
      }),
      pages: pages({ instances: async () => instances }),
      saveConnection: () => new Promise((resolve) => { saved = () => resolve({ ok: true } as never); }),
    });
    const check = () => handleRequest(handlers, { type: 'check-hashes', hashes: ['aa'] });
    const connection = { type: 'save-connection', url: 'https://qui.test', apiKey: 'k', authUsername: '', authPassword: '' } as const;

    let saving = handleRequest(handlers, connection);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await check()).toEqual({ success: true, data: {} });
    instances = [{ id: 'new', name: 'seedbox' }];
    saved();
    await saving;
    expect(await check()).toMatchObject({ data: { aa: { kind: 'have-torrent', instanceId: 'new' } } });

    instances = [{ id: 'old', name: 'seedbox' }];
    saving = handleRequest(handlers, connection);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await check()).toEqual({ success: true, data: {} });
    instances = [{ id: 'new', name: 'seedbox' }];
    saved();
    await saving;
    expect(await check()).toMatchObject({ data: { aa: { kind: 'have-torrent', instanceId: 'new' } } });
    expect(asked).toEqual(['new', 'old', 'new']);
  });

  test('a source check asks each instance once per site, names the torrent whose comment names the source, and asks again only for a torrent still downloading', async () => {
    const { calls, fake } = counting();
    const { handlers } = setup({ qui: fake });
    const sources = ['album.test:6397286', 'album.test:6397287', 'movies.test:12'];

    const first = await handleRequest(handlers, { type: 'check-sources', sources });
    const second = await handleRequest(handlers, { type: 'check-sources', sources });

    expect(first).toEqual({
      success: true,
      data: {
        'album.test:6397286': {
          kind: 'have-torrent', instanceId: '1', instanceName: 'seedbox', hash: 'abc', torrentName: 'Held.Release-GRP', ready: false,
        },
      },
    });
    expect(second).toEqual(first);
    expect(calls.sort()).toEqual([
      'sources 1 album.test 6397286', 'sources 1 album.test 6397286,6397287', 'sources 1 movies.test 12',
      'sources 3 album.test 6397286', 'sources 3 album.test 6397286,6397287', 'sources 3 movies.test 12',
    ]);
  });

  test('a source check asks only for the sources that it has no answer for, and a recheck gets qui\'s current list', async () => {
    const { calls, fake } = counting();
    const { handlers } = setup({ qui: fake, pages: pages({ instances: async () => [{ id: '3', name: 'nas' }] }) });

    await handleRequest(handlers, { type: 'check-sources', sources: ['album.test:1'] });
    await handleRequest(handlers, { type: 'check-sources', sources: ['album.test:1', 'album.test:2'] });
    await handleRequest(handlers, { type: 'check-sources', sources: ['album.test:1'], fresh: true });

    expect(calls).toEqual(['sources 3 album.test 1', 'sources 3 album.test 2', 'sources 3 album.test 1 refresh']);
  });
});
