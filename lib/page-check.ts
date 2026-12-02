import { NONE, type PageBadge, type ShownBadge } from './page-badge';
import type { BackgroundRequest, RequestResult } from './requests';
import { folderName, readLayout } from './page-layouts';
import type { Magnet } from './torrent-links';

type PageRequest = 'check-hashes' | 'check-release' | 'check-sources' | 'open-torrent-in-qui' | 'open-cross-seed-from-page';

export type SendToBackground = <K extends PageRequest>(request: BackgroundRequest<K>) => Promise<RequestResult<K>>;

export interface NearWatcher {
  observe(row: Element): void;
  stop(): void;
}

export interface PageCheckDeps {
  document: Document;
  send: SendToBackground;
  fetchFileList(torrentId: string): Promise<Response>;
  nameSelector: string;
  watchNear(onNear: (rows: Element[]) => Promise<void>): NearWatcher;
  every(ms: number, tick: () => void): () => void;
}

export interface PageSummary {
  rows: number;
  checked: number;
  badges: number;
  refused: boolean;
}

export type PickResult =
  | { ok: true; selector: string }
  | { ok: false; reason: 'no-rows' | 'outside-row' | 'no-selector' | 'cancelled' };

export interface PageCheck {
  ready: Promise<PageSummary>;
  recheckLink(url: string): void;
  pick(): Promise<PickResult>;
  stop(): void;
}

interface TorrentRow {
  element: Element;
  links: Element[];
  urls: Set<string>;
  magnet?: Magnet;
  fileUrl?: string;
  fileListId?: string;
  source?: string;
  anchor: Element;
  releaseKey?: string;
  ticket: number;
  addedRechecks: number;
}

type ReleaseBadge = Extract<PageBadge, { kind: 'has-release' }>;

interface RowAnswer {
  row: TorrentRow;
  ticket: number;
  badge: PageBadge | null;
}

interface ReleaseQuery {
  name: string;
  size?: number;
}

const NAME_CHECKS_AT_ONCE = 6;
const FILE_LISTS_AT_ONCE = 2;
const ADDED_RECHECKS = 5;
const RECHECK_MS = 60_000;
const BADGE_ATTRIBUTE = 'data-qui-badge';

const CLASS_IS_STABLE = /^[a-z_-]+$/i;
const STATE_CLASSES = new Set(['active', 'hover', 'focus', 'selected', 'open', 'hidden', 'show', 'odd', 'even']);

function stableClasses(element: Element): string[] {
  return [...element.classList].filter((c) => CLASS_IS_STABLE.test(c) && !STATE_CLASSES.has(c.toLowerCase()));
}

export function nameSelectorFor(row: Element, target: Element, rows: Element[]): string | null {
  const path: Element[] = [];
  let element: Element | null = target;
  while (element && element !== row) {
    path.unshift(element);
    element = element.parentElement;
  }
  if (!element || path.length === 0) return null;
  const withClasses = (el: Element) => el.localName + stableClasses(el).map((c) => `.${c}`).join('');
  const last = path[path.length - 1]!;
  const candidates = [
    path.map(withClasses).join(' > '),
    stableClasses(last).length ? withClasses(last) : '',
    path.map((el) => el.localName).join(' > '),
  ].filter(Boolean);
  for (const selector of candidates) {
    const found = (r: Element) => r.querySelectorAll(selector);
    const mine = found(row);
    if (mine.length !== 1 || mine[0] !== target) continue;
    const fitting = rows.filter((r) => found(r).length === 1).length;
    if (fitting * 2 > rows.length) return selector;
  }
  return null;
}

const BADGE_STYLE = `
:host { all: initial; display: inline; margin: 0 0 0 4px; }
button {
  all: unset; display: inline-block; padding: 0 4px; border-radius: 3px; white-space: nowrap; vertical-align: 1px;
  font: 700 9px/13px system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: 0.02em; color: #fff; cursor: pointer;
}
button[disabled] { cursor: default; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.have { background: oklch(0.55 0.17 260); }
.ready { background: oklch(0.55 0.15 150); }
.pending { background: oklch(0.5 0.01 260); }
`;

interface BadgeView {
  /** The few characters on the badge. */
  text: string;
  label: string;
  title: string;
  tone: 'have' | 'ready' | 'pending';
}

function badgeView(badge: ShownBadge): BadgeView {
  switch (badge.kind) {
    case 'have-torrent':
      return { text: 'qui ✓', label: 'You have this torrent', title: `${badge.instanceName}: ${badge.torrentName}`, tone: 'have' };
    case 'has-release': {
      const notes = [badge.ready ? '' : 'still downloading', badge.byNameOnly ? 'matched by name only' : ''].filter(Boolean);
      return {
        text: badge.ready ? 'qui ✓' : 'qui …',
        label: 'qui has this release',
        title: `${badge.instanceName}: ${badge.torrentName}${notes.length ? ` (${notes.join(', ')})` : ''}`,
        tone: badge.ready ? 'ready' : 'pending',
      };
    }
    case 'episodes':
      return {
        text: badge.total > 0 ? `qui ${badge.held}/${badge.total}` : `qui ${badge.held}`,
        label: badge.total > 0 ? `${badge.held}/${badge.total} episodes in qui` : `${badge.held} episodes in qui`,
        title: `${badge.instanceName} holds ${badge.held} episodes of this season pack`,
        tone: 'ready',
      };
    default: {
      const unhandled: never = badge;
      return unhandled;
    }
  }
}

function limiter(size: number): <T>(job: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (job) => {
    if (active < size) active++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

export function startPageCheck(deps: PageCheckDeps): PageCheck {
  const { document } = deps;
  const view = document.defaultView!;
  const layout = readLayout(document);
  let nameSelector = deps.nameSelector;

  const rows = new Map<Element, TorrentRow>();
  const seenLinks = new WeakSet<Element>();
  const checked = new WeakSet<Element>();
  const hashBadges = new Map<string, Promise<PageBadge>>();
  const releaseBadges = new Map<string, Promise<PageBadge>>();
  const fileListNames = new Map<string, Promise<string | null>>();
  const pending = new Set<TorrentRow>();
  const nameCheckSlot = limiter(NAME_CHECKS_AT_ONCE);
  const fileListSlot = limiter(FILE_LISTS_AT_ONCE);
  let stopRechecks: (() => void) | null = null;
  let nameChecksRefused = false;
  let firstError: unknown = null;
  let stopped = false;

  function fileListName(torrentId: string): Promise<string | null> {
    let name = fileListNames.get(torrentId);
    if (!name) {
      const onPage = layout.folderOnPage(torrentId);
      name = onPage !== undefined
        ? Promise.resolve(onPage)
        : fileListSlot(() => deps.fetchFileList(torrentId))
          .then(async (response) => {
            if (!response.ok) return null;
            const template = document.createElement('template');
            template.innerHTML = await response.text();
            return folderName(template.content);
          })
          .catch(() => null);
      fileListNames.set(torrentId, name);
    }
    return name;
  }

  function findRows(sweep: boolean): TorrentRow[] {
    const found: TorrentRow[] = [];
    for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      if (seenLinks.has(link)) continue;
      seenLinks.add(link);
      const torrent = layout.torrentLink(link);
      if (!torrent) continue;
      let row = rows.get(torrent.row);
      if (!row) {
        row = { element: torrent.row, links: [], urls: new Set(), anchor: torrent.anchor, ticket: 0, addedRechecks: 0 };
        rows.set(torrent.row, row);
        found.push(row);
      }
      row.links.push(link);
      if (!torrent.details) row.urls.add(link.href);
      row.magnet ??= torrent.magnet;
      row.fileUrl ??= torrent.fileUrl;
      row.source ??= torrent.source;
      if (torrent.fileListId) {
        row.fileListId ??= torrent.fileListId;
        row.anchor = torrent.anchor;
      }
    }
    if (sweep) {
      for (const [element, row] of rows) {
        if (element.isConnected) continue;
        rows.delete(element);
        pending.delete(row);
        for (const link of row.links) seenLinks.delete(link);
      }
    }
    return found;
  }

  function draw(row: TorrentRow, ticket: number, badge: PageBadge): boolean {
    if (ticket !== row.ticket) return false;
    row.element.querySelector(`[${BADGE_ATTRIBUTE}]`)?.remove();
    const showsAdd = row.magnet?.hash ? badge.kind === 'have-torrent' : badge.kind !== 'none';
    if (showsAdd) row.addedRechecks = 0;
    if ((badge.kind === 'has-release' && !badge.ready) || row.addedRechecks > 0) {
      pending.add(row);
      stopRechecks ??= deps.every(RECHECK_MS, recheckPending);
    } else {
      pending.delete(row);
    }
    if (badge.kind === 'none' || stopped) return false;
    const { text, label, title, tone } = badgeView(badge);
    const host = document.createElement('span');
    host.setAttribute(BADGE_ATTRIBUTE, badge.kind);
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = BADGE_STYLE;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = tone;
    button.title = `${label}. ${title}`;
    button.setAttribute('aria-label', label);
    button.textContent = text;
    const click = clickAction(row, badge);
    if (click) {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        click().catch(() => {});
      });
    } else {
      button.disabled = true;
    }
    shadow.append(style, button);
    const named = row.fileListId ? null : layout.rowName(row.element, row.urls, nameSelector);
    const anchor = named?.element ?? row.anchor;
    if (anchor.isConnected && row.element.contains(anchor) && anchor !== row.element) anchor.after(host);
    else row.element.append(host);
    return true;
  }

  function clickAction(row: TorrentRow, badge: ShownBadge): (() => Promise<unknown>) | null {
    const openInQui = (hash: string) => () => deps.send({ type: 'open-torrent-in-qui', instanceId: badge.instanceId, hash });
    const openPicker = row.fileUrl
      ? () => deps.send({ type: 'open-cross-seed-from-page', linkUrl: row.fileUrl!, instanceId: badge.instanceId })
      : null;
    switch (badge.kind) {
      case 'have-torrent':
        return openInQui(badge.hash);
      case 'has-release':
        return openPicker ?? openInQui(badge.hash);
      case 'episodes':
        return openPicker;
      default: {
        const unhandled: never = badge;
        return unhandled;
      }
    }
  }

  async function releaseQuery(row: TorrentRow): Promise<ReleaseQuery | null> {
    const named = layout.rowName(row.element, row.urls, nameSelector);
    const size = row.magnet?.size ?? layout.rowSize(row.element, named?.element);
    if (row.fileListId) {
      const name = await fileListName(row.fileListId);
      return name ? { name, size } : null;
    }
    const name = row.magnet?.name ?? named?.name;
    return name ? { name, size } : null;
  }

  function nameBadge(row: TorrentRow, query: ReleaseQuery, recheck: boolean): Promise<PageBadge> {
    const key = `${query.name}\n${query.size ?? ''}`;
    row.releaseKey = key;
    let badge = releaseBadges.get(key);
    if (!badge) {
      badge = nameCheckSlot(() => deps.send({ type: 'check-release', ...query, ...(recheck && { fresh: true }) })).then((answer) => {
        if (answer.refused) nameChecksRefused = true;
        return answer.badge;
      });
      releaseBadges.set(key, badge);
      badge.catch(() => releaseBadges.delete(key));
    }
    return badge;
  }

  /** The badge that the name of a row gets; null once qui refuses name checks. */
  async function nameAnswer(row: TorrentRow, recheck: boolean): Promise<PageBadge | null> {
    if (nameChecksRefused) return null;
    const query = await releaseQuery(row);
    if (!query || nameChecksRefused) return NONE;
    return nameBadge(row, query, recheck);
  }

  /**
   * A release that qui holds is this row's own torrent when its comment names the row's source.
   * One request per instance for the whole pass; a failure leaves the release badges as they are.
   */
  async function findOwnTorrents(answers: RowAnswer[]): Promise<void> {
    const byInstance = new Map<string, RowAnswer[]>();
    for (const answer of answers) {
      if (answer.badge?.kind !== 'has-release' || !answer.row.source) continue;
      const list = byInstance.get(answer.badge.instanceId) ?? [];
      list.push(answer);
      byInstance.set(answer.badge.instanceId, list);
    }
    await Promise.all([...byInstance].map(async ([instanceId, list]) => {
      const rows = list.map(({ row, badge }) => ({ hash: (badge as ReleaseBadge).hash, source: row.source! }));
      const own = await deps.send({ type: 'check-sources', instanceId, rows }).catch((): string[] => []);
      for (const answer of list) {
        const { hash, instanceName, torrentName } = answer.badge as ReleaseBadge;
        if (own.includes(hash)) answer.badge = { kind: 'have-torrent', instanceId, instanceName, hash, torrentName };
      }
    }));
  }

  /** `recheck` asks qui again, past the answers that the background remembers. */
  async function checkRows(candidates: Element[], recheck = false): Promise<{ checked: number; badges: number }> {
    const fresh: TorrentRow[] = [];
    for (const element of candidates) {
      const row = rows.get(element);
      if (!row || checked.has(element)) continue;
      checked.add(element);
      fresh.push(row);
    }
    const exact = new Map<string, Promise<PageBadge> | undefined>();
    for (const row of fresh) {
      const hash = row.magnet?.hash;
      if (hash && !exact.has(hash)) exact.set(hash, hashBadges.get(hash));
    }
    const unknown = [...exact].filter(([, badge]) => !badge).map(([hash]) => hash);
    if (unknown.length) {
      const answer = deps.send({ type: 'check-hashes', hashes: unknown, ...(recheck && { fresh: true }) });
      for (const hash of unknown) {
        const badge = answer.then((found) => found[hash] ?? NONE);
        exact.set(hash, badge);
        hashBadges.set(hash, badge);
        badge.catch(() => hashBadges.delete(hash));
      }
    }
    const answers = (await Promise.all(fresh.map(async (row): Promise<RowAnswer | null> => {
      const ticket = ++row.ticket;
      try {
        const hash = row.magnet?.hash;
        const found = hash ? await exact.get(hash)! : NONE;
        return { row, ticket, badge: found.kind !== 'none' ? found : await nameAnswer(row, recheck) };
      } catch (err) {
        checked.delete(row.element);
        firstError ??= err;
        return null;
      }
    }))).filter((answer) => answer !== null);
    await findOwnTorrents(answers);
    let badges = 0;
    for (const { row, ticket, badge } of answers) {
      if (badge && draw(row, ticket, badge)) badges++;
    }
    return { checked: fresh.length, badges };
  }

  function recheckPending(): void {
    if (pending.size === 0) {
      stopRechecks?.();
      stopRechecks = null;
      return;
    }
    if (document.hidden) return;
    for (const row of pending) {
      if (row.addedRechecks > 0) row.addedRechecks--;
      forget(row);
    }
    void checkRows([...pending].map((r) => r.element), true);
  }

  function forget(row: TorrentRow): void {
    checked.delete(row.element);
    if (row.magnet?.hash) hashBadges.delete(row.magnet.hash);
    if (row.releaseKey) releaseBadges.delete(row.releaseKey);
  }

  let firstPass: ((result: Promise<PageSummary>) => void) | null = null;
  const ready = new Promise<PageSummary>((resolve) => {
    firstPass = resolve;
  });

  const near = deps.watchNear(async (elements) => {
    const result = checkRows(elements);
    if (firstPass) {
      const resolve = firstPass;
      firstPass = null;
      resolve(result.then(({ checked: count, badges }) => {
        if (firstError) throw firstError;
        return { rows: rows.size, checked: count, badges, refused: nameChecksRefused };
      }));
    }
    await result;
  });

  const isOurs = (node: Node) => node instanceof view.Element && node.hasAttribute(BADGE_ATTRIBUTE);
  let rescan: { sweep: boolean } | null = null;
  const mutations = new view.MutationObserver((records) => {
    const added = records.some((r) => [...r.addedNodes].some((n) => !isOurs(n)));
    const removed = records.some((r) => [...r.removedNodes].some((n) => !isOurs(n)));
    if (!added && !removed) return;
    if (rescan) {
      rescan.sweep ||= removed;
      return;
    }
    rescan = { sweep: removed };
    queueMicrotask(() => {
      const { sweep } = rescan!;
      rescan = null;
      if (!stopped) for (const row of findRows(sweep)) near.observe(row.element);
    });
  });

  const initial = findRows(false);
  if (initial.length === 0 && firstPass) {
    (firstPass as (result: Promise<PageSummary>) => void)(Promise.resolve({ rows: 0, checked: 0, badges: 0, refused: false }));
    firstPass = null;
  }
  for (const row of initial) near.observe(row.element);
  mutations.observe(document.body, { childList: true, subtree: true });

  function pick(): Promise<PickResult> {
    if (rows.size === 0) return Promise.resolve({ ok: false, reason: 'no-rows' });
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.setAttribute(BADGE_ATTRIBUTE, 'pick');
      overlay.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; pointer-events: none; '
        + 'outline: 2px solid oklch(0.623 0.188 260); background: oklch(0.623 0.188 260 / 0.15); display: none;';
      document.body.append(overlay);
      const finish = (result: PickResult) => {
        document.removeEventListener('mousemove', move, true);
        document.removeEventListener('click', click, true);
        document.removeEventListener('keydown', key, true);
        overlay.remove();
        resolve(result);
      };
      const move = (event: MouseEvent) => {
        const target = event.target as Element;
        const box = target.getBoundingClientRect();
        Object.assign(overlay.style, {
          display: 'block', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
        });
      };
      const click = (event: MouseEvent) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        const target = event.target as Element;
        const row = [...rows.values()].find((r) => r.element.contains(target));
        if (!row) return finish({ ok: false, reason: 'outside-row' });
        const selector = nameSelectorFor(row.element, target, [...rows.keys()]);
        if (!selector) return finish({ ok: false, reason: 'no-selector' });
        nameSelector = selector;
        releaseBadges.clear();
        const seen = [...rows.keys()].filter((element) => checked.has(element));
        for (const element of seen) checked.delete(element);
        void checkRows(seen);
        finish({ ok: true, selector });
      };
      const key = (event: KeyboardEvent) => {
        if (event.key === 'Escape') finish({ ok: false, reason: 'cancelled' });
      };
      document.addEventListener('mousemove', move, true);
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', key, true);
    });
  }

  return {
    ready,
    recheckLink(url) {
      const matching = [...rows.values()].filter((row) => row.urls.has(url));
      for (const row of matching) {
        row.addedRechecks = ADDED_RECHECKS;
        forget(row);
      }
      void checkRows(matching.map((r) => r.element), true);
    },
    pick,
    stop() {
      stopped = true;
      near.stop();
      mutations.disconnect();
      stopRechecks?.();
      for (const host of document.querySelectorAll(`[${BADGE_ATTRIBUTE}]`)) host.remove();
    },
  };
}
