import { describe, expect, test } from 'bun:test';
import { parseMagnet, parseSize, RELEASE_NAME_MIN_SCORE, releaseNameScore } from '../lib/torrent-links';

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

  test('reads a size whose thousands are grouped, with either decimal mark', () => {
    expect(parseSize('1,012.34 MB')).toEqual({ bytes: Math.round(1012.34 * 1024 ** 2), margin: Math.floor(0.005 * 1024 ** 2) });
    expect(parseSize('1.234,5 MiB')).toEqual({ bytes: Math.round(1234.5 * 1024 ** 2), margin: Math.floor(0.05 * 1024 ** 2) });
    expect(parseSize('1,234,567 KB')).toEqual({ bytes: 1234567 * 1024, margin: 512 });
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
