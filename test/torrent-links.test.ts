import { describe, expect, test } from 'bun:test';
import { commentSources, isSeasonPack, parseMagnet, parseSize, RELEASE_NAME_MIN_SCORE, releaseNameScore, torrentSource } from '../lib/torrent-links';

describe('parseMagnet', () => {
  test('reads a hex v1 hash, the name, and the exact size', () => {
    expect(parseMagnet('magnet:?xt=urn:btih:C12FE1C06BBA254A9DC9F519B335AA7C1367A88A&dn=Some.Film.2020&xl=1048576')).toEqual({
      hash: 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a',
      name: 'Some.Film.2020',
      size: { bytes: 1048576, margin: 0 },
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
  test('reads the first size, counts in powers of 1024, and keeps the rounding of its last digit', () => {
    expect(parseSize('12 seeders · 4.37 GiB · 2 days ago'))
      .toEqual({ bytes: Math.round(4.37 * 1024 ** 3), margin: Math.floor(0.005 * 1024 ** 3) });
    expect(parseSize('412,73 MB')).toEqual({ bytes: Math.round(412.73 * 1024 ** 2), margin: Math.floor(0.005 * 1024 ** 2) });
    expect(parseSize('1 TB')).toEqual({ bytes: 1024 ** 4, margin: 0.5 * 1024 ** 4 });
    expect(parseSize('900 B')).toEqual({ bytes: 900, margin: 0 });
  });

  test('a row without a size has none', () => {
    expect(parseSize('5.1 surround, 2 seeders')).toBeUndefined();
  });
});

describe('isSeasonPack', () => {
  test('a season with no episode number is a season pack', () => {
    expect(['Some.Show.S04.1080p.WEB-DL-GRP', 'Some Show 2022 H.264 MKV WEB-DL 1080p S04 Atmos AMZN-GRP', 'Some Show S104']
      .map(isSeasonPack)).toEqual([true, true, true]);
    expect(['Some.Show.S04E01.1080p.WEB-DL-GRP', 'Some.Film.2020.1080p.WEB-DL-GRP', 'Some.Show.S04x.1080p', 'SomeS04.Show']
      .map(isSeasonPack)).toEqual([false, false, false, false]);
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

describe('commentSources', () => {
  test('names the site and each whole number of each link in a comment', () => {
    expect(commentSources('https://www.movies.test/details.php?id=7&hit=1')).toEqual(['movies.test:7', 'movies.test:1']);
    expect(commentSources('Uploaded at https://format.test/torrents/some-film-2025-1080p-grp.501 by someone'))
      .toEqual(['format.test:2025', 'format.test:501']);
    expect(commentSources('https://list.test/torrents/521840')).toEqual(['list.test:521840']);
  });

  test('a torrent id parameter names the torrent alone', () => {
    expect(commentSources('https://album.test/torrents.php?torrentid=6397286')).toEqual(['album.test:6397286']);
    expect(commentSources('https://www.movies.test/torrents.php?id=7&torrentid=12')).toEqual(['movies.test:12']);
    expect(commentSources('https://movies.test/torrents.php?id=7&torrent_id=12')).toEqual(['movies.test:12']);
  });

  test('a comment without a link names nothing', () => {
    expect(commentSources('')).toEqual([]);
    expect(commentSources('Ripped by GRP, torrent 6397286')).toEqual([]);
    expect(commentSources('https://not a link/1')).toEqual([]);
  });

  test('keeps at most 20 sources of a long comment', () => {
    const comment = Array.from({ length: 30 }, (_, i) => `https://site.test/t/${i + 1}`).join(' ');
    expect(commentSources(comment)).toHaveLength(20);
  });
});

describe('torrentSource', () => {
  test('matches the way a comment names the same torrent', () => {
    expect(torrentSource(new URL('https://WWW.Album.test/torrents.php?action=download&id=6397286'), '06397286'))
      .toBe(commentSources('https://album.test/torrents.php?torrentid=6397286')[0]!);
  });
});
