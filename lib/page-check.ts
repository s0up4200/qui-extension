import type { ClickChoice } from './click-targets';
import { NONE, stillDownloading, type PageBadge, type ShownBadge } from './page-badge';
import type { BackgroundRequest, ContentScriptRequest, NameChecks, RequestResult } from './requests';
import { folderName, placeBadge, readLayout } from './page-layouts';
import type { Magnet, PageSize } from './torrent-links';

export type SendToBackground = <K extends ContentScriptRequest>(request: BackgroundRequest<K>) => Promise<RequestResult<K>>;

export interface NearWatcher {
  observe(row: Element): void;
  stop(): void;
}

export interface PageCheckDeps {
  document: Document;
  send: SendToBackground;
  fetchFileList(torrentId: string): Promise<Response>;
  nameSelector: string;
  nameChecks: NameChecks;
  clickChoices: ClickChoice[];
  wait(ms: number): Promise<void>;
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
  setClickChoices(choices: ClickChoice[]): void;
  stop(): void;
}

interface TorrentRow {
  element: Element;
  links: Element[];
  urls: Set<string>;
  known?: true;
  magnet?: Magnet;
  fileUrl?: string;
  fileListId?: string;
  source?: string;
  anchor: Element;
  label?: Element;
  releaseKey?: string;
  answer?: Promise<PageBadge>;
  ticket: number;
  addedRechecks: number;
}

interface ReleaseQuery {
  name: string;
  size?: PageSize;
}

const NAME_CHECKS_AT_ONCE = 6;
const FILE_LISTS_PER_PAGE = 20;
const FILE_LIST_GAP_MS = 500;
const ADDED_RECHECKS = 20;
const RECHECK_MS = 15_000;
const ADDED_SETTLE_MS = 4_000;
const BADGE_ATTRIBUTE = 'data-qui-badge';
const BADGE_TAG = 'qui-badge';
const HOST_STYLE = 'all: initial !important; display: inline !important; margin: 0 0 0 4px !important;';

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
button {
  all: unset; display: inline-block; padding: 0 4px; border-radius: 3px; white-space: nowrap; vertical-align: 1px;
  font: 700 9px/13px system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: 0.02em; color: #fff; cursor: pointer;
}
button[disabled] { cursor: default; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.have { background: oklch(0.55 0.17 260); }
.ready { background: oklch(0.55 0.15 150); }
.pending { background: oklch(0.5 0.01 260); }
.partial { color: oklch(0.6 0.15 150); box-shadow: inset 0 0 0 1px currentColor; }
`;

const PANEL_HOST_STYLE = 'all: initial !important; position: absolute !important; z-index: 2147483647 !important;';

const PANEL_STYLE = `
div {
  min-width: 120px; padding: 4px; border-radius: 6px; background: #1d1d22; color: #ececf1;
  font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; box-shadow: 0 4px 16px rgb(0 0 0 / 0.35);
}
p { margin: 2px 6px 4px; color: #a0a0ab; font-size: 11px; }
p.group { margin-top: 6px; color: #ececf1; font-weight: 600; }
hr { margin: 4px 2px; border: 0; border-top: 1px solid #3a3a42; }
button {
  all: unset; display: flex; gap: 8px; box-sizing: border-box; width: 100%; padding: 4px 6px; border-radius: 4px; cursor: pointer;
}
button:hover, button:focus-visible { background: oklch(0.55 0.17 260); color: #fff; }
kbd { font: inherit; color: #8b8b96; min-width: 1ch; }
button:hover kbd, button:focus-visible kbd { color: inherit; }
`;

const NOT_ANSWERED = Symbol('not answered');

interface Panel {
  root: ShadowRoot;
  intact(): boolean;
  close(): void;
}

interface BadgeView {
  /** The few characters on the badge. */
  text: string;
  label: string;
  title: string;
  tone: 'have' | 'ready' | 'pending' | 'partial';
}

function badgeView(badge: ShownBadge): BadgeView {
  switch (badge.kind) {
    case 'have-torrent':
      return {
        text: badge.ready ? 'qui ✓' : 'qui …',
        label: 'You have this torrent',
        title: `${badge.instanceName}: ${badge.torrentName}${badge.ready ? '' : ' (still downloading)'}`,
        tone: badge.ready ? 'have' : 'pending',
      };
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
        title: `${badge.instanceName} holds ${badge.held} episodes of this season pack${badge.belowThreshold ? ', fewer than qui needs to assemble it on its own. Click to pick episodes and assemble it anyway' : ''}`,
        tone: badge.belowThreshold ? 'partial' : 'ready',
      };
    default: {
      const unhandled: never = badge;
      return unhandled;
    }
  }
}

const badgeRoots = new WeakMap<Element, ShadowRoot>();

export function badgeRoot(host: Element): ShadowRoot | undefined {
  return badgeRoots.get(host);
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
  const sourceBadges = new Map<string, Promise<PageBadge>>();
  const releaseBadges = new Map<string, Promise<PageBadge>>();
  const fileListNames = new Map<string, Promise<string | null>>();
  const pending = new Set<TorrentRow>();
  const nameCheckSlot = limiter(NAME_CHECKS_AT_ONCE);
  const fileListSlot = limiter(1);
  let fileListsLeft = FILE_LISTS_PER_PAGE;
  let stopRechecks: (() => void) | null = null;
  let nameChecks = deps.nameChecks;
  let firstError: unknown = null;
  let stopped = false;
  let clickChoices = deps.clickChoices;
  const clicking = new WeakSet<TorrentRow>();
  let panel: Panel | null = null;
  const timers = new Set<() => void>();

  function every(ms: number, tick: () => void): () => void {
    const cancel = deps.every(ms, tick);
    const stopTimer = () => {
      if (timers.delete(stopTimer)) cancel();
    };
    timers.add(stopTimer);
    return stopTimer;
  }

  async function fetchFolderName(torrentId: string): Promise<string | null> {
    const blocked = () => stopped || nameChecks !== 'allowed' || fileListsLeft === 0;
    if (blocked()) return null;
    if (fileListsLeft < FILE_LISTS_PER_PAGE) await deps.wait(FILE_LIST_GAP_MS);
    if (blocked()) return null;
    fileListsLeft--;
    try {
      const response = await deps.fetchFileList(torrentId);
      const template = document.createElement('template');
      if (response.ok) template.innerHTML = await response.text();
      const name = folderName(template.content);
      if (name === undefined) fileListsLeft = 0;
      return name ?? null;
    } catch {
      fileListsLeft = 0;
      return null;
    }
  }

  function fileListName(torrentId: string): Promise<string | null> {
    let name = fileListNames.get(torrentId);
    if (!name) {
      const onPage = layout.folderOnPage(torrentId);
      name = onPage !== undefined ? Promise.resolve(onPage) : fileListSlot(() => fetchFolderName(torrentId));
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
      row.known ??= torrent.known;
      if (!torrent.details) row.urls.add(link.href);
      row.magnet ??= torrent.magnet;
      row.fileUrl ??= torrent.fileUrl;
      row.source ??= torrent.source;
      row.label ??= torrent.label;
      if (torrent.fileListId) {
        row.fileListId ??= torrent.fileListId;
        row.anchor = torrent.anchor;
        row.label = torrent.label;
      }
    }
    if (sweep) {
      for (const [element, row] of rows) {
        if (!element.isConnected) dropRow(row);
      }
    }
    return found;
  }

  function dropRow(row: TorrentRow): void {
    rows.delete(row.element);
    pending.delete(row);
    checked.delete(row.element);
    for (const link of row.links) seenLinks.delete(link);
  }

  function rowOf(node: Node): TorrentRow | undefined {
    for (let element = node instanceof view.Element ? node : node.parentElement; element; element = element.parentElement) {
      const row = rows.get(element);
      if (row) return row;
    }
    return undefined;
  }

  function isCurrent(row: TorrentRow, ticket: number): boolean {
    return !stopped && ticket === row.ticket && rows.get(row.element) === row;
  }

  function draw(row: TorrentRow, ticket: number, badge: PageBadge): boolean {
    if (!isCurrent(row, ticket)) return false;
    row.element.querySelector(`[${BADGE_ATTRIBUTE}]`)?.remove();
    const showsAdd = row.magnet?.hash || row.source ? badge.kind === 'have-torrent' : badge.kind !== 'none';
    if (showsAdd) row.addedRechecks = 0;
    if (stillDownloading(badge) || row.addedRechecks > 0) {
      pending.add(row);
      stopRechecks ??= every(RECHECK_MS, recheckPending);
    } else {
      pending.delete(row);
    }
    if (badge.kind === 'none') return false;
    const { text, label, title, tone } = badgeView(badge);
    const host = document.createElement(BADGE_TAG);
    host.setAttribute(BADGE_ATTRIBUTE, '');
    host.style.cssText = HOST_STYLE;
    const shadow = host.attachShadow({ mode: 'closed' });
    badgeRoots.set(host, shadow);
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
        if (!event.isTrusted) return;
        event.preventDefault();
        event.stopPropagation();
        button.disabled = true;
        click().catch(() => {}).finally(() => {
          button.disabled = false;
        });
      });
    } else {
      button.disabled = true;
    }
    shadow.append(style, button);
    placeBadge(host, row.element, nameElement(row) ?? row.label, row.anchor);
    return true;
  }

  function clickAction(row: TorrentRow, badge: ShownBadge): (() => Promise<unknown>) | null {
    const openInQui = (hash: string, name: string) => () => deps.send({ type: 'open-torrent-in-qui', instanceId: badge.instanceId, hash, name });
    const openPicker = row.fileUrl
      ? () => deps.send({ type: 'open-cross-seed-from-page', linkUrl: row.fileUrl!, instanceId: badge.instanceId })
      : null;
    switch (badge.kind) {
      case 'have-torrent':
        return openInQui(badge.hash, badge.torrentName);
      case 'has-release':
        return (badge.ready && openPicker) || openInQui(badge.hash, badge.torrentName);
      case 'episodes':
        return openPicker;
      default: {
        const unhandled: never = badge;
        return unhandled;
      }
    }
  }

  function nameElement(row: TorrentRow): Element | undefined {
    const named = layout.rowName(row, nameSelector);
    return named && 'name' in named ? named.element : undefined;
  }

  async function releaseQuery(row: TorrentRow): Promise<ReleaseQuery | null> {
    const named = layout.rowName(row, nameSelector);
    if (!named) return null;
    const size = row.magnet?.size ?? layout.rowSize(row.element, 'name' in named ? named.element : undefined);
    const name = 'name' in named ? named.name : await fileListName(named.fileListId);
    return name ? { name, size } : null;
  }

  function nameBadge(row: TorrentRow, query: ReleaseQuery, recheck: boolean): Promise<PageBadge> {
    const key = `${query.name}\n${query.size?.bytes ?? ''}\n${query.size?.margin ?? ''}`;
    row.releaseKey = key;
    let badge = releaseBadges.get(key);
    if (!badge) {
      const asked: Promise<PageBadge> = nameCheckSlot(async () => {
        if (stopped || nameChecks !== 'allowed') return { badge: NONE, refused: false };
        if (![...rows.values()].some((current) => current.releaseKey === key)) {
          if (releaseBadges.get(key) === asked) releaseBadges.delete(key);
          return { badge: NONE, refused: false };
        }
        return deps.send({ type: 'check-release', ...query, ...(recheck && { fresh: true }) });
      }).then((answer) => {
        if (answer.refused) nameChecks = 'refused';
        return answer.badge;
      });
      badge = asked;
      releaseBadges.set(key, badge);
      badge.catch(() => releaseBadges.delete(key));
    }
    return badge;
  }

  async function nameAnswer(row: TorrentRow, recheck: boolean): Promise<PageBadge> {
    const current = () => nameChecks === 'allowed' && rows.get(row.element) === row;
    if (!current()) return NONE;
    const query = await releaseQuery(row);
    if (!query || !current()) return NONE;
    return nameBadge(row, query, recheck);
  }

  function exactBadges(
    keys: (string | undefined)[],
    known: Map<string, Promise<PageBadge>>,
    ask: (missing: string[]) => Promise<Record<string, PageBadge>>,
  ): Map<string, Promise<PageBadge>> {
    const badges = new Map<string, Promise<PageBadge>>();
    for (const key of keys) {
      const badge = key && known.get(key);
      if (key && badge) badges.set(key, badge);
    }
    const missing = [...new Set(keys)].filter((key): key is string => !!key && !badges.has(key));
    if (missing.length) {
      const answer = ask(missing);
      for (const key of missing) {
        const badge = answer.then((found) => found[key] ?? NONE);
        badges.set(key, badge);
        known.set(key, badge);
        badge.catch(() => known.delete(key));
      }
    }
    return badges;
  }

  async function checkRows(candidates: Element[], recheck = false): Promise<{ checked: number; badges: number }> {
    const due: TorrentRow[] = [];
    for (const element of candidates) {
      const row = rows.get(element);
      if (!row || checked.has(element)) continue;
      checked.add(element);
      due.push(row);
    }
    const fresh = recheck ? { fresh: true } : {};
    const byHash = exactBadges(due.map((row) => row.magnet?.hash), hashBadges,
      (hashes) => deps.send({ type: 'check-hashes', hashes, ...fresh }));
    const bySource = exactBadges(due.map((row) => row.magnet?.hash ? undefined : row.source), sourceBadges,
      (sources) => deps.send({ type: 'check-sources', sources, ...fresh }));
    const answerFor = async (row: TorrentRow): Promise<PageBadge> => {
      const hash = row.magnet?.hash;
      const exact = hash ? byHash.get(hash) : row.source ? bySource.get(row.source) : undefined;
      const found = exact ? await exact : NONE;
      return found.kind !== 'none' ? found : nameAnswer(row, recheck);
    };
    const drawn = await Promise.all(due.map(async (row) => {
      const ticket = ++row.ticket;
      const answer = answerFor(row);
      row.answer = answer;
      try {
        return draw(row, ticket, await answer);
      } catch (err) {
        if (!isCurrent(row, ticket)) return false;
        checked.delete(row.element);
        firstError ??= err;
        return false;
      }
    }));
    return { checked: due.length, badges: drawn.filter(Boolean).length };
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
    if (row.source) sourceBadges.delete(row.source);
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
        return { rows: rows.size, checked: count, badges, refused: nameChecks === 'refused' };
      }));
    }
    await result;
  });

  const isOurs = (node: Node) => node instanceof view.Element && node.hasAttribute(BADGE_ATTRIBUTE);
  let rescan: { sweep: boolean } | null = null;
  const mutations = new view.MutationObserver((records) => {
    let added = false;
    let removed = false;
    for (const record of records) {
      if (record.type === 'childList') {
        added ||= [...record.addedNodes].some((n) => !isOurs(n));
        removed ||= [...record.removedNodes].some((n) => !isOurs(n));
        continue;
      }
      const row = rowOf(record.target);
      if (row) {
        dropRow(row);
        row.element.querySelector(`[${BADGE_ATTRIBUTE}]`)?.remove();
        added = true;
      } else if (record.target instanceof view.Element) {
        seenLinks.delete(record.target);
        added = true;
      }
    }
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
  mutations.observe(document, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'data-releasename'],
  });
  let endPick: (() => void) | null = null;

  function pick(): Promise<PickResult> {
    if (rows.size === 0) return Promise.resolve({ ok: false, reason: 'no-rows' });
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.setAttribute(BADGE_ATTRIBUTE, '');
      overlay.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; pointer-events: none; '
        + 'outline: 2px solid oklch(0.623 0.188 260); background: oklch(0.623 0.188 260 / 0.15); display: none;';
      document.body.append(overlay);
      const finish = (result: PickResult) => {
        endPick = null;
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
        if (!event.isTrusted) return;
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
      endPick = () => finish({ ok: false, reason: 'cancelled' });
    });
  }

  function openPanel(link: Element, onClose: () => void): Panel {
    panel?.close();
    const host = document.createElement('qui-panel');
    host.setAttribute(BADGE_ATTRIBUTE, '');
    const box = link.getBoundingClientRect();
    host.style.cssText = `${PANEL_HOST_STYLE} left: ${box.left + view.scrollX}px !important; top: ${box.bottom + view.scrollY + 4}px !important;`;
    const hostStyle = host.getAttribute('style');
    const parent = document.body ?? document.documentElement;
    const root = host.attachShadow({ mode: 'closed' });
    badgeRoots.set(host, root);
    const style = document.createElement('style');
    style.textContent = PANEL_STYLE;
    root.append(style);
    const shown: Panel = {
      root,
      intact: () => host.parentNode === parent && host.getAttribute('style') === hostStyle
        && host.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      close() {
        if (panel !== shown) return;
        panel = null;
        host.remove();
        onClose();
      },
    };
    panel = shown;
    parent.append(host);
    return shown;
  }

  function showWaiting(link: Element): Panel {
    const shown = openPanel(link, () => {});
    const box = document.createElement('div');
    const text = document.createElement('p');
    text.textContent = 'Checking with qui…';
    box.append(text);
    shown.root.append(box);
    return shown;
  }

  function typing(event: KeyboardEvent): boolean {
    const target = event.composedPath()[0];
    return target instanceof view.HTMLElement
      && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
  }

  function choose(link: Element, offered: ClickChoice[]): Promise<ClickChoice | null> {
    return new Promise((resolve) => {
      let picked: ClickChoice | null = null;
      const onKey = (event: KeyboardEvent) => {
        if (!event.isTrusted || typing(event)) return;
        if (!shown.intact()) return pick(null);
        const index = Number(event.key) - 1;
        if (event.key !== 'Escape' && !(Number.isInteger(index) && index >= 0 && index < offered.length)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        pick(event.key === 'Escape' ? null : offered[index]!);
      };
      const onOutside = (event: MouseEvent) => {
        if (!event.composedPath().includes(shown.root.host)) pick(null);
      };
      const shown = openPanel(link, () => {
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('click', onOutside, true);
        resolve(picked);
      });
      const pick = (choice: ClickChoice | null) => {
        picked = choice;
        shown.close();
      };
      const box = document.createElement('div');
      box.setAttribute('role', 'menu');
      const title = document.createElement('p');
      title.textContent = 'qui';
      box.append(title);
      const grouped = new Set(offered.map((choice) => choice.instance)).size > 1;
      offered.forEach((choice, index) => {
        const before = offered[index - 1];
        if (grouped && choice.instance !== before?.instance) {
          const heading = document.createElement('p');
          heading.className = 'group';
          heading.textContent = choice.instance;
          box.append(heading);
        } else if (before && (before.kind === 'add') !== (choice.kind === 'add')) {
          box.append(document.createElement('hr'));
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('role', 'menuitem');
        const key = document.createElement('kbd');
        key.textContent = index < 9 ? String(index + 1) : '';
        const name = document.createElement('span');
        name.textContent = choice.label;
        button.append(key, name);
        button.addEventListener('click', (event) => {
          if (!event.isTrusted) return;
          event.preventDefault();
          event.stopPropagation();
          pick(shown.intact() ? choice : null);
        });
        box.append(button);
      });
      shown.root.append(box);
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('click', onOutside, true);
    });
  }

  async function rowAnswer(row: TorrentRow, link: Element): Promise<PageBadge> {
    if (!checked.has(row.element) || !row.answer) void checkRows([row.element]);
    const answer = row.answer ?? Promise.resolve(NONE);
    try {
      const first = await Promise.race([answer, Promise.resolve(NOT_ANSWERED)]);
      if (first !== NOT_ANSWERED) return first;
      const waiting = showWaiting(link);
      try {
        return await answer;
      } finally {
        waiting.close();
      }
    } catch {
      return NONE;
    }
  }

  async function sendClick(row: TorrentRow, link: HTMLAnchorElement): Promise<void> {
    const linkUrl = link.href;
    const badge = await rowAnswer(row, link);
    if (stopped) return;
    const action = badge.kind === 'none' ? null : clickAction(row, badge);
    if (action) {
      await action();
      return;
    }
    const offered = clickChoices.filter((choice) => choice.kind !== 'cross-seed' || !linkUrl.startsWith('magnet:'));
    const adds = offered.filter((choice) => choice.kind === 'add');
    if (adds.length === 0) return;
    const choice = adds.length === 1 ? adds[0]! : await choose(link, offered);
    if (!choice || stopped) return;
    await deps.send({ type: 'click-choice', linkUrl, choice });
  }

  function plainInSight(element: Element): boolean {
    const box = element.getBoundingClientRect();
    return element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && box.width * box.height <= (view.innerWidth * view.innerHeight) / 4;
  }

  function clickedDownload(event: MouseEvent): { row: TorrentRow; link: HTMLAnchorElement } | null {
    if (!event.isTrusted || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return null;
    if (stopped || endPick || !clickChoices.some((choice) => choice.kind === 'add')) return null;
    const path = event.composedPath();
    if (path.some((node) => isOurs(node as Node))) return null;
    const link = path.find((node): node is HTMLAnchorElement => node instanceof view.HTMLAnchorElement && node.hasAttribute('href'));
    const row = link && rowOf(link);
    if (!link || !row?.known || !row.links.includes(link) || !row.urls.has(link.href)) return null;
    const clicked = path[0];
    if (!plainInSight(link) || (clicked instanceof view.Element && !plainInSight(clicked))) return null;
    return { row, link };
  }

  function onClick(event: MouseEvent): void {
    const clicked = clickedDownload(event);
    if (!clicked) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (clicking.has(clicked.row)) return;
    clicking.add(clicked.row);
    sendClick(clicked.row, clicked.link).catch(() => {}).finally(() => clicking.delete(clicked.row));
  }

  document.addEventListener('click', onClick, true);

  return {
    ready,
    recheckLink(url) {
      if (stopped) return;
      const matching = [...rows.values()].filter((row) => row.urls.has(url));
      for (const row of matching) {
        row.addedRechecks = ADDED_RECHECKS;
        forget(row);
      }
      void checkRows(matching.map((r) => r.element), true);
      const stopSettle = every(ADDED_SETTLE_MS, () => {
        stopSettle();
        const waiting = matching.filter((row) => row.addedRechecks > 0);
        for (const row of waiting) forget(row);
        void checkRows(waiting.map((r) => r.element), true);
      });
    },
    pick,
    setClickChoices(choices) {
      clickChoices = choices;
      panel?.close();
    },
    stop() {
      stopped = true;
      endPick?.();
      panel?.close();
      document.removeEventListener('click', onClick, true);
      near.stop();
      mutations.disconnect();
      for (const stopTimer of timers) stopTimer();
      for (const host of document.querySelectorAll(`[${BADGE_ATTRIBUTE}]`)) host.remove();
    },
  };
}
