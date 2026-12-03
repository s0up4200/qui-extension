import fs from 'node:fs';
import path from 'node:path';

export interface HeldTorrent {
  hash: string;
  name: string;
}

export interface Held {
  byHash: HeldTorrent[];
  bySource: (HeldTorrent & { id: string })[];
  byName: HeldTorrent[];
}

export interface Add {
  instance: string;
  category: string;
  urls: string;
  file: boolean;
}

export interface FakeQui {
  url: string;
  calls: string[];
  nameChecks: string[];
  adds: Add[];
  opened: string[];
  refused: number;
  stop(): void;
}

export const INSTANCE = { id: 1, name: 'seedbox' };
export const CATEGORIES = ['movies', 'tv'];

export function startFakeQui(apiKey: string, held: Held, siteOrigin: () => string): FakeQui {
  const fake: FakeQui = { url: '', calls: [], nameChecks: [], adds: [], opened: [], refused: 0, stop: () => {} };

  async function api(request: Request, url: URL): Promise<Response> {
    const route = `${request.method} ${url.pathname}`;
    fake.calls.push(route);
    const torrents = `/api/instances/${INSTANCE.id}/torrents`;
    switch (route) {
      case 'GET /api/instances':
        return Response.json([{ ...INSTANCE, connected: true }]);
      case `GET /api/instances/${INSTANCE.id}/categories`:
        return Response.json(Object.fromEntries(CATEGORIES.map((name) => [name, { name, savePath: '' }])));
      case `POST ${torrents}/check-duplicates`: {
        const { hashes } = await request.json() as { hashes: string[] };
        const duplicates = held.byHash.filter((t) => hashes.includes(t.hash)).map((t) => ({ ...t, matched_hashes: [t.hash] }));
        return Response.json({ duplicates });
      }
      case `GET ${torrents}`: {
        const expr = (JSON.parse(url.searchParams.get('filters') ?? '{}') as { expr?: string }).expr ?? '';
        const ids = /\(([\d|]+)\)/.exec(expr)?.[1]?.split('|') ?? [];
        const found = held.bySource.filter((t) => ids.includes(t.id)).map((t) => ({
          hash: t.hash, name: t.name, comment: `${siteOrigin()}/torrents/${t.id}`, progress: 1,
        }));
        return Response.json({ torrents: found });
      }
      case 'POST /api/cross-seed/webhook/preview': {
        const { torrentName } = await request.json() as { torrentName: string };
        fake.nameChecks.push(torrentName);
        const match = held.byName.find((t) => t.name === torrentName);
        if (!match) return Response.json({ matches: null }, { status: 404 });
        return Response.json({
          matches: [{ instanceId: INSTANCE.id, torrentHash: match.hash, torrentName: match.name, matchType: 'exact', progress: 1 }],
        });
      }
      case `POST ${torrents}`: {
        const form = await request.formData();
        fake.adds.push({
          instance: String(INSTANCE.id),
          category: String(form.get('category') ?? ''),
          urls: String(form.get('urls') ?? ''),
          file: form.get('torrent') instanceof Blob,
        });
        return Response.json({});
      }
      default:
        return Response.json({ error: `the fake qui has no ${route}` }, { status: 404 });
    }
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/instances/')) {
        fake.opened.push(url.pathname + url.search);
        return new Response('<!DOCTYPE html><title>fake qui</title>', { headers: { 'content-type': 'text/html' } });
      }
      if (!url.pathname.startsWith('/api/')) return new Response('not found', { status: 404 });
      if (request.headers.get('x-api-key') !== apiKey) {
        fake.refused++;
        return Response.json({ error: 'unauthorized' }, { status: 401 });
      }
      return api(request, url);
    },
  });
  fake.url = `http://127.0.0.1:${server.port}`;
  fake.stop = () => void server.stop(true);
  return fake;
}

export interface FakeSite {
  origin: string;
  hits: string[];
  stop(): void;
}

function torrentFile(name: string): string {
  return `d4:infod6:lengthi5e4:name${name.length}:${name}12:piece lengthi16384e6:pieces20:${'A'.repeat(20)}ee`;
}

export function startFakeSite(pagesFolder: string): FakeSite {
  const site: FakeSite = { origin: '', hits: [], stop: () => {} };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request): Response {
      const url = new URL(request.url);
      site.hits.push(url.pathname);
      const download = /^\/torrents\/download\/(\d+)$/.exec(url.pathname);
      if (download) {
        return new Response(torrentFile(`Rig.Download.${download[1]}`), { headers: { 'content-type': 'application/x-bittorrent' } });
      }
      if (url.pathname === '/torrents') {
        const page = fs.readFileSync(path.join(pagesFolder, 'list.html'), 'utf8').replaceAll('{{OTHER_HOST}}', `http://localhost:${url.port}`);
        return new Response(page, { headers: { 'content-type': 'text/html' } });
      }
      return new Response('not found', { status: 404 });
    },
  });
  site.origin = `http://127.0.0.1:${server.port}`;
  site.stop = () => void server.stop(true);
  return site;
}
