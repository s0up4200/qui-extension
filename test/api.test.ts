import { afterAll, beforeEach, describe, expect, jest, spyOn, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { secretStore } from '../lib/secret-store';

const originalBrowser = Reflect.get(globalThis, 'browser');
const originalFetch = globalThis.fetch;
Object.assign(globalThis, { browser: fakeBrowser });
const { addTorrent, checkDuplicates, checkRelease,
  findTorrentsBySource, getInstances } = await import('../lib/api');
const { holdSecrets, saveConnection } = await import('../lib/connection');

// The fake browser does not implement permissions.
const contains = spyOn(fakeBrowser.permissions, 'contains').mockImplementation(async () => true);

/** Stands in for the network: no request leaves the test. */
function stubFetch(answer: (request: Request) => Promise<Response>) {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => answer(new Request(input, init))) as typeof fetch;
}

function reply(status: number, body: unknown) {
  return async () => Response.json(body, { status });
}

beforeEach(async () => {
  fakeBrowser.reset();
  holdSecrets(secretStore(new IDBFactory()));
  await saveConnection({ url: 'https://qui.test', apiKey: 'key', authUsername: '', authPassword: '' }, async () => ({ failedInstances: [] }));
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  contains.mockRestore();
  fakeBrowser.reset();
  Object.assign(globalThis, { browser: originalBrowser });
});

test('an added link reaches qui as one link, so a comma or a line break cannot hide a second add', async () => {
  const sent: string[] = [];
  stubFetch(async (request) => {
    sent.push(String((await request.formData()).get('urls')));
    return Response.json({});
  });

  await addTorrent('1', 'magnet:?xt=urn:btih:aa&dn=A,B&tr=http://t.test/a,b', '');
  await expect(addTorrent('1', 'magnet:?xt=urn:btih:aa\nmagnet:?xt=urn:btih:bb', '')).rejects.toThrow('line break');
  await expect(addTorrent('1', 'magnet:?xt=urn:btih:aa\rhttp://192.168.1.1/', '')).rejects.toThrow('line break');

  expect(sent).toEqual(['magnet:?xt=urn:btih:aa&dn=A%2CB&tr=http://t.test/a%2Cb']);
});

describe('qui errors', () => {
  test('a 401 asks to check the API key', async () => {
    stubFetch(reply(401, { error: 'unauthorized' }));
    await expect(getInstances()).rejects.toThrow('Unauthorized (401). Check the API key and Basic Auth credentials.');
  });

  test('a 403 asks to check the access rules and the proxy', async () => {
    stubFetch(reply(403, 'Forbidden'));
    await expect(getInstances()).rejects.toThrow('Forbidden (403). Check API access rules and any proxy restrictions.');
  });

  test('a network failure says that qui did not answer', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    // A POST, so ky does not retry.
    await expect(addTorrent('1', 'magnet:?xt=urn:btih:aa', '')).rejects.toThrow(
      'Could not reach qui. Check the server URL, DNS, TLS certificate, or proxy settings.',
    );
  });

  test('a timeout says that qui did not answer in time', async () => {
    jest.useFakeTimers();
    try {
      const { promise: sent, resolve: markSent } = Promise.withResolvers<void>();
      // qui never answers; the request only ends when ky aborts it.
      stubFetch((request) => new Promise((_, reject) => {
        request.signal.addEventListener('abort', () => reject(request.signal.reason));
        markSent();
      }));
      const add = addTorrent('1', 'magnet:?xt=urn:btih:aa', '');
      await sent;
      jest.advanceTimersByTime(10_001);
      await expect(add).rejects.toThrow('Request timed out. Check that the qui server is reachable and responding.');
    } finally {
      jest.useRealTimers();
    }
  });

  test('another error keeps the text of qui', async () => {
    stubFetch(reply(400, { error: 'save path is not absolute' }));
    await expect(addTorrent('1', 'magnet:?xt=urn:btih:aa', '')).rejects.toThrow('HTTP 400: save path is not absolute');
  });
});

describe('page check calls', () => {
  test('the duplicate check sends at most 512 hashes per call and joins the answers', async () => {
    const bodies: { hashes: string[] }[] = [];
    stubFetch(async (request) => {
      expect(request.url).toBe('https://qui.test/api/instances/2/torrents/check-duplicates');
      const body = await request.json() as { hashes: string[] };
      bodies.push(body);
      return Response.json({ duplicates: [{ hash: body.hashes[0]!, name: 'n', matched_hashes: [body.hashes[0]!] }] });
    });
    const hashes = Array.from({ length: 600 }, (_, i) => i.toString(16).padStart(40, '0'));

    const duplicates = await checkDuplicates('2', hashes);

    expect(bodies.map((b) => b.hashes.length)).toEqual([512, 88]);
    expect(duplicates.map((d) => d.hash)).toEqual([hashes[0]!, hashes[512]!]);
  });

  test('the duplicate check sends nothing for no hashes', async () => {
    stubFetch(async () => {
      throw new Error('no request expected');
    });
    expect(await checkDuplicates('2', [])).toEqual([]);
  });

  test('the name check sends the name, the size, and the instance ids', async () => {
    let sent: unknown;
    stubFetch(async (request) => {
      expect(request.url).toBe('https://qui.test/api/cross-seed/webhook/preview');
      sent = await request.json();
      return Response.json({ canCrossSeed: true, matches: [], recommendation: 'download' });
    });

    const answer = await checkRelease({ name: 'Show.S01.1080p.WEB-DL-GRP', size: 1234, instanceIds: ['1', '3'] });

    expect(sent).toEqual({ torrentName: 'Show.S01.1080p.WEB-DL-GRP', size: 1234, instanceIds: [1, 3] });
    expect(answer).toEqual({ status: 200, body: { canCrossSeed: true, matches: [], recommendation: 'download' } });
  });

  test('the name check keeps an answer of no match, with the season pack below the threshold', async () => {
    const below = { canCrossSeed: false, matches: [], recommendation: 'skip', seasonPack: { instanceId: 1, matchedEpisodes: 5, totalEpisodes: 8, belowThreshold: true } };
    stubFetch(async () => Response.json(below, { status: 404 }));

    expect(await checkRelease({ name: 'Show.S01.1080p.WEB-DL-GRP', instanceIds: ['1'] })).toEqual({ status: 404, body: below });
  });

  test('the name check leaves the size out when the page shows none', async () => {
    let sent: unknown;
    stubFetch(async (request) => {
      sent = await request.json();
      return Response.json({ matches: [] }, { status: 404 });
    });

    await checkRelease({ name: 'Album', instanceIds: ['1'] });

    expect(sent).toEqual({ torrentName: 'Album', instanceIds: [1] });
  });

  test('the name check returns 202, 404, and 403 as answers', async () => {
    for (const status of [202, 404, 403]) {
      stubFetch(reply(status, { matches: [] }));
      expect((await checkRelease({ name: 'x', instanceIds: ['1'] })).status).toBe(status);
    }
  });

  test('the name check throws on another error', async () => {
    stubFetch(reply(500, { error: 'index not ready' }));
    await expect(checkRelease({ name: 'x', instanceIds: ['1'] })).rejects.toThrow('HTTP 500: index not ready');
  });
});

describe('findTorrentsBySource', () => {
  test('asks qui\'s own copy of the list for the comments that name these ids on this site', async () => {
    const asked: URL[] = [];
    stubFetch(async (request) => {
      asked.push(new URL(request.url));
      return Response.json({ torrents: [{ hash: 'ABC', name: 'Held', comment: 'https://album.test/torrents.php?torrentid=12', progress: 0.5 }] });
    });

    const found = await findTorrentsBySource('2', 'album.test', ['12', '345']);

    expect(found).toEqual([{ hash: 'abc', name: 'Held', comment: 'https://album.test/torrents.php?torrentid=12', progress: 0.5 }]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.pathname).toBe('/api/instances/2/torrents');
    expect(Object.fromEntries(asked[0]!.searchParams)).toEqual({
      filters: JSON.stringify({ expr: 'Comment contains "album.test" && Comment matches "[^0-9](12|345)([^0-9]|$)"' }),
      limit: '8',
      prefer: 'cached',
    });
  });

  test('a refresh lets qui bring its copy of the list up to date first', async () => {
    const asked: URL[] = [];
    stubFetch(async (request) => {
      asked.push(new URL(request.url));
      return Response.json({ torrents: [] });
    });

    await findTorrentsBySource('2', 'album.test', ['12'], { refresh: true });

    expect(asked[0]!.searchParams.has('prefer')).toBe(false);
  });

  test('sends nothing for a site or an id that could change the filter', async () => {
    const asked: string[] = [];
    stubFetch(async (request) => {
      asked.push(request.url);
      return Response.json({ torrents: [] });
    });

    expect(await findTorrentsBySource('2', 'album.test" || true || "', ['1'])).toEqual([]);
    expect(await findTorrentsBySource('2', 'album.test', ['1)|(.*'])).toEqual([]);
    expect(await findTorrentsBySource('2', 'album.test', [])).toEqual([]);
    expect(asked).toEqual([]);
  });
});
