import { parseMagnet, RELEASE_NAME_MIN_SCORE, releaseNameScore, type Magnet } from './torrent-links';

export interface FoundLink {
  row: Element;
  anchor: Element;
  magnet?: Magnet;
  fileUrl?: string;
  fileListId?: string;
}

export interface RowName {
  name: string;
  element: Element;
}

export interface PageLayout {
  torrentLink(link: HTMLAnchorElement): FoundLink | null;
  rowName(row: Element, ownLinks: ReadonlySet<string>, selector: string): RowName | null;
  folderOnPage(torrentId: string): string | null | undefined;
}

interface Shape {
  download(url: URL, page: URL): boolean;
  details(url: URL): boolean;
  fileListId?(download: URL): string | undefined;
  anchor?(link: Element): Element;
  buildName?(details: URL, shown: string, heading: string): string | null;
}

const DETAILS_LINK_BONUS = 2;
const FORMAT_LINE_PARTS = 3;
const FORMAT_LINE_TAG = /^(repack|proper|rerip)\d*$/;
const NAME_CANDIDATES = 'a, [class*="name"], [class*="title"]';

export function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function isAlbumPage(url: URL): boolean {
  return url.pathname.endsWith('/torrents.php') && url.searchParams.has('id') && !url.searchParams.has('action');
}

const TORRENT_FILE: Shape = {
  download: (url) => url.pathname.endsWith('.torrent'),
  details: (url) => /\/details\.php$/.test(url.pathname),
};

const NUMBERED: Shape = {
  download: (url) => /\/torrents\/download\/\d+\/?$/.test(url.pathname),
  details: (url) => /\/torrents\/\d+\/?$/.test(url.pathname),
};

const ALBUM: Shape = {
  download: (url, page) => isAlbumPage(page)
    && url.pathname.endsWith('/torrents.php')
    && url.searchParams.get('action') === 'download'
    && !!url.searchParams.get('id'),
  details: isAlbumPage,
  fileListId: (download) => download.searchParams.get('id') ?? undefined,
  anchor: (link) => link.closest('span') ?? link,
};

const FORMAT_LINE: Shape = {
  download: (url) => /^\/download\/[a-z0-9-]+\.\d+\/?$/.test(url.pathname),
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

function folderPath(fileList: ParentNode): Element | null {
  return fileList.querySelector('.filelist_path');
}

export function folderName(fileList: ParentNode): string | null {
  const path = folderPath(fileList);
  return path ? textOf(path).replace(/^\/+|\/+$/g, '') || null : null;
}

export function fileListAddress(pageUrl: string, torrentId: string): string {
  const url = new URL('torrents.php', pageUrl);
  url.search = new URLSearchParams({ action: 'filelist', id: torrentId }).toString();
  return url.href;
}

export function readLayout(document: Document): PageLayout {
  const page = new URL(document.URL);
  const h1 = document.querySelector('h1');
  const heading = h1 ? textOf(h1) : '';

  function guess(row: Element, ownLinks: ReadonlySet<string>): RowName | null {
    let best: (RowName & { score: number }) | null = null;
    for (const element of row.querySelectorAll(NAME_CANDIDATES)) {
      if (ownLinks.has((element as HTMLAnchorElement).href)) continue;
      const url = hrefOf(element, page);
      const bonus = url && SHAPES.some((shape) => shape.details(url)) ? DETAILS_LINK_BONUS : 0;
      for (const name of [textOf(element), element.getAttribute('title')?.trim() ?? '']) {
        const score = releaseNameScore(name) + bonus;
        if (score >= RELEASE_NAME_MIN_SCORE && (!best || score > best.score)) best = { name, element, score };
      }
    }
    return best && { name: best.name, element: best.element };
  }

  function picked(row: Element, selector: string): RowName | null {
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
      const url = hrefOf(link, page);
      if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
      const shape = SHAPES.find((s) => s.download(url, page));
      if (!shape) return null;
      return {
        row: link.closest('tr, li') ?? link,
        anchor: shape.anchor?.(link) ?? link,
        fileUrl: link.href,
        fileListId: shape.fileListId?.(url),
      };
    },

    rowName(row, ownLinks, selector) {
      const found = selector ? picked(row, selector) : guess(row, ownLinks);
      const url = found && hrefOf(found.element, page);
      if (!found || !url) return found;
      for (const shape of SHAPES) {
        const built = shape.details(url) ? shape.buildName?.(url, found.name, heading) : null;
        if (built) return { name: built, element: found.element };
      }
      return found;
    },

    folderOnPage(torrentId) {
      const fileList = document.getElementById(`files_${torrentId}`);
      return fileList && folderPath(fileList) ? folderName(fileList) : undefined;
    },
  };
}
