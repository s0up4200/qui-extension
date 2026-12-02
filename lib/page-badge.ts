import type { DuplicateTorrent, Instance, ReleaseCheckAnswer } from './api';
import type { PageSize } from './torrent-links';

export type PageBadge =
  | { kind: 'have-torrent'; instanceId: string; instanceName: string; hash: string; torrentName: string; ready: boolean }
  | {
    kind: 'has-release';
    instanceId: string;
    instanceName: string;
    hash: string;
    torrentName: string;
    ready: boolean;
    byNameOnly: boolean;
  }
  | { kind: 'episodes'; instanceId: string; instanceName: string; held: number; total: number; belowThreshold: boolean }
  | { kind: 'none' };

export type ShownBadge = Exclude<PageBadge, { kind: 'none' }>;

export const NONE: PageBadge = { kind: 'none' };

export function badgesFromDuplicates(instance: Instance, duplicates: DuplicateTorrent[]): Map<string, PageBadge> {
  const badges = new Map<string, PageBadge>();
  for (const torrent of duplicates) {
    for (const matched of torrent.matched_hashes ?? []) {
      const hash = matched.toLowerCase();
      badges.set(hash, { kind: 'have-torrent', instanceId: instance.id, instanceName: instance.name, hash, torrentName: torrent.name, ready: true });
    }
  }
  return badges;
}

const MATCH_TYPES = ['exact', 'size', 'metadata'];
const EXTRA_FILES_BYTES = { least: 1024, most: 1024 ** 2 };

type Match = Extract<PageBadge, { kind: 'has-release' }>;

function sizesAgree(size: PageSize | undefined, percentApart: number): boolean {
  if (!size) return true;
  const apart = percentApart / 100;
  const bytesApart = Math.round((size.bytes * apart) / (1 + apart));
  return bytesApart <= size.margin
    || (bytesApart >= EXTRA_FILES_BYTES.least && bytesApart <= size.margin + EXTRA_FILES_BYTES.most);
}

function readMatch(raw: unknown, instances: Instance[], size: PageSize | undefined): Match | 'other-size' | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { instanceId, torrentHash, torrentName, matchType, progress, sizeDiff = 0 } = raw as Record<string, unknown>;
  if (typeof instanceId !== 'number' || typeof torrentHash !== 'string' || typeof torrentName !== 'string') return null;
  if (typeof matchType !== 'string' || !MATCH_TYPES.includes(matchType) || typeof progress !== 'number') return null;
  if (typeof sizeDiff !== 'number') return null;
  const instance = instances.find((i) => i.id === String(instanceId));
  if (!instance) return null;
  if (matchType === 'size' && !sizesAgree(size, sizeDiff)) return 'other-size';
  return {
    kind: 'has-release',
    instanceId: instance.id,
    instanceName: instance.name,
    hash: torrentHash,
    torrentName,
    ready: progress >= 1,
    byNameOnly: matchType === 'metadata',
  };
}

type Episodes = Extract<PageBadge, { kind: 'episodes' }>;

function readSeasonPack(raw: unknown, instances: Instance[], belowThreshold: boolean): Episodes | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { instanceId, matchedEpisodes, totalEpisodes } = raw as Record<string, unknown>;
  if (typeof instanceId !== 'number' || typeof matchedEpisodes !== 'number' || typeof totalEpisodes !== 'number') return null;
  const instance = instances.find((i) => i.id === String(instanceId));
  if (!instance || matchedEpisodes < 1) return null;
  return {
    kind: 'episodes', instanceId: instance.id, instanceName: instance.name, held: matchedEpisodes, total: totalEpisodes, belowThreshold,
  };
}

function rank(match: Match): number {
  return (match.ready ? 0 : 2) + (match.byNameOnly ? 1 : 0);
}

export function isRefusal({ status }: ReleaseCheckAnswer): boolean {
  return status === 403;
}

export function badgeFromReleaseCheck({ status, body }: ReleaseCheckAnswer, instances: Instance[], size?: PageSize): PageBadge {
  if (status !== 200 && status !== 202) return NONE;
  if (typeof body !== 'object' || body === null) return NONE;
  const { matches, seasonPack } = body as Record<string, unknown>;
  if (matches !== null && matches !== undefined && !Array.isArray(matches)) return NONE;
  const list = (matches ?? []) as unknown[];
  const read = list.map((m) => readMatch(m, instances, size));
  if (read.some((m) => m === null)) return NONE;
  const best = read.filter((m): m is Match => m !== 'other-size').sort((a, b) => rank(a) - rank(b))[0];
  if (best) return best;
  return readSeasonPack(seasonPack, instances, false) ?? NONE;
}

export function badgeFromSeasonPackCheck({ status, body }: ReleaseCheckAnswer, instances: Instance[]): PageBadge {
  if ((status !== 200 && status !== 404) || typeof body !== 'object' || body === null) return NONE;
  const { ready, matches } = body as Record<string, unknown>;
  if (!Array.isArray(matches)) return NONE;
  const held = matches.map((m) => readSeasonPack(m, instances, ready !== true)).filter((m) => m !== null);
  return held.sort((a, b) => b.held - a.held)[0] ?? NONE;
}
