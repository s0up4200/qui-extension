export interface PageSize {
  bytes: number;
  margin: number;
}

export interface Magnet {
  hash?: string;
  name?: string;
  size?: PageSize;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32ToHex(text: string): string {
  let bits = '';
  for (const char of text.toUpperCase()) {
    bits += BASE32.indexOf(char).toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

function hashOf(xt: string): string | undefined {
  const v1 = /^urn:btih:([0-9a-f]{40}|[a-z2-7]{32})$/i.exec(xt);
  if (v1) return v1[1]!.length === 40 ? v1[1]!.toLowerCase() : base32ToHex(v1[1]!);
  const v2 = /^urn:btmh:1220([0-9a-f]{64})$/i.exec(xt);
  return v2?.[1]!.toLowerCase();
}

export function parseMagnet(href: string): Magnet | null {
  if (!href.startsWith('magnet:?')) return null;
  const params = new URLSearchParams(href.slice('magnet:?'.length));
  const magnet: Magnet = {};
  for (const xt of params.getAll('xt')) {
    magnet.hash ??= hashOf(xt);
  }
  const name = params.get('dn')?.trim();
  if (name) magnet.name = name;
  const size = Number(params.get('xl'));
  if (Number.isSafeInteger(size) && size > 0) magnet.size = { bytes: size, margin: 0 };
  return magnet;
}

const UNITS: Record<string, number> = { b: 0, kb: 1, kib: 1, mb: 2, mib: 2, gb: 3, gib: 3, tb: 4, tib: 4 };

function wholeAndFraction(number: string): [whole: string, fraction: string] {
  const mark = Math.max(number.lastIndexOf('.'), number.lastIndexOf(','));
  if (mark < 0 || number.indexOf(number[mark]!) !== mark) return [number.replace(/[.,]/g, ''), ''];
  return [number.slice(0, mark).replace(/[.,]/g, ''), number.slice(mark + 1)];
}

export function parseSize(text: string): PageSize | undefined {
  const found = /(\d(?:[\d.,]*\d)?)\s*(TiB|GiB|MiB|KiB|TB|GB|MB|KB|B)\b/i.exec(text);
  if (!found) return undefined;
  const [whole, fraction] = wholeAndFraction(found[1]!);
  const unit = 1024 ** UNITS[found[2]!.toLowerCase()]!;
  return {
    bytes: Math.round(Number(`${whole}.${fraction || '0'}`) * unit),
    margin: Math.floor(unit * 0.5 * 10 ** -fraction.length),
  };
}

const RELEASE_MARKS: [RegExp, number][] = [
  [/\b(19|20)\d{2}\b/, 2],
  [/\b(480|576|720|1080|2160)[pi]\b|\b(4k|uhd)\b/i, 3],
  [/\b(web-?dl|webrip|web|blu-?ray|bdrip|brrip|hdtv|dvdrip|remux|hdrip)\b/i, 3],
  [/\b([xh]\.?26[45]|hevc|avc|xvid|av1)\b/i, 2],
  [/\bs\d{1,2}(e\d{1,3})?\b/i, 3],
  [/\b(ddp?(\d\.\d)?|aac|flac|mp3|dts(-hd)?|truehd|atmos|opus|ac3)\b/i, 2],
  [/-[a-z0-9]{2,}$/i, 2],
  [/\w\.\w+\.\w/, 1],
];

export const RELEASE_NAME_MIN_SCORE = 2;

export function releaseNameScore(text: string): number {
  const name = text.trim();
  if (name.length < 5 || name.length > 300) return 0;
  return RELEASE_MARKS.reduce((score, [mark, points]) => score + (mark.test(name) ? points : 0), 0);
}

const COMMENT_URL = /https?:\/\/[^\s<>"'\]]+/gi;
const SOURCES_PER_COMMENT = 20;

function siteHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}

/** A torrent's place on a tracker, as "host:number": the site, and the tracker's own number for the torrent. */
export function torrentSource(url: URL, torrentId: string): string {
  return `${siteHost(url.hostname)}:${Number(torrentId)}`;
}

export function splitSource(source: string): { host: string; id: string } {
  const at = source.lastIndexOf(':');
  return { host: source.slice(0, at), id: source.slice(at + 1) };
}

const TORRENT_ID_PARAM = /^torrent_?id$/i;

export function commentSources(comment: string): string[] {
  const sources = new Set<string>();
  for (const [text] of comment.matchAll(COMMENT_URL)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      continue;
    }
    const named = [...url.searchParams].filter(([key]) => TORRENT_ID_PARAM.test(key)).map(([, value]) => value);
    const parts = named.length ? named : [...url.pathname.split(/[/.\-_]/), ...url.searchParams.values()];
    for (const part of parts) {
      if (/^\d{1,15}$/.test(part)) sources.add(torrentSource(url, part));
    }
  }
  return [...sources].slice(0, SOURCES_PER_COMMENT);
}
