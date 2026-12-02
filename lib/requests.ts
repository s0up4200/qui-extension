import type * as api from './api';
import type { RefreshResult } from './cache';
import type { Connection, saveConnection } from './connection';
import type { CrossSeedSelection, PendingCrossSeed } from './pending-cross-seed';
import type { PendingOneTimePath } from './pending-one-time-path';
import type { AnswerCache } from './answer-cache';
import { badgeFromReleaseCheck, badgesFromDuplicates, isRefusal, NONE, type PageBadge } from './page-badge';
import { commentSources } from './torrent-links';

export interface RequestSender {
  tabId?: number;
  frameId?: number;
}

export interface PageLink {
  tabId: number;
  frameId: number;
  linkUrl: string;
}

export interface PageDeps {
  instances(): Promise<api.Instance[]>;
  serverUrl(): Promise<string>;
  openTab(url: string): Promise<void>;
  openCrossSeed(link: PageLink, instanceId: string): Promise<void>;
  wantAutomaticSite(site: string): Promise<void>;
  setAutomaticSite(site: string, on: boolean): Promise<void>;
  setNameSelector(site: string, nameSelector: string): Promise<void>;
  removeSite(site: string): Promise<void>;
  pageAdded(link: PageLink): Promise<void>;
}

export interface ReleaseCheck {
  badge: PageBadge;
  refused: boolean;
}

/**
 * What the background remembers of qui's answers to page checks.
 * `matches`: page badges by hash and by release name, for a short time; cleared after each add.
 * `sources`: the torrent sources in the comment of each torrent that qui holds; a comment never changes.
 */
export interface PageAnswers {
  matches: AnswerCache;
  sources: AnswerCache;
}

export interface RequestDeps {
  qui: Pick<typeof api, 'getInstances' | 'checkDuplicates' | 'checkRelease' | 'getTorrentComments' | 'searchTorrents' | 'getTorrentsByHash' | 'supportsPathAutocomplete' | 'listDirectories'>;
  crossSeed: PendingCrossSeed;
  oneTimePath: PendingOneTimePath;
  refresh(): Promise<RefreshResult>;
  saveConnection: typeof saveConnection;
  notify(title: string, message: string): void;
  pages: PageDeps;
  answers: PageAnswers;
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
export function createRequestHandlers({ qui, crossSeed, oneTimePath, refresh, saveConnection, notify, pages, answers }: RequestDeps) {
  async function askHashes(hashes: string[]): Promise<Record<string, PageBadge>> {
    const instances = await pages.instances();
    const replies = await Promise.allSettled(instances.map(async (instance) =>
      badgesFromDuplicates(instance, await qui.checkDuplicates(instance.id, hashes))));
    const failed = replies.find((a) => a.status === 'rejected');
    if (failed && replies.every((a) => a.status === 'rejected')) throw failed.reason;
    const found: Record<string, PageBadge> = {};
    for (const reply of replies) {
      if (reply.status === 'rejected') continue;
      for (const [hash, badge] of reply.value) found[hash] ??= badge;
    }
    // A partial answer could miss the instance that holds a torrent, so only a full one is kept.
    if (!failed) await answers.matches.write(hashes.map((hash) => [`hash:${hash}`, found[hash] ?? NONE]));
    return found;
  }

  return {
    'save-connection': async (connection: Connection) => {
      await Promise.all([answers.matches.clear(), answers.sources.clear()]);
      return saveConnection(connection, refresh);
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
        await answers.matches.clear();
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
      await answers.matches.clear();
      notify('Torrent Added', summary);
      if (page) await pages.pageAdded(page);
    },
    'supports-path-autocomplete': ({ instanceId }: { instanceId: string }) => qui.supportsPathAutocomplete(instanceId),
    'list-directories': ({ instanceId, dirPath }: { instanceId: string; dirPath: string }) =>
      qui.listDirectories(instanceId, dirPath),
    /** `fresh` skips the remembered answers: a recheck must reach qui. */
    'check-hashes': async ({ hashes, fresh = false }: { hashes: string[]; fresh?: boolean }): Promise<Record<string, PageBadge>> => {
      const known = fresh ? new Map<string, unknown>() : await answers.matches.read(hashes.map((hash) => `hash:${hash}`));
      const found: Record<string, PageBadge> = {};
      for (const hash of hashes) {
        const badge = known.get(`hash:${hash}`) as PageBadge | undefined;
        if (badge && badge.kind !== 'none') found[hash] = badge;
      }
      const missing = hashes.filter((hash) => !known.has(`hash:${hash}`));
      return missing.length ? { ...found, ...await askHashes(missing) } : found;
    },
    'check-release': async ({ name, size, fresh = false }: { name: string; size?: number; fresh?: boolean }): Promise<ReleaseCheck> => {
      const key = `name:${size ?? ''}:${name}`;
      const known = fresh ? undefined : (await answers.matches.read([key])).get(key) as PageBadge | undefined;
      if (known) return { badge: known, refused: false };
      const instances = await pages.instances();
      if (instances.length === 0) return { badge: NONE, refused: false };
      const answer = await qui.checkRelease({ name, size, instanceIds: instances.map((i) => i.id) });
      const check = { badge: badgeFromReleaseCheck(answer, instances), refused: isRefusal(answer) };
      if (!check.refused) await answers.matches.write([[key, check.badge]]);
      return check;
    },
    /** The hashes whose torrent's comment names the source of its row: the exact torrent of that row. */
    'check-sources': async ({ instanceId, rows }: { instanceId: string; rows: { hash: string; source: string }[] }) => {
      const key = (hash: string) => `${instanceId}:${hash.toLowerCase()}`;
      const hashes = [...new Set(rows.map((row) => row.hash.toLowerCase()))];
      const known = await answers.sources.read(hashes.map(key));
      const missing = hashes.filter((hash) => !known.has(key(hash)));
      if (missing.length) {
        const comments = await qui.getTorrentComments(instanceId, missing);
        const read = missing.filter((hash) => hash in comments).map((hash): [string, string[]] =>
          [key(hash), commentSources(comments[hash]!)]);
        for (const [k, sources] of read) known.set(k, sources);
        await answers.sources.write(read);
      }
      return rows.filter((row) => (known.get(key(row.hash)) as string[] | undefined)?.includes(row.source))
        .map((row) => row.hash);
    },
    'open-torrent-in-qui': async ({ instanceId, hash }: { instanceId: string; hash: string }) => {
      const url = new URL(`${await pages.serverUrl()}/instances/${encodeURIComponent(instanceId)}`);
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
      if (sender.tabId === undefined) throw new Error('A badge click must come from a tab');
      return pages.openCrossSeed({ tabId: sender.tabId, frameId: sender.frameId ?? 0, linkUrl }, instanceId);
    },
    'want-automatic-site': ({ site }: { site: string }) => pages.wantAutomaticSite(site),
    'set-automatic-site': ({ site, on }: { site: string; on: boolean }) => pages.setAutomaticSite(site, on),
    'set-name-selector': ({ site, nameSelector }: { site: string; nameSelector: string }) =>
      pages.setNameSelector(site, nameSelector),
    'remove-site': ({ site }: { site: string }) => pages.removeSite(site),
  };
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
  const handler = handlers[type as RequestName] as (params: object, sender: RequestSender) => Promise<unknown>;
  try {
    return { success: true, data: await handler(params, sender) };
  } catch (err) {
    const kind = err instanceof RequestError ? err.kind : 'other';
    return { success: false, error: { kind, message: errorMessage(err) } };
  }
}
