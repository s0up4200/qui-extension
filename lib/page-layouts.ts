import { parseMagnet, parseSize, RELEASE_NAME_MIN_SCORE, releaseNameScore, torrentSource, type Magnet, type PageSize } from './torrent-links';

export interface FoundLink {
  row: Element;
  anchor: Element;
  label?: Element;
  magnet?: Magnet;
  fileUrl?: string;
  fileListId?: string;
  /** The site and the tracker's number of the torrent, from its download link (see `torrentSource`). */
  source?: string;
  // The link opens the torrent's details page; it marks a row with no download link.
  details?: true;
  known?: true;
}

export type RowName = { name: string; element?: Element } | { fileListId: string };

export interface KnownRow {
  element: Element;
  urls: ReadonlySet<string>;
  magnet?: Magnet;
  fileListId?: string;
}

export interface PageLayout {
  torrentLink(link: HTMLAnchorElement): FoundLink | null;
  rowName(row: KnownRow, selector: string): RowName | null;
  rowSize(row: Element, skip: Element | undefined): PageSize | undefined;
  folderOnPage(torrentId: string): string | null | undefined;
}

interface Shape {
  download(url: URL): boolean;
  details(url: URL): boolean;
  fileListId?(download: URL, page: URL): string | undefined;
  torrentId?(download: URL): string | undefined;
  linkedId?(link: URL): string | undefined;
  anchor?(link: Element): Element;
  label?(link: Element): Element | undefined;
  buildName?(details: URL, shown: string, heading: string): string | null;
  // A row that links only to the details page still names one torrent.
  detailsMakeRows?: boolean;
  unnamedRows?: boolean;
}

const DETAILS_LINK_BONUS = 2;
const FORMAT_LINE_PARTS = 3;
const FORMAT_LINE_TAG = /^(repack|proper|rerip)\d*$/;
const NAME_CANDIDATES = 'a, [class*="name"], [class*="title"]';
const STATED_NAME = 'data-releasename';
const EXACT_SIZE = /^([\d,.\s]+) bytes$/;
const SIZE_LABEL = /^size:?$/i;
const TORRENT_NUMBER = /^\d{1,15}$/;
const FILE_TABLE = '.filelist_table';
const FOLDER_PATH = '.filelist_path';

export function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function isAlbumPage(url: URL): boolean {
  return url.pathname.endsWith('/torrents.php') && url.searchParams.has('id') && !url.searchParams.has('action');
}

function labelAfterGroup(link: Element): Element | undefined {
  const group = link.closest('span') ?? link;
  const cell = group.closest('td, li');
  const links = cell ? [...cell.querySelectorAll('a')].filter((a) => !group.contains(a)) : [];
  return links.find((a) => {
    const url = hrefOf(a, new URL(a.ownerDocument.URL));
    return url !== null && isAlbumPage(url);
  }) ?? links.at(-1);
}

const TORRENT_FILE: Shape = {
  download: (url) => url.pathname.endsWith('.torrent'),
  details: (url) => /\/details\.php$/.test(url.pathname),
};

const NUMBERED: Shape = {
  download: (url) => /\/torrents\/download\/\d+\/?$/.test(url.pathname),
  torrentId: (url) => /\/(\d+)\/?$/.exec(url.pathname)?.[1],
  linkedId: (url) => /\/torrents\/(?:download\/)?(\d+)\/?$/.exec(url.pathname)?.[1],
  details: (url) => /\/torrents\/\d+\/?$/.test(url.pathname),
  detailsMakeRows: true,
};

const ALBUM_LINKS_BY_ID = ['download', 'reqlink'];

const ALBUM: Shape = {
  download: (url) => url.pathname.endsWith('/torrents.php')
    && url.searchParams.get('action') === 'download'
    && TORRENT_NUMBER.test(url.searchParams.get('id') ?? '')
    && !url.searchParams.has('usetoken'),
  details: isAlbumPage,
  fileListId: (download, page) => isAlbumPage(page) ? download.searchParams.get('id') ?? undefined : undefined,
  torrentId: (download) => download.searchParams.get('id') ?? undefined,
  linkedId(url) {
    if (!url.pathname.endsWith('/torrents.php')) return undefined;
    const byId = ALBUM_LINKS_BY_ID.includes(url.searchParams.get('action') ?? '');
    return url.searchParams.get(byId ? 'id' : 'torrentid') ?? undefined;
  },
  anchor: (link) => link.closest('span') ?? link,
  label: labelAfterGroup,
  unnamedRows: true,
};

const FORMAT_LINE: Shape = {
  download: (url) => /^\/download\/[a-z0-9-]+\.\d+\/?$/.test(url.pathname),
  torrentId: (url) => /\.(\d+)\/?$/.exec(url.pathname)?.[1],
  linkedId: (url) => /^\/(?:torrents|download)\/[a-z0-9-]+\.(\d+)\/?$/.exec(url.pathname)?.[1],
  details: (url) => /^\/torrents\/[a-z0-9-]+\.\d+\/?$/.test(url.pathname),
  buildName(details, shown, heading) {
    const parts = shown.split(' / ').map((part) => part.trim());
    if (!heading || parts.length < FORMAT_LINE_PARTS || parts.some((part) => !part)) return null;
    const group = parts.pop()!;
    const slug = details.pathname.split('/')[2]!.replace(/\.\d+$/, '').split('-');
    const tags = slug.filter((word) => FORMAT_LINE_TAG.test(word)).map((word) => word.toUpperCase());
    return [heading, ...tags, ...parts].join(' ') + `-${group}`;
  },
};

const SHAPES = [TORRENT_FILE, NUMBERED, ALBUM, FORMAT_LINE];

function hrefOf(element: Element, page: URL): URL | null {
  const href = element.getAttribute('href');
  if (!href || element.localName !== 'a') return null;
  try {
    return new URL(href, page);
  } catch {
    return null;
  }
}

function sourceOf(url: URL, id: string | undefined): string | undefined {
  return id && TORRENT_NUMBER.test(id) ? torrentSource(url, id) : undefined;
}

const COMMENT_URL = /https?:\/\/[^\s<>"'\]]+/gi;
const SOURCES_PER_COMMENT = 20;

export function commentSources(comment: string): string[] {
  const sources = new Set<string>();
  for (const [text] of comment.matchAll(COMMENT_URL)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      continue;
    }
    for (const shape of SHAPES) {
      const source = sourceOf(url, shape.linkedId?.(url));
      if (source) sources.add(source);
    }
  }
  return [...sources].slice(0, SOURCES_PER_COMMENT);
}

function statedName(row: Element): string {
  return row.getAttribute(STATED_NAME)?.trim() ?? '';
}

function exactSize(row: Element): PageSize | undefined {
  for (const element of row.querySelectorAll('[title]')) {
    const found = EXACT_SIZE.exec(element.getAttribute('title')!.trim());
    const bytes = found ? Number(found[1]!.replace(/[,.\s]/g, '')) : NaN;
    if (Number.isSafeInteger(bytes) && bytes > 0) return { bytes, margin: 0 };
  }
  return undefined;
}

function textOutside(row: Element, skip: Element | undefined): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node === skip) return;
    if (node.nodeType === 3) parts.push(node.textContent ?? '');
    for (const child of node.childNodes) walk(child);
  };
  walk(row);
  return parts.join(' ');
}

function labelledSize(document: Document): PageSize | undefined {
  for (const label of document.querySelectorAll('dt, th')) {
    if (!SIZE_LABEL.test(textOf(label))) continue;
    const value = label.nextElementSibling;
    const size = value && (value.localName === 'dd' || value.localName === 'td') ? parseSize(textOf(value)) : undefined;
    if (size) return size;
  }
  return undefined;
}

export function folderName(fileList: ParentNode): string | null | undefined {
  const path = fileList.querySelector(FOLDER_PATH);
  if (path) return textOf(path).replace(/^\/+|\/+$/g, '') || null;
  return fileList.querySelector(FILE_TABLE) ? null : undefined;
}

export function fileListAddress(pageUrl: string, torrentId: string): string {
  const url = new URL('torrents.php', pageUrl);
  url.search = new URLSearchParams({ action: 'filelist', id: torrentId }).toString();
  return url.href;
}

export function placeBadge(badge: Element, row: Element, label: Element | undefined, anchor: Element): void {
  if (label?.isConnected && row.contains(label) && label !== row) {
    const display = label.ownerDocument.defaultView?.getComputedStyle(label).display;
    if (display && display !== 'inline') label.append(badge);
    else label.after(badge);
  } else if (anchor.isConnected && row.contains(anchor) && anchor !== row) {
    anchor.after(badge);
  } else {
    row.append(badge);
  }
}

export function readLayout(document: Document): PageLayout {
  let facts: { address: string; page: URL; single?: { row: Element | null; name: string } } | undefined;
  const unnamed = new WeakSet<Element>();

  function current(): { page: URL; single?: { row: Element | null; name: string } } {
    if (facts?.address !== document.URL) facts = { address: document.URL, page: new URL(document.URL) };
    return facts;
  }

  function heading(): string {
    const h1 = document.querySelector('h1');
    return h1 ? textOf(h1) : '';
  }

  function shapeOf(link: HTMLAnchorElement): { shape: Shape; url: URL; download: boolean } | null {
    const page = current().page;
    const url = hrefOf(link, page);
    if (!url || url.hostname !== page.hostname || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
    const shape = SHAPES.find((s) => s.download(url));
    if (shape) return { shape, url, download: true };
    const lister = SHAPES.find((s) => s.detailsMakeRows && s.details(url));
    return lister ? { shape: lister, url, download: false } : null;
  }

  // A page with one download link is the page of that torrent: its heading names it.
  function singleTorrent(): { row: Element | null; name: string } {
    const known = current();
    if (!known.single || known.single.row?.isConnected === false) {
      const downloads = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')]
        .filter((link) => link.href.startsWith('magnet:') || shapeOf(link)?.download);
      const best = [...document.querySelectorAll('h1')].map(textOf)
        .map((name) => ({ name, score: releaseNameScore(name) }))
        .sort((a, b) => b.score - a.score)[0];
      known.single = downloads.length === 1 && best && best.score >= RELEASE_NAME_MIN_SCORE
        ? { row: downloads[0]!.closest('tr, li') ?? downloads[0]!, name: best.name }
        : { row: null, name: '' };
    }
    return known.single;
  }

  function guess(row: Element, ownLinks: ReadonlySet<string>): { name: string; element: Element } | null {
    let best: { name: string; element: Element; score: number } | null = null;
    for (const element of row.querySelectorAll(NAME_CANDIDATES)) {
      if (ownLinks.has((element as HTMLAnchorElement).href)) continue;
      const url = hrefOf(element, current().page);
      const bonus = url && SHAPES.some((shape) => shape.details(url)) ? DETAILS_LINK_BONUS : 0;
      for (const name of [textOf(element), element.getAttribute('title')?.trim() ?? '']) {
        const score = releaseNameScore(name) + bonus;
        if (score >= RELEASE_NAME_MIN_SCORE && (!best || score > best.score)) best = { name, element, score };
      }
    }
    return best && { name: best.name, element: best.element };
  }

  function withBuiltName(found: { name: string; element?: Element }): RowName {
    const url = found.element && hrefOf(found.element, current().page);
    if (!url) return found;
    for (const shape of SHAPES) {
      const built = shape.details(url) ? shape.buildName?.(url, found.name, heading()) : null;
      if (built) return { name: built, element: found.element };
    }
    return found;
  }

  function picked(row: Element, selector: string): { name: string; element: Element } | null {
    let element: Element | null;
    try {
      element = row.querySelector(selector);
    } catch {
      return null;
    }
    const name = element ? textOf(element) || element.getAttribute('title')?.trim() || '' : '';
    return element && name ? { name, element } : null;
  }

  return {
    torrentLink(link) {
      if (link.href.startsWith('magnet:')) {
        return { row: link.closest('tr, li') ?? link, anchor: link, magnet: parseMagnet(link.href) ?? undefined };
      }
      const found = shapeOf(link);
      if (!found) return null;
      const { shape, url, download } = found;
      if (!download) return { row: link.closest('tr, li') ?? link, anchor: link, details: true, known: true };
      const page = current().page;
      const row = link.closest('tr, li') ?? link;
      if (shape.unnamedRows) unnamed.add(row);
      return {
        row,
        anchor: shape.anchor?.(link) ?? link,
        label: shape.label?.(link),
        fileUrl: link.href,
        fileListId: statedName(row) ? undefined : shape.fileListId?.(url, page),
        source: sourceOf(url, shape.torrentId?.(url)),
        known: true,
      };
    },

    rowName({ element: row, urls, magnet, fileListId }, selector) {
      const chosen = selector ? picked(row, selector) : null;
      if (chosen) return withBuiltName(chosen);
      const guessed = () => unnamed.has(row) ? null : guess(row, urls);
      const given = statedName(row) || magnet?.name;
      if (given) return { name: given, element: guessed()?.element };
      if (fileListId) return { fileListId };
      const found = (selector ? null : guessed()) ?? (singleTorrent().row === row ? { name: singleTorrent().name } : null);
      return found && withBuiltName(found);
    },

    rowSize(row, skip) {
      return exactSize(row) ?? parseSize(textOutside(row, skip))
        ?? (singleTorrent().row === row ? labelledSize(document) : undefined);
    },

    folderOnPage(torrentId) {
      const fileList = document.getElementById(`files_${torrentId}`);
      return fileList ? folderName(fileList) : undefined;
    },
  };
}
