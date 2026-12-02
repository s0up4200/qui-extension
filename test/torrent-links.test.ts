import { describe, expect, test } from 'bun:test';
import { linkKind, parseMagnet, parseSize, RELEASE_NAME_MIN_SCORE, releaseNameScore } from '../lib/torrent-links';

const page = 'https://tracker.test/torrents?page=2';

describe('linkKind', () => {
  test('names each kind of torrent link', () => {
    expect(linkKind('magnet:?xt=urn:btih:aa', page)).toBe('magnet');
    expect(linkKind('https://tracker.test/dl/Some.Show.S01.torrent?passkey=x', page)).toBe('torrent-file');
    expect(linkKind('https://tracker.test/torrents/download/123', page)).toBe('torrent-file');
    expect(linkKind('https://tracker.test/download/some-film-2025-1080p-web-dl-grp.501', page)).toBe('torrent-file');
    expect(linkKind('/torrents.php?action=download&id=99&torrent_pass=x', page)).toBe('gazelle-download');
  });

  test('ignores other links', () => {
    expect(linkKind('https://tracker.test/torrents/123', page)).toBeNull();
    expect(linkKind('/torrents.php?id=99', page)).toBeNull();
    expect(linkKind('https://tracker.test/torrents/some-film-2025-1080p-web-dl-grp.501', page)).toBeNull();
    expect(linkKind('https://tracker.test/download/', page)).toBeNull();
    expect(linkKind('/torrents.php?action=filelist&id=99', page)).toBeNull();
    expect(linkKind('javascript:void(0)', page)).toBeNull();
  });
});

describe('parseMagnet', () => {
  test('reads a hex v1 hash, the name, and the exact size', () => {
    expect(parseMagnet('magnet:?xt=urn:btih:C12FE1C06BBA254A9DC9F519B335AA7C1367A88A&dn=Some.Film.2020&xl=1048576')).toEqual({
      hash: 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a',
      name: 'Some.Film.2020',
      size: 1048576,
    });
  });

  test('turns a base32 v1 hash into hex', () => {
    expect(parseMagnet('magnet:?xt=urn:btih:YEX6DQDLXISUVHOJ6UM3GNNKPQJWPKEK')?.hash)
      .toBe('c12fe1c06bba254a9dc9f519b335aa7c1367a88a');
  });

  test('reads a v2 hash from its multihash', () => {
    const v2 = 'caf1e1c30e81cb361b9ee167c4aa64228a7fa4fa9f6105232b28ad099f3a302e';
    expect(parseMagnet(`magnet:?xt=urn:btmh:1220${v2}`)?.hash).toBe(v2);
  });

  test('a magnet without a valid hash or size has none', () => {
    expect(parseMagnet('magnet:?xt=urn:btih:nothex&dn=x&xl=-4')).toEqual({ name: 'x' });
  });
});

describe('parseSize', () => {
  test('reads the first size and counts in powers of 1024', () => {
    expect(parseSize('12 seeders · 4.37 GiB · 2 days ago')).toBe(Math.round(4.37 * 1024 ** 3));
    expect(parseSize('412,73 MB')).toBe(Math.round(412.73 * 1024 ** 2));
    expect(parseSize('1 TB')).toBe(1024 ** 4);
  });

  test('a row without a size has none', () => {
    expect(parseSize('5.1 surround, 2 seeders')).toBeUndefined();
  });
});

describe('releaseNameScore', () => {
  test('a release name scores higher than other row text', () => {
    const release = releaseNameScore('Some.Show.S01.1080p.WEB-DL.DDP5.1.H.264-GRP');
    for (const other of ['Download', 'TV', 'uploader42', '4.37 GiB', '2 days ago']) {
      expect(releaseNameScore(other)).toBeLessThan(release);
      expect(releaseNameScore(other)).toBeLessThan(RELEASE_NAME_MIN_SCORE);
    }
  });

  test('a music folder scores as a release', () => {
    expect(releaseNameScore('Nils Frahm - Room for the Elephant (2026) [WEB FLAC]')).toBeGreaterThanOrEqual(RELEASE_NAME_MIN_SCORE);
  });
});
