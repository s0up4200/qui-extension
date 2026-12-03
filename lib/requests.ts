import type * as api from './api';
import type { RefreshResult } from './cache';
import type { Connection, saveConnection } from './connection';
import type { CrossSeedSelection, PendingCrossSeed } from './pending-cross-seed';
import type { PendingOneTimePath } from './pending-one-time-path';
import type { Secrets } from './secret-store';
import type { AnswerCache } from './answer-cache';
import { sameChoice, type ClickChoice, type ClickTarget } from './click-targets';
import type { PickResult } from './page-check';
import { badgeFromReleaseCheck, badgesFromDuplicates, isRefusal, NONE, stillDownloading, type PageBadge } from './page-badge';
import { commentSources } from './page-layouts';
import { splitSource, type PageSize } from './torrent-links';

export interface RequestSender {
  tabId?: number;
  frameId?: number;
  url?: string;
  contentScript?: boolean;
  extensionPage?: boolean;
}

export const CONTENT_SCRIPT_REQUESTS = [
  'start-page-check',
  'check-hashes',
  'check-sources',
  'check-release',
  'open-torrent-in-qui',
  'open-cross-seed-from-page',
  'save-pick',
  'click-choice',
] as const satisfies readonly RequestName[];

export type ContentScriptRequest = (typeof CONTENT_SCRIPT_REQUESTS)[number];

export function requestSender(
  sender: { tab?: { id?: number }; frameId?: number; url?: string },
  extensionUrl: string,
): RequestSender {
  const extensionPage = sender.url?.startsWith(extensionUrl) === true;
  return {
    tabId: sender.tab?.id,
    frameId: sender.frameId,
    url: sender.url,
    contentScript: sender.tab !== undefined && !extensionPage,
    extensionPage,
  };
}

export interface PageLink {
  tabId: number;
  frameId: number;
  linkUrl: string;
  pageUrl?: string;
}

export interface PageDeps {
  instances(): Promise<api.Instance[]>;
  serverUrl(): Promise<string>;
  openTab(url: string): Promise<void>;
  openCrossSeed(link: PageLink, instanceId: string): Promise<void>;
  pageChecksOn(): Promise<boolean>;
  setPageChecks(on: boolean): Promise<void>;
  wantAutomaticSite(site: string): Promise<void>;
  setAutomaticSite(site: string, on: boolean): Promise<void>;
  setNameSelector(site: string, nameSelector: string): Promise<void>;
  removeSite(site: string): Promise<void>;
  pageAdded(link: PageLink): Promise<void>;
  nameSelector(pageUrl: string | undefined): Promise<string>;
  clickChoices(pageUrl: string | undefined): Promise<ClickChoice[]>;
  openOtherPath(link: PageLink, instanceId: string): Promise<void>;
  setClickTargets(site: string, targets: ClickTarget[]): Promise<void>;
  addFromPage(link: PageLink, target: ClickTarget): Promise<void>;
  savePick(pageUrl: string | undefined, result: PickResult): Promise<void>;
  secretsInReachOfPages(): Promise<boolean>;
}

export interface ReleaseCheck {
  badge: PageBadge;
  refused: boolean;
}

export type NameChecks = 'allowed' | 'refused' | 'no-instances';

export const PAGE_CHECKS_OFF = 'Page checks are off. Turn them on in the extension options.';
export const PAGE_CHECKS_NEED_A_SECRET_STORE =
  'Page checks are off, because this browser gives the extension no place for the API key that a script in a page cannot read. '
  + 'In Firefox, that is the case while "Never remember history" is on.';
const NAME_CHECKS_REFUSED = 'name-checks-refused';
const RELEASE_NAME_MAX = 300;

export interface RequestDeps {
  qui: Pick<typeof api, 'getInstances' | 'checkDuplicates' | 'checkRelease' | 'findTorrentsBySource' | 'searchTorrents' | 'getTorrentsByHash' | 'supportsPathAutocomplete' | 'listDirectories'>;
  crossSeed: PendingCrossSeed;
  oneTimePath: PendingOneTimePath;
  refresh(): Promise<RefreshResult>;
  saveConnection: typeof saveConnection;
  readSecrets(): Promise<Secrets>;
  notify(title: string, message: string): void;
  pages: PageDeps;
  answers: AnswerCache;
}

/** `stale`: a newer right-click replaced the torrent of the window. */
export type RequestErrorKind = 'stale' | 'other';

/** An error that keeps its kind when it crosses from the background to a page. */
export class RequestError extends Error {
  constructor(readonly kind: RequestErrorKind, message: string) {
    super(message);
  }
}

export type RequestResponse<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: { kind: RequestErrorKind; message: string } };

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error';
}

/**
 * Every background request: a message from a page that asks the background to do one job.
 * The handler of a request is the only source of its parameters and its result type.
 */
function pageLink(linkUrl: string, sender: RequestSender): PageLink {
  if (sender.tabId === undefined) throw new Error('A click must come from a tab');
  if (!/^(magnet:|https?:)/i.test(linkUrl)) throw new Error('Only a magnet or a web link can be added');
  return { tabId: sender.tabId, frameId: sender.frameId ?? 0, linkUrl, pageUrl: sender.url };
}

export function createRequestHandlers({ qui, crossSeed, oneTimePath, refresh, saveConnection, readSecrets, notify, pages, answers }: RequestDeps) {
  async function exactBadges(
    kind: 'hash' | 'source',
    keys: string[],
    fresh: boolean,
    ask: (instance: api.Instance, missing: string[]) => Promise<Map<string, PageBadge>>,
  ): Promise<Record<string, PageBadge>> {
    const lookup = answers.lookup();
    const keyOf = (key: string) => `${kind}:${key}`;
    const known = fresh ? new Map<string, unknown>() : await lookup.read(keys.map(keyOf));
    const found: Record<string, PageBadge> = {};
    for (const key of keys) {
      const badge = known.get(keyOf(key)) as PageBadge | undefined;
      if (badge && badge.kind !== 'none') found[key] = badge;
    }
    const missing = keys.filter((key) => !known.has(keyOf(key)));
    if (missing.length === 0) return found;
    const instances = await pages.instances();
    if (instances.length === 0) return found;
    const replies = await Promise.allSettled(instances.map((instance) => ask(instance, missing)));
    const failed = replies.find((a) => a.status === 'rejected');
    if (failed && replies.every((a) => a.status === 'rejected')) throw failed.reason;
    for (const reply of replies) {
      if (reply.status === 'rejected') continue;
      for (const [key, badge] of reply.value) found[key] ??= badge;
    }
    if (lookup.cleared()) return {};
    if (!failed) {
      await lookup.write(missing
        .map((key): [string, PageBadge] => [keyOf(key), found[key] ?? NONE])
        .filter(([, badge]) => !stillDownloading(badge)));
    }
    return found;
  }

  async function sourcesIn(instance: api.Instance, sources: string[], refresh: boolean): Promise<Map<string, PageBadge>> {
    const idsByHost = new Map<string, string[]>();
    for (const source of sources) {
      const { host, id } = splitSource(source);
      idsByHost.set(host, [...idsByHost.get(host) ?? [], id]);
    }
    const wanted = new Set(sources);
    const badges = new Map<string, PageBadge>();
    for (const [host, ids] of idsByHost) {
      for (const torrent of await qui.findTorrentsBySource(instance.id, host, ids, { refresh })) {
        for (const source of commentSources(torrent.comment)) {
          if (!wanted.has(source) || badges.has(source)) continue;
          badges.set(source, {
            kind: 'have-torrent',
            instanceId: instance.id,
            instanceName: instance.name,
            hash: torrent.hash,
            torrentName: torrent.name,
            ready: torrent.progress >= 1,
          });
        }
      }
    }
    return badges;
  }

  function whilePageChecksOn(handler: (...args: never[]) => Promise<unknown>) {
    return async (...args: never[]) => {
      if (!(await pages.pageChecksOn()) || await pages.secretsInReachOfPages()) throw new Error(PAGE_CHECKS_OFF);
      return handler(...args);
    };
  }

  const handlers = {
    'save-connection': async (connection: Connection) => {
      await answers.clear();
      try {
        return await saveConnection(connection, refresh);
      } finally {
        await answers.clear();
      }
    },
    'read-secrets': async (_params: object, sender: RequestSender = {}) => {
      if (!sender.extensionPage) throw new Error('Only a page of the extension can read the secrets');
      return readSecrets();
    },
    'test-connection': () => qui.getInstances(),
    'refresh-cache': () => refresh(),
    'search-torrents': ({ instanceId, query }: { instanceId: string; query: string }) =>
      qui.searchTorrents(instanceId, query),
    'lookup-torrents': ({ instanceId, hashes }: { instanceId: string; hashes: string[] }) =>
      qui.getTorrentsByHash(instanceId, hashes),
    'read-cross-seed': ({ pendingId }: { pendingId: string }) => crossSeed.read(pendingId),
    'pin-cross-seed-target': ({ pendingId, targetHash }: { pendingId: string; targetHash: string }) =>
      crossSeed.pin(pendingId, targetHash),
    'check-cross-seed-assemble': ({ pendingId, targetHashes }: { pendingId: string; targetHashes: string[] }) =>
      crossSeed.check(pendingId, targetHashes),
    'apply-cross-seed': async ({ pendingId, ...selection }: { pendingId: string } & CrossSeedSelection) => {
      try {
        const { summary, page } = await crossSeed.apply(pendingId, selection);
        await answers.clear();
        notify('Cross-seed Added', summary);
        if (page) await pages.pageAdded(page);
      } catch (err) {
        if (!(err instanceof RequestError && err.kind === 'stale')) notify('Failed to Add Cross-seed', errorMessage(err));
        throw err;
      }
    },
    'read-one-time-path': ({ pendingId }: { pendingId: string }) => oneTimePath.read(pendingId),
    'apply-one-time-path': async ({ pendingId, ...choice }: { pendingId: string; category: string; savePath: string }) => {
      const { summary, page } = await oneTimePath.apply(pendingId, choice);
      await answers.clear();
      notify('Torrent Added', summary);
      if (page) await pages.pageAdded(page);
    },
    'supports-path-autocomplete': ({ instanceId }: { instanceId: string }) => qui.supportsPathAutocomplete(instanceId),
    'list-directories': ({ instanceId, dirPath }: { instanceId: string; dirPath: string }) =>
      qui.listDirectories(instanceId, dirPath),
    /** `fresh` skips the remembered answers: a recheck must reach qui, and get its current list. */
    'check-hashes': ({ hashes, fresh = false }: { hashes: string[]; fresh?: boolean }) =>
      exactBadges('hash', hashes, fresh, async (instance, missing) =>
        badgesFromDuplicates(instance, await qui.checkDuplicates(instance.id, missing))),
    'check-sources': ({ sources, fresh = false }: { sources: string[]; fresh?: boolean }) =>
      exactBadges('source', sources, fresh, (instance, missing) => sourcesIn(instance, missing, fresh)),
    'check-release': async ({ name, size, fresh = false }: { name: string; size?: PageSize; fresh?: boolean }): Promise<ReleaseCheck> => {
      const lookup = answers.lookup();
      const key = `name:${size?.bytes ?? ''}:${size?.margin ?? ''}:${name}`;
      const known = fresh ? undefined : (await lookup.read([key])).get(key) as PageBadge | undefined;
      if (known) return { badge: known, refused: false };
      const instances = await pages.instances();
      if (instances.length === 0 || name.length > RELEASE_NAME_MAX) return { badge: NONE, refused: false };
      const answer = await qui.checkRelease({ name, size: size?.bytes, instanceIds: instances.map((i) => i.id) });
      if (lookup.cleared()) return { badge: NONE, refused: false };
      const check = { badge: badgeFromReleaseCheck(answer, instances, size), refused: isRefusal(answer) };
      if (check.refused) await lookup.write([[NAME_CHECKS_REFUSED, true]]);
      else if (!stillDownloading(check.badge)) await lookup.write([[key, check.badge]]);
      return check;
    },
    'start-page-check': async (
      _params: object,
      sender: RequestSender = {},
    ): Promise<{ nameSelector: string; nameChecks: NameChecks; clickChoices: ClickChoice[] }> => {
      const [nameSelector, instances, known, clickChoices] = await Promise.all([
        pages.nameSelector(sender.url),
        pages.instances(),
        answers.lookup().read([NAME_CHECKS_REFUSED]),
        pages.clickChoices(sender.url),
      ]);
      const nameChecks = instances.length === 0 ? 'no-instances' : known.has(NAME_CHECKS_REFUSED) ? 'refused' : 'allowed';
      return { nameSelector, nameChecks, clickChoices };
    },
    'click-choice': async ({ linkUrl, choice }: { linkUrl: string; choice: ClickChoice }, sender: RequestSender = {}) => {
      const link = pageLink(linkUrl, sender);
      const current = (await pages.clickChoices(sender.url)).find((known) => sameChoice(known, choice));
      if (!current) {
        const message = 'The click choices of this site changed. Click the link again.';
        notify('Failed to Add Torrent', message);
        throw new Error(message);
      }
      switch (current.kind) {
        case 'add':
          if (current.gone) {
            const message = `${current.instance} / ${current.label} no longer exists. Pick a new target in options.`;
            notify('Failed to Add Torrent', message);
            throw new Error(message);
          }
          return pages.addFromPage(link, current.target);
        case 'cross-seed':
          return pages.openCrossSeed(link, current.instanceId);
        case 'other-path':
          return pages.openOtherPath(link, current.instanceId);
        default: {
          const unhandled: never = current;
          return unhandled;
        }
      }
    },
    'set-click-targets': ({ site, targets }: { site: string; targets: ClickTarget[] }) => pages.setClickTargets(site, targets),
    'save-pick': ({ result }: { result: PickResult }, sender: RequestSender = {}) => pages.savePick(sender.url, result),
    'open-torrent-in-qui': async ({ instanceId, hash, name }: { instanceId: string; hash: string; name: string }) => {
      const url = new URL(`${await pages.serverUrl()}/instances/${encodeURIComponent(instanceId)}`);
      url.searchParams.set('q', name);
      url.searchParams.set('torrent', hash);
      try {
        await pages.openTab(url.href);
      } catch (err) {
        notify('Could not open qui', errorMessage(err));
        throw err;
      }
    },
    'open-cross-seed-from-page': (
      { linkUrl, instanceId }: { linkUrl: string; instanceId: string },
      sender: RequestSender = {},
    ) => {
      return pages.openCrossSeed(pageLink(linkUrl, sender), instanceId);
    },
    'page-checks-blocked': () => pages.secretsInReachOfPages(),
    'set-page-checks': async ({ on }: { on: boolean }) => {
      if (on && await pages.secretsInReachOfPages()) throw new Error(PAGE_CHECKS_NEED_A_SECRET_STORE);
      await pages.setPageChecks(on);
      if (!on) await answers.clear();
    },
    'want-automatic-site': ({ site }: { site: string }) => pages.wantAutomaticSite(site),
    'set-automatic-site': ({ site, on }: { site: string; on: boolean }) => pages.setAutomaticSite(site, on),
    'set-name-selector': ({ site, nameSelector }: { site: string; nameSelector: string }) =>
      pages.setNameSelector(site, nameSelector),
    'remove-site': ({ site }: { site: string }) => pages.removeSite(site),
  };
  const pageCheckRequests: ReadonlySet<string> = new Set(CONTENT_SCRIPT_REQUESTS);
  return Object.fromEntries(Object.entries(handlers).map(([name, handler]): [string, unknown] =>
    [name, pageCheckRequests.has(name) ? whilePageChecksOn(handler) : handler])) as typeof handlers;
}

export type RequestHandlers = ReturnType<typeof createRequestHandlers>;
export type RequestName = keyof RequestHandlers;
export type RequestParams<K extends RequestName> = Parameters<RequestHandlers[K]> extends [infer P, ...unknown[]] ? P : {};
export type RequestResult<K extends RequestName> = Awaited<ReturnType<RequestHandlers[K]>>;
export type BackgroundRequest<K extends RequestName> = { type: K } & RequestParams<K>;

/** Runs the handler that the message names. Never throws: a failure becomes an error response. */
export async function handleRequest(
  handlers: RequestHandlers,
  message: unknown,
  sender: RequestSender = {},
): Promise<RequestResponse> {
  const { type, ...params } = (message ?? {}) as { type?: unknown };
  if (typeof type !== 'string' || !Object.hasOwn(handlers, type)) {
    return { success: false, error: { kind: 'other', message: 'Unknown message type' } };
  }
  if (sender.contentScript && !(CONTENT_SCRIPT_REQUESTS as readonly string[]).includes(type)) {
    return { success: false, error: { kind: 'other', message: 'A web page cannot send this request' } };
  }
  const handler = handlers[type as RequestName] as (params: object, sender: RequestSender) => Promise<unknown>;
  try {
    return { success: true, data: await handler(params, sender) };
  } catch (err) {
    const kind = err instanceof RequestError ? err.kind : 'other';
    return { success: false, error: { kind, message: errorMessage(err) } };
  }
}
