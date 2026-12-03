import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import type { PageBadge } from '../lib/page-badge';
import { badgeRoot, nameSelectorFor, startPageCheck, type PageCheckDeps } from '../lib/page-check';
import { fileListAddress } from '../lib/page-layouts';
import type { NameChecks, ReleaseCheck } from '../lib/requests';
import type { ClickChoice } from '../lib/click-targets';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const FILE_LIST = /^https:\/\/album\.test\/torrents\.php\?action=filelist&id=\d+$/;

function samplePage(name: string): string {
  return readFileSync(new URL(`fixtures/pages/${name}`, import.meta.url), 'utf8');
}

const have = (hash: string, torrentName: string): PageBadge => ({
  kind: 'have-torrent', instanceId: '1', instanceName: 'seedbox', hash, torrentName, ready: true,
});
const release = (torrentName: string, ready: boolean): ReleaseCheck => ({
  badge: { kind: 'has-release', instanceId: '1', instanceName: 'seedbox', hash: 'f00d', torrentName, ready, byNameOnly: false },
  refused: false,
});
const sourceCheck = (...sources: string[]) => ({ type: 'check-sources', sources });
const nothing: ReleaseCheck = { badge: { kind: 'none' }, refused: false };

interface Answers {
  hashes?: Record<string, PageBadge>;
  names?: Record<string, ReleaseCheck>;
  fileLists?: Record<string, string>;
  sources?: Record<string, PageBadge>;
  quiCopy?: Record<string, PageBadge>;
  failBackground?: string;
  held?: Promise<void>;
  namesHeld?: Promise<void>;
  nameChecks?: NameChecks;
  onFileList?: () => void;
  fileListsUnreachable?: boolean;
  clickChoices?: ClickChoice[];
}

const adds = (...labels: string[]): ClickChoice[] =>
  labels.map((label) => ({ kind: 'add', target: { instanceId: '1', category: label }, gone: false, label, instance: 'seedbox' }));
const chose = (linkUrl: string, choice: ClickChoice) => ({ type: 'click-choice', linkUrl, choice });
const action = (kind: 'cross-seed' | 'other-path'): ClickChoice => ({
  kind, instanceId: '1', label: kind === 'cross-seed' ? 'Cross-seed in qui' : 'Other path…', instance: 'seedbox',
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function load(page: string, url: string, answers: Answers, nameSelector = '') {
  const window = new Window({ url });
  window.document.write(page.startsWith('<') ? page : samplePage(page));
  const document = window.document as unknown as Document;
  const requests: string[] = [];
  const sent: { type: string; [key: string]: unknown }[] = [];

  const outside = (async (input: RequestInfo | URL) => {
    requests.push(`outside the page check: ${String(input)}`);
    throw new Error('the page check made a request of its own');
  }) as unknown as typeof fetch;
  globalThis.fetch = outside;
  Object.assign(window, { fetch: outside });

  const send = (async (request: { type: string; [key: string]: unknown }) => {
    requests.push(`background: ${request.type}`);
    sent.push(request);
    await answers.held;
    if (answers.failBackground) throw new Error(answers.failBackground);
    if (request.type === 'check-release') await answers.namesHeld;
    switch (request.type) {
      case 'check-hashes': {
        const found: Record<string, PageBadge> = {};
        for (const hash of request.hashes as string[]) {
          if (answers.hashes?.[hash]) found[hash] = answers.hashes[hash];
        }
        return found;
      }
      case 'check-release':
        return answers.names?.[request.name as string] ?? nothing;
      case 'check-sources': {
        const list = answers.quiCopy ?? answers.sources;
        const found = Object.fromEntries((request.sources as string[])
          .filter((source) => list?.[source])
          .map((source) => [source, list![source]]));
        if (answers.quiCopy && request.fresh) Object.assign(answers.quiCopy, answers.sources);
        return found;
      }
      default:
        return undefined;
    }
  }) as PageCheckDeps['send'];

  let waits = 0;
  const waitsBeforeFileList: number[] = [];
  const fetchFileList: PageCheckDeps['fetchFileList'] = async (id) => {
    requests.push(fileListAddress(url, id));
    waitsBeforeFileList.push(waits);
    answers.onFileList?.();
    if (answers.fileListsUnreachable) throw new TypeError('Failed to fetch');
    const body = answers.fileLists?.[id];
    return body === undefined ? new Response('error', { status: 500 }) : new Response(body);
  };

  let batches: Promise<void>[] = [];
  const ticks: (() => void)[] = [];
  const check = startPageCheck({
    document,
    send,
    fetchFileList,
    nameSelector,
    nameChecks: answers.nameChecks ?? 'allowed',
    clickChoices: answers.clickChoices ?? [],
    async wait() {
      await new Promise((resolve) => setTimeout(resolve, 0));
      waits++;
    },
    watchNear(onNear) {
      let queued: Element[] = [];
      return {
        observe(row) {
          queued.push(row);
          if (queued.length > 1) return;
          batches.push(Promise.resolve().then(() => {
            const rows = queued;
            queued = [];
            return onNear(rows);
          }));
        },
        stop() {},
      };
    },
    every(_ms, tick) {
      ticks.push(tick);
      return () => ticks.splice(ticks.indexOf(tick), 1);
    },
  });

  async function settled() {
    await new Promise((resolve) => setTimeout(resolve, 0));
    while (batches.length) {
      const now = batches;
      batches = [];
      await Promise.all(now);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  function badges() {
    return [...document.querySelectorAll('[data-qui-badge]')].map((host) => {
      const row = host.closest('tr')!;
      const button = badgeRoot(host)!.querySelector('button')!;
      const label = button.getAttribute('aria-label')!;
      return {
        row: row.getAttribute('data-torrent-id') ?? row.id,
        label,
        title: button.title.replace(`${label}. `, ''),
        tone: button.className,
        after: host.previousElementSibling?.textContent?.trim(),
      };
    });
  }

  function button(row: string) {
    const host = document.querySelector(`tr[data-torrent-id="${row}"] [data-qui-badge], tr#${row} [data-qui-badge]`)!;
    return badgeRoot(host)!.querySelector('button')!;
  }

  function click(row: string) {
    const event = new window.MouseEvent('click', { bubbles: true });
    Object.defineProperty(event, 'isTrusted', { value: true });
    button(row).dispatchEvent(event as unknown as Event);
  }

  function clickLink(href: string, init: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean; button?: number } = {}, trusted = true) {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ...init });
    if (trusted) Object.defineProperty(event, 'isTrusted', { value: true });
    document.querySelector(`a[href="${href}"]`)!.dispatchEvent(event as unknown as Event);
    return event.defaultPrevented;
  }

  function clickOn(selector: string, trusted = true) {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    if (trusted) Object.defineProperty(event, 'isTrusted', { value: true });
    document.querySelector(selector)!.dispatchEvent(event as unknown as Event);
    return event.defaultPrevented;
  }

  function panel() {
    const host = document.querySelector('qui-panel[data-qui-badge]');
    const root = host && badgeRoot(host);
    return root ? {
      text: root.querySelector('p')?.textContent,
      choices: [...root.querySelectorAll('button span')].map((span) => span.textContent),
      choose(index: number) {
        const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(event, 'isTrusted', { value: true });
        root.querySelectorAll('button')[index]!.dispatchEvent(event as unknown as Event);
      },
    } : null;
  }

  function press(key: string, target: EventTarget = document) {
    const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(event, 'isTrusted', { value: true });
    target.dispatchEvent(event as unknown as Event);
  }

  return { window, document, check, requests, sent, settled, badges, button, click, clickLink, clickOn, panel, press, ticks, waitsBeforeFileList };
}

function expectOnlyAllowedRequests(requests: string[]) {
  for (const request of requests) {
    expect(request.startsWith('background: ') || FILE_LIST.test(request), `request: ${request}`).toBe(true);
  }
}

const SHOW = 'Some.Show.S01.1080p.WEB-DL.DDP5.1.H.264-GRP';
const MOVIE = 'That.Movie.2025.2160p.UHD.BluRay.REMUX.HDR.HEVC.TrueHD.7.1-FRAMESTOR';
const UNSEEN = 'Unseen.Film.2024.1080p.WEB-DL.DDP5.1.H.264-NOGRP';
const SHOW_HASH = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a';

describe('a numbered list with magnets', () => {
  const answers: Answers = {
    hashes: { [SHOW_HASH]: have(SHOW_HASH, SHOW) },
    names: { [MOVIE]: release(MOVIE, true) },
  };

  test('marks the torrent that qui has by hash and the release that it has by name', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    const summary = await page.check.ready;
    await page.settled();

    expect(summary).toEqual({ rows: 3, checked: 3, badges: 2, refused: false });
    expect(page.badges()).toEqual([
      { row: '101', label: 'You have this torrent', title: `seedbox: ${SHOW}`, tone: 'have', after: SHOW },
      { row: '102', label: 'qui has this release', title: `seedbox: ${MOVIE}`, tone: 'ready', after: MOVIE },
    ]);
    expectOnlyAllowedRequests(page.requests);
  });

  test('sends the hashes in one request, and names with the exact size only for rows without a hash match', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();

    expect(page.sent).toEqual([
      { type: 'check-hashes', hashes: [SHOW_HASH, '2'.repeat(40), '3'.repeat(40)] },
      { type: 'check-release', name: MOVIE, size: { bytes: 70000000000, margin: 0 } },
      { type: 'check-release', name: UNSEEN, size: { bytes: 5000000000, margin: 0 } },
    ]);
  });

  test('a click opens the torrent in qui, or the cross-seed picker for the row\'s .torrent link', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    page.click('101');
    page.click('102');

    expect(page.sent).toEqual([
      { type: 'open-torrent-in-qui', instanceId: '1', hash: SHOW_HASH, name: SHOW },
      { type: 'open-cross-seed-from-page', linkUrl: 'https://list.test/torrents/download/102', instanceId: '1' },
    ]);
  });

  test('a second click while the first request runs sends nothing, and the badge works again after it', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    page.click('102');
    page.click('102');
    await page.settled();
    page.click('102');

    expect(page.sent).toEqual([
      { type: 'open-cross-seed-from-page', linkUrl: 'https://list.test/torrents/download/102', instanceId: '1' },
      { type: 'open-cross-seed-from-page', linkUrl: 'https://list.test/torrents/download/102', instanceId: '1' },
    ]);
  });

  test('the page cannot read a badge or click it', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    const hosts = [...page.document.querySelectorAll('[data-qui-badge]')];
    expect(hosts.map((host) => [host.shadowRoot === null, host.getAttribute('data-qui-badge'), host.getAttribute('title')])).toEqual([
      [true, '', null],
      [true, '', null],
    ]);
    page.button('101').click();
    page.button('102').click();

    expect(page.sent).toEqual([]);
  });

  test('a click on a release that is still downloading opens it in qui, since qui cannot cross-seed onto it yet', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, names: { [MOVIE]: release(MOVIE, false) } });
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    page.click('102');

    expect(page.sent).toEqual([{ type: 'open-torrent-in-qui', instanceId: '1', hash: 'f00d', name: MOVIE }]);
  });

  test('rows that the page shows again are not sent again, and only the new row is checked', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    const body = page.document.querySelector('tbody')!;
    const newRow = body.querySelectorAll('tr')[2]!.outerHTML
      .replaceAll('103', '104')
      .replaceAll('3'.repeat(40), '4'.repeat(40))
      .replaceAll('Unseen.Film', 'Fresh.Film');
    body.innerHTML = body.innerHTML + newRow;
    await page.settled();

    expect(page.sent).toEqual([
      { type: 'check-hashes', hashes: ['4'.repeat(40)] },
      { type: 'check-release', name: 'Fresh.Film.2024.1080p.WEB-DL.DDP5.1.H.264-NOGRP', size: { bytes: 5000000000, margin: 0 } },
    ]);
    expect(page.badges().map((b) => b.row)).toEqual(['101', '102']);
  });

  test('a row whose links and name change in place is checked again or loses its badge, and a change of its other text asks nothing', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    const seeders = page.document.querySelector('tr[data-torrent-id="101"] .torrent-search--list__seeders')!.firstChild as Text;
    seeders.data = '13';
    await page.settled();
    expect(page.sent).toEqual([]);
    expect(page.badges().map((b) => b.row)).toEqual(['101', '102']);

    const row = page.document.querySelector('tr[data-torrent-id="102"]')!;
    const fresh = 'Fresh.Film.2024.1080p.WEB-DL.DDP5.1.H.264-NOGRP';
    row.querySelector('a[href^="magnet:"]')!.setAttribute('href', `magnet:?xt=urn:btih:${'5'.repeat(40)}&dn=${fresh}&xl=5000000000`);
    (row.querySelector('.torrent-search--list__name')!.firstChild as Text).data = fresh;
    await page.settled();

    expect(page.sent).toEqual([
      { type: 'check-hashes', hashes: ['5'.repeat(40)] },
      { type: 'check-release', name: fresh, size: { bytes: 5000000000, margin: 0 } },
    ]);
    expect(page.badges().map((b) => b.row)).toEqual(['101']);

    for (const link of page.document.querySelectorAll('tr[data-torrent-id="101"] a')) link.setAttribute('href', '#');
    await page.settled();
    expect(page.badges()).toEqual([]);

    page.sent.length = 0;
    page.document.querySelector('nav a')!.setAttribute('href', 'https://list.test/torrents/download/105');
    await page.settled();
    expect(page.sent[0]).toEqual(sourceCheck('list.test:105'));
  });

  test('rows in a body that the page puts in place of the old one are checked', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    const body = page.document.createElement('body');
    body.innerHTML = page.document.body.innerHTML.replace(/<qui-badge[^>]*><\/qui-badge>/g, '')
      .replaceAll('103', '104').replaceAll('3'.repeat(40), '4'.repeat(40));
    page.document.documentElement.replaceChild(body, page.document.body);
    await page.settled();

    expect(page.sent).toEqual([{ type: 'check-hashes', hashes: ['4'.repeat(40)] }]);
    expect(page.badges().map((b) => b.row)).toEqual(['101', '102']);
  });

  test('stop ends a pick, and the next click on the page goes through', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();

    const picked = page.check.pick();
    page.check.stop();
    const click = new page.window.MouseEvent('click', { bubbles: true, cancelable: true });
    page.document.querySelector('nav a')!.dispatchEvent(click as unknown as Event);

    expect(await picked).toEqual({ ok: false, reason: 'cancelled' });
    expect(click.defaultPrevented).toBe(false);
  });

  test('after the user adds a torrent from the page, its row is checked again', async () => {
    const names: Record<string, ReleaseCheck> = { ...answers.names };
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, names });
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;
    names[UNSEEN] = release(UNSEEN, false);

    page.check.recheckLink('https://list.test/torrents/download/103');
    await page.settled();

    expect(page.sent).toEqual([
      { type: 'check-hashes', hashes: ['3'.repeat(40)], fresh: true },
      { type: 'check-release', name: UNSEEN, size: { bytes: 5000000000, margin: 0 }, fresh: true },
    ]);
    expect(page.badges().find((b) => b.row === '103')).toMatchObject({ label: 'qui has this release', tone: 'pending' });
  });

  test('a torrent that qui has not synced yet gets its badge on a later check', async () => {
    const hashes: Record<string, PageBadge> = { ...answers.hashes };
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, hashes });
    await page.check.ready;
    await page.settled();

    page.check.recheckLink('https://list.test/torrents/download/103');
    await page.settled();
    expect(page.badges().map((b) => b.row)).toEqual(['101', '102']);

    hashes['3'.repeat(40)] = have('3'.repeat(40), UNSEEN);
    page.ticks[0]!();
    await page.settled();

    expect(page.badges().find((b) => b.row === '103')).toMatchObject({ label: 'You have this torrent' });
    page.ticks[0]!();
    expect(page.ticks).toEqual([]);
  });

  test('when qui refuses name checks, an added torrent that qui has not synced yet still gets its badge on a later check', async () => {
    const refused: ReleaseCheck = { badge: { kind: 'none' }, refused: true };
    const hashes: Record<string, PageBadge> = { ...answers.hashes };
    const page = load('numbered-list.html', 'https://list.test/torrents', { hashes, names: { [MOVIE]: refused, [UNSEEN]: refused } });
    expect(await page.check.ready).toMatchObject({ refused: true });
    await page.settled();

    page.check.recheckLink('https://list.test/torrents/download/103');
    await page.settled();
    page.ticks[0]!();
    await page.settled();
    expect(page.badges().map((b) => b.row)).toEqual(['101']);

    hashes['3'.repeat(40)] = have('3'.repeat(40), UNSEEN);
    page.ticks[0]!();
    await page.settled();

    expect(page.badges().find((b) => b.row === '103')).toMatchObject({ label: 'You have this torrent' });
  });

  test('after the user cross-seeds a release that qui has, the row waits for its exact match', async () => {
    const hashes: Record<string, PageBadge> = { ...answers.hashes };
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, hashes });
    await page.check.ready;
    await page.settled();

    page.check.recheckLink('https://list.test/torrents/download/102');
    await page.settled();
    expect(page.badges().find((b) => b.row === '102')).toMatchObject({ label: 'qui has this release' });

    hashes['2'.repeat(40)] = have('2'.repeat(40), MOVIE);
    page.ticks[0]!();
    await page.settled();

    expect(page.badges().find((b) => b.row === '102')).toMatchObject({ label: 'You have this torrent' });
    page.ticks[0]!();
    expect(page.ticks).toEqual([]);
  });

  test('says when qui could not answer', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', { failBackground: 'Could not reach qui.' });
    await expect(page.check.ready).rejects.toThrow('Could not reach qui.');
    expect(page.badges()).toEqual([]);
  });

  function holdAnswers() {
    let letGo = () => {};
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    return { held, letGo };
  }

  test('an answer that comes after stop draws no badge and starts no recheck', async () => {
    const { held, letGo } = holdAnswers();
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, names: { [MOVIE]: release(MOVIE, false) }, held });
    await new Promise((resolve) => setTimeout(resolve, 0));

    page.check.stop();
    letGo();
    await page.check.ready;
    await page.settled();

    expect(page.badges()).toEqual([]);
    expect(page.ticks).toEqual([]);
  });

  test('a check that stops while qui answers by hash sends no name check afterwards', async () => {
    const { held, letGo } = holdAnswers();
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, held });
    await new Promise((resolve) => setTimeout(resolve, 0));

    page.check.stop();
    letGo();
    await page.check.ready;
    await page.settled();

    expect(page.sent.filter((request) => request.type === 'check-release')).toEqual([]);
  });

  test('a row that leaves the page while its answer is on the way is not checked again', async () => {
    const { held, letGo } = holdAnswers();
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, names: { [MOVIE]: release(MOVIE, false) }, held });
    await new Promise((resolve) => setTimeout(resolve, 0));

    page.document.querySelector('tr[data-torrent-id="102"]')!.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    letGo();
    await page.check.ready;
    await page.settled();

    expect(page.badges().map((b) => b.row)).toEqual(['101']);
    expect(page.ticks).toEqual([]);
  });

  test('a row that leaves the page while qui answers by hash gets no name check', async () => {
    const { held, letGo } = holdAnswers();
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, held });
    await new Promise((resolve) => setTimeout(resolve, 0));

    page.document.querySelector('tr[data-torrent-id="102"]')!.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    letGo();
    await page.check.ready;
    await page.settled();

    expect(page.sent.filter((r) => r.type === 'check-release').map((r) => r.name)).toEqual([UNSEEN]);
  });

  test('a failed check for a row that left the page does not fail the page check', async () => {
    const { held, letGo } = holdAnswers();
    const page = load('numbered-list.html', 'https://list.test/torrents', { failBackground: 'Could not reach qui.', held });
    await new Promise((resolve) => setTimeout(resolve, 0));

    for (const row of page.document.querySelectorAll('tr[data-torrent-id]')) row.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    letGo();

    expect(await page.check.ready).toMatchObject({ badges: 0 });
  });

  test('stop ends the wait after an add', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();
    page.check.recheckLink('https://list.test/torrents/download/103');
    await page.settled();
    expect(page.ticks.length).toBeGreaterThan(0);

    page.check.stop();
    page.sent.length = 0;
    page.check.recheckLink('https://list.test/torrents/download/103');
    await page.settled();

    expect(page.sent).toEqual([]);
    expect(page.ticks).toEqual([]);
  });

  test('stop removes the badges', async () => {
    const page = load('numbered-list.html', 'https://list.test/torrents', answers);
    await page.check.ready;
    await page.settled();

    page.check.stop();

    expect(page.badges()).toEqual([]);
  });
});

describe('clicks on a site with click targets', () => {
  const URL_103 = 'https://list.test/torrents/download/103';
  const MAGNET_103 = `magnet:?xt=urn:btih:${'3'.repeat(40)}&dn=${UNSEEN}&xl=5000000000`;
  const answers: Answers = {
    hashes: { [SHOW_HASH]: have(SHOW_HASH, SHOW) },
    names: { [MOVIE]: release(MOVIE, true) },
    clickChoices: adds('movies'),
  };

  async function checkedPage(over: Partial<Answers> = {}) {
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, ...over });
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;
    return page;
  }

  test('a plain click on a row\'s download link or magnet adds it to the one target, and the browser does not get it', async () => {
    const page = await checkedPage();

    expect(page.clickLink(URL_103)).toBe(true);
    await page.settled();
    expect(page.clickLink(MAGNET_103)).toBe(true);
    await page.settled();

    expect(page.sent).toEqual([
      chose(URL_103, adds('movies')[0]!),
      chose(MAGNET_103, adds('movies')[0]!),
    ]);
    expectOnlyAllowedRequests(page.requests);
  });

  test('a click with a modifier, the middle button, or from the page\'s own scripts goes to the browser', async () => {
    const page = await checkedPage();

    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect(page.clickLink(URL_103, init)).toBe(false);
    }
    expect(page.clickLink(URL_103, {}, false)).toBe(false);
    await page.settled();

    expect(page.sent).toEqual([]);
  });

  test('a link that the page check does not know as a download link goes to the browser', async () => {
    const page = await checkedPage();

    expect(page.clickLink('https://list.test/torrents/103')).toBe(false);
    expect(page.clickLink('https://list.test/users/bob')).toBe(false);
    await page.settled();

    expect(page.sent).toEqual([]);
  });

  test('a magnet or a download link that another member posts, outside a row the layout knows, goes to the browser', async () => {
    const posted = `magnet:?xt=urn:btih:${'9'.repeat(40)}&dn=Screens`;
    const elsewhere = 'https://files.elsewhere.test/screens.torrent';
    const page = load(`<!DOCTYPE html><html><body>
      <table><tr><td><a href="/torrents/103">${UNSEEN}</a> <a href="${MAGNET_103}">M</a></td></tr></table>
      <ul><li><a href="https://list.test/users/bob">bob</a>: <a href="${posted}">Screenshots here</a> <a href="${elsewhere}">or here</a></li></ul>
    </body></html>`, 'https://list.test/torrents/103', { clickChoices: adds('movies') });
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    expect(page.clickLink(posted)).toBe(false);
    expect(page.clickLink(elsewhere)).toBe(false);
    expect(page.clickLink(MAGNET_103)).toBe(true);
    await page.settled();

    expect(page.sent).toEqual([chose(MAGNET_103, adds('movies')[0]!)]);
  });

  test('without click targets, a click goes to the browser, and targets from the background apply at once', async () => {
    const page = await checkedPage({ clickChoices: [] });

    expect(page.clickLink(URL_103)).toBe(false);
    page.check.setClickChoices(adds('tv'));
    expect(page.clickLink(URL_103)).toBe(true);
    await page.settled();
    page.check.setClickChoices([]);
    expect(page.clickLink(URL_103)).toBe(false);

    expect(page.sent).toEqual([chose(URL_103, adds('tv')[0]!)]);
  });

  test('a click on a row with a badge does what the badge does, and adds nothing', async () => {
    const pack: ReleaseCheck = {
      badge: { kind: 'episodes', instanceId: '2', instanceName: 'nas', held: 8, total: 10, belowThreshold: false },
      refused: false,
    };
    const page = await checkedPage({ names: { [MOVIE]: release(MOVIE, true), [UNSEEN]: pack } });

    expect(page.clickLink('https://list.test/torrents/download/101')).toBe(true);
    expect(page.clickLink('https://list.test/torrents/download/102')).toBe(true);
    expect(page.clickLink(URL_103)).toBe(true);
    await page.settled();

    expect(page.badges().map((b) => b.label)).toEqual(['You have this torrent', 'qui has this release', '8/10 episodes in qui']);
    expect(page.sent).toEqual([
      { type: 'open-torrent-in-qui', instanceId: '1', hash: SHOW_HASH, name: SHOW },
      { type: 'open-cross-seed-from-page', linkUrl: 'https://list.test/torrents/download/102', instanceId: '1' },
      { type: 'open-cross-seed-from-page', linkUrl: URL_103, instanceId: '2' },
    ]);
  });

  test('a link the user cannot see, or one that covers most of the screen, goes to the browser', async () => {
    const page = await checkedPage();
    const link = page.document.querySelector(`a[href="${URL_103}"]`) as HTMLAnchorElement;
    const row = link.closest('tr') as HTMLElement;
    const clickInside = (child: HTMLElement) => {
      link.append(child);
      const event = new page.window.MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
      Object.defineProperty(event, 'isTrusted', { value: true });
      child.dispatchEvent(event as unknown as Event);
      child.remove();
      return event.defaultPrevented;
    };
    const screen = () => ({ width: 1024, height: 768, top: 0, left: 0, right: 1024, bottom: 768, x: 0, y: 0, toJSON() {} }) as DOMRect;

    link.style.opacity = '0';
    expect(page.clickLink(URL_103)).toBe(false);
    link.style.opacity = '';
    row.style.visibility = 'hidden';
    expect(page.clickLink(URL_103)).toBe(false);
    row.style.visibility = '';
    link.getBoundingClientRect = screen;
    expect(page.clickLink(URL_103)).toBe(false);
    delete (link as Partial<HTMLAnchorElement>).getBoundingClientRect;
    const cover = page.document.createElement('span');
    cover.getBoundingClientRect = screen;
    expect(clickInside(cover)).toBe(false);
    await page.settled();
    expect(page.sent).toEqual([]);

    expect(clickInside(page.document.createElement('img'))).toBe(true);
    await page.settled();
    expect(page.sent).toEqual([chose(URL_103, adds('movies')[0]!)]);
  });

  test('with two targets, a chooser at the link picks one by click or by number key, and Escape or a click elsewhere adds nothing', async () => {
    const page = await checkedPage({ clickChoices: adds('movies', 'tv') });

    page.clickLink(URL_103);
    await page.settled();
    expect(page.panel()?.choices).toEqual(['movies', 'tv']);
    page.press('2');
    await page.settled();
    page.clickLink(URL_103);
    await page.settled();
    page.panel()!.choose(0);
    await page.settled();
    page.clickLink(URL_103);
    await page.settled();
    page.press('Escape');
    await page.settled();
    page.clickLink(URL_103);
    await page.settled();
    page.clickLink('https://list.test/users/bob');
    await page.settled();

    expect(page.panel()).toBeNull();
    expect(page.sent).toEqual([chose(URL_103, adds('tv')[0]!), chose(URL_103, adds('movies')[0]!)]);
  });

  test('the chooser ignores number keys typed into a field, and closes when the page removes, moves, or restyles it', async () => {
    const page = await checkedPage({ clickChoices: adds('movies', 'tv') });
    const host = () => page.document.querySelector('qui-panel') as HTMLElement;
    const search = page.document.createElement('input');
    page.document.body.append(search);

    page.clickLink(URL_103);
    await page.settled();
    page.press('2', search);
    await page.settled();
    expect(page.panel()?.choices).toEqual(['movies', 'tv']);

    host().remove();
    page.press('2');
    await page.settled();
    page.clickLink(URL_103);
    await page.settled();
    host().style.setProperty('opacity', '0.01', 'important');
    page.press('1');
    await page.settled();
    page.clickLink(URL_103);
    await page.settled();
    host().style.setProperty('top', '0', 'important');
    page.panel()!.choose(1);
    await page.settled();
    page.clickLink(URL_103);
    await page.settled();
    search.append(host());
    page.press('1');
    await page.settled();
    page.clickLink(URL_103);
    await page.settled();
    page.document.body.style.opacity = '0';
    page.press('1');
    await page.settled();

    expect(page.panel()).toBeNull();
    expect(page.sent).toEqual([]);
  });

  test('the chooser lists "Cross-seed in qui" and "Other path…" where the menu has them, and runs them', async () => {
    const page = await checkedPage({ clickChoices: [action('cross-seed'), ...adds('movies', 'tv'), action('other-path')] });

    page.clickLink(URL_103);
    await page.settled();
    expect(page.panel()?.choices).toEqual(['Cross-seed in qui', 'movies', 'tv', 'Other path…']);
    page.press('1');
    await page.settled();
    page.clickLink(MAGNET_103);
    await page.settled();
    expect(page.panel()?.choices).toEqual(['movies', 'tv', 'Other path…']);
    page.press('3');
    await page.settled();

    expect(page.sent).toEqual([chose(URL_103, action('cross-seed')), chose(MAGNET_103, action('other-path'))]);
  });

  test('with one target, the click adds at once, also when the menu has actions', async () => {
    const page = await checkedPage({ clickChoices: [action('cross-seed'), ...adds('movies')] });

    page.clickLink(URL_103);
    await page.settled();

    expect(page.panel()).toBeNull();
    expect(page.sent).toEqual([chose(URL_103, adds('movies')[0]!)]);
  });

  test('a second click while the first runs adds once', async () => {
    const page = await checkedPage();

    expect(page.clickLink(URL_103)).toBe(true);
    expect(page.clickLink(URL_103)).toBe(true);
    await page.settled();

    expect(page.sent).toEqual([chose(URL_103, adds('movies')[0]!)]);
  });

  test('a click before the row\'s check answers waits for it, then does what its badge does', async () => {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    const page = load('numbered-list.html', 'https://list.test/torrents', { ...answers, held });

    expect(page.clickLink('https://list.test/torrents/download/102')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.panel()?.text).toBe('Checking with qui…');
    answer();
    await page.settled();

    expect(page.panel()).toBeNull();
    expect(page.sent.filter((r) => !r.type.startsWith('check-'))).toEqual([
      { type: 'open-cross-seed-from-page', linkUrl: 'https://list.test/torrents/download/102', instanceId: '1' },
    ]);
  });
});

describe('a numbered list without magnets', () => {
  const OTHER = 'Other.Show.S02.720p.HDTV.x264-GRP';
  const BIG = 'Big.Show.S03.1080p.WEB-DL.DDP5.1.H.264-GRP';
  const pack: ReleaseCheck = {
    badge: { kind: 'episodes', instanceId: '2', instanceName: 'nas', held: 8, total: 10, belowThreshold: false },
    refused: false,
  };

  test('a season pack below the threshold of qui gets an outlined episode count', async () => {
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', {
      names: { [BIG]: { ...pack, badge: { kind: 'episodes', instanceId: '2', instanceName: 'nas', held: 5, total: 10, belowThreshold: true } } },
    });
    await page.check.ready;
    await page.settled();

    expect(page.badges()).toEqual([{
      row: '202',
      label: '5/10 episodes in qui',
      title: 'nas holds 5 episodes of this season pack, fewer than qui needs to assemble it on its own. Click to pick episodes and assemble it anyway',
      tone: 'partial',
      after: BIG,
    }]);
  });

  test('reads names from the details links and sizes from the rows', async () => {
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', {
      names: { [OTHER]: release(OTHER, false), [BIG]: pack },
    });
    await page.check.ready;
    await page.settled();

    expect(page.sent).toEqual([
      sourceCheck('list.test:201', 'list.test:202', 'list.test:203'),
      { type: 'check-release', name: OTHER, size: { bytes: Math.round(9.8 * GiB), margin: Math.floor(0.05 * GiB) } },
      { type: 'check-release', name: BIG, size: { bytes: 30 * GiB, margin: GiB / 2 } },
      { type: 'check-release', name: 'Nobody.Has.This.2019.1080p.BluRay.x264-NONE', size: { bytes: 8 * GiB, margin: GiB / 2 } },
    ]);
    expect(page.badges()).toEqual([
      { row: '201', label: 'qui has this release', title: `seedbox: ${OTHER} (still downloading)`, tone: 'pending', after: OTHER },
      { row: '202', label: '8/10 episodes in qui', title: 'nas holds 8 episodes of this season pack', tone: 'ready', after: BIG },
    ]);
    expectOnlyAllowedRequests(page.requests);
  });

  test('the badge shows a few characters, and its hover text says the rest', async () => {
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', {
      names: { [OTHER]: release(OTHER, true), [BIG]: pack },
    });
    await page.check.ready;
    await page.settled();

    const buttons = [...page.document.querySelectorAll('[data-qui-badge]')].map((host) => badgeRoot(host)!.querySelector('button')!);
    expect(buttons.map((b) => [b.textContent, b.title])).toEqual([
      ['qui ✓', `qui has this release. seedbox: ${OTHER}`],
      ['qui 8/10', '8/10 episodes in qui. nas holds 8 episodes of this season pack'],
    ]);
  });

  test('a torrent in qui whose comment names this row is this exact torrent: blue, with no name check', async () => {
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', {
      names: { [BIG]: pack },
      sources: { 'list.test:201': have('f00d', OTHER) },
    });
    await page.check.ready;
    await page.settled();

    expect(page.sent.map((r) => r.name ?? r.type)).toEqual(['check-sources', BIG, 'Nobody.Has.This.2019.1080p.BluRay.x264-NONE']);
    expect(page.badges().map((b) => [b.row, b.label, b.tone, b.after])).toEqual([
      ['201', 'You have this torrent', 'have', OTHER],
      ['202', '8/10 episodes in qui', 'ready', BIG],
    ]);
    page.sent.length = 0;
    page.click('201');
    expect(page.sent).toEqual([{ type: 'open-torrent-in-qui', instanceId: '1', hash: 'f00d', name: OTHER }]);
    expect(page.ticks).toEqual([]);
  });

  test('a grey badge turns green once the download finishes', async () => {
    const names: Record<string, ReleaseCheck> = { [OTHER]: release(OTHER, false) };
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', { names });
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;
    names[OTHER] = release(OTHER, true);

    page.ticks[0]!();
    await page.settled();

    expect(page.sent).toEqual([
      { type: 'check-sources', sources: ['list.test:201'], fresh: true },
      { type: 'check-release', name: OTHER, size: { bytes: Math.round(9.8 * GiB), margin: Math.floor(0.05 * GiB) }, fresh: true },
    ]);
    expect(page.badges()).toMatchObject([{ row: '201', tone: 'ready' }]);
    page.ticks[0]!();
    expect(page.ticks).toEqual([]);
  });

  test('after the user adds a torrent without a magnet, the row waits for its exact match', async () => {
    const sources: Record<string, PageBadge> = {};
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', { names: { [BIG]: pack }, sources });
    await page.check.ready;
    await page.settled();

    page.check.recheckLink('https://list.test/torrents/download/202');
    await page.settled();
    expect(page.badges()).toMatchObject([{ row: '202', label: '8/10 episodes in qui' }]);

    sources['list.test:202'] = have('beef', BIG);
    page.ticks[0]!();
    await page.settled();

    expect(page.badges()).toMatchObject([{ row: '202', label: 'You have this torrent' }]);
    page.ticks[0]!();
    expect(page.ticks).toEqual([]);
  });

  test('right after an add, the row asks qui for an up-to-date list, shows grey while it downloads, and blue once done', async () => {
    const sources: Record<string, PageBadge> = {};
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', { sources });
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    page.check.recheckLink('https://list.test/torrents/download/203');
    await page.settled();
    expect(page.badges()).toEqual([]);

    sources['list.test:203'] = { kind: 'have-torrent', instanceId: '1', instanceName: 'seedbox', hash: 'beef', torrentName: 'Nobody.Has.This.2019.1080p.BluRay.x264-NONE', ready: false };
    page.ticks[0]!();
    await page.settled();
    expect(page.badges()).toMatchObject([{ row: '203', label: 'You have this torrent', tone: 'pending' }]);
    expect(page.sent.filter((r) => r.type === 'check-sources')).toEqual([
      { type: 'check-sources', sources: ['list.test:203'], fresh: true },
      { type: 'check-sources', sources: ['list.test:203'], fresh: true },
    ]);

    sources['list.test:203'] = have('beef', 'Nobody.Has.This.2019.1080p.BluRay.x264-NONE');
    page.ticks[0]!();
    await page.settled();
    expect(page.badges()).toMatchObject([{ row: '203', tone: 'have' }]);
    expect(page.sent.at(-1)).toEqual({ type: 'check-sources', sources: ['list.test:203'], fresh: true });
    page.ticks[0]!();
    expect(page.ticks).toEqual([]);
  });

  test('a row added from the page turns blue once its download finishes, also when nothing else makes qui refresh its copy', async () => {
    const sources: Record<string, PageBadge> = {};
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', { sources, quiCopy: {} });
    await page.check.ready;
    await page.settled();
    const tick = async () => {
      page.ticks[0]?.();
      await page.settled();
    };

    page.check.recheckLink('https://list.test/torrents/download/203');
    await page.settled();
    sources['list.test:203'] = { kind: 'have-torrent', instanceId: '1', instanceName: 'seedbox', hash: 'beef', torrentName: 'Nobody.Has.This.2019.1080p.BluRay.x264-NONE', ready: false };
    for (let i = 0; i < 3; i++) await tick();
    expect(page.badges()).toMatchObject([{ row: '203', tone: 'pending' }]);

    sources['list.test:203'] = have('beef', 'Nobody.Has.This.2019.1080p.BluRay.x264-NONE');
    for (let i = 0; i < 2; i++) await tick();
    expect(page.badges()).toMatchObject([{ row: '203', tone: 'have' }]);
  });

  test('a refused name check shows in the summary of the page', async () => {
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', {
      names: { [OTHER]: { badge: { kind: 'none' }, refused: true } },
    });

    expect(await page.check.ready).toMatchObject({ refused: true });
  });

  test('name checks still waiting their turn are not sent once qui refuses them', async () => {
    const names = Array.from({ length: 9 }, (_, i) => `Show.Number.${i + 1}.S01.1080p.WEB-DL.DDP5.1.H.264-GRP`);
    const rows = names.map((name, i) => `<tr class="torrent-search--list__row" data-torrent-id="${301 + i}">
      <td class="torrent-search--list__overview"><div><a class="torrent-search--list__name" href="https://list.test/torrents/${301 + i}">${name}</a></div></td>
      <td class="torrent-search--list__buttons"><a class="form__standard-icon-button" href="https://list.test/torrents/download/${301 + i}" title="Download">DL</a></td>
      <td class="torrent-search--list__size"><span>9.8 GiB</span></td>
    </tr>`).join('');
    const refused: ReleaseCheck = { badge: { kind: 'none' }, refused: true };
    const page = load(`<!DOCTYPE html><html><body><table class="data-table torrent-search--list__table"><tbody>${rows}</tbody></table></body></html>`,
      'https://list.test/torrents', { names: Object.fromEntries(names.map((name) => [name, refused])) });

    expect(await page.check.ready).toMatchObject({ refused: true });
    await page.settled();

    expect(page.sent.filter((r) => r.type === 'check-release').length).toBeLessThan(names.length);
  });

  test('name checks waiting their turn are not sent for rows that left the page', async () => {
    const names = Array.from({ length: 9 }, (_, i) => `Show.Number.${i + 1}.S01.1080p.WEB-DL.DDP5.1.H.264-GRP`);
    const rows = names.map((name, i) => `<tr class="torrent-search--list__row" data-torrent-id="${301 + i}">
      <td class="torrent-search--list__overview"><div><a class="torrent-search--list__name" href="https://list.test/torrents/${301 + i}">${name}</a></div></td>
      <td class="torrent-search--list__buttons"><a class="form__standard-icon-button" href="https://list.test/torrents/download/${301 + i}" title="Download">DL</a></td>
      <td class="torrent-search--list__size"><span>9.8 GiB</span></td>
    </tr>`).join('');
    let letGo = () => {};
    const namesHeld = new Promise<void>((resolve) => { letGo = resolve; });
    const page = load(`<!DOCTYPE html><html><body><table class="data-table torrent-search--list__table"><tbody>${rows}</tbody></table></body></html>`,
      'https://list.test/torrents', { namesHeld });
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    const asked = page.sent.filter((r) => r.type === 'check-release').map((r) => r.name);
    expect(asked.length).toBeLessThan(names.length);

    const left = names.filter((n) => !asked.includes(n))
      .map((name) => page.document.querySelector(`a[href$="/torrents/${301 + names.indexOf(name)}"]`)!.closest('tr')!);
    const body = left[0]!.parentElement!;
    for (const row of left) row.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    letGo();
    await page.check.ready;
    await page.settled();

    expect(page.sent.filter((r) => r.type === 'check-release').map((r) => r.name)).toEqual(asked);

    body.append(left[0]!);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await page.settled();

    expect(page.sent.filter((r) => r.type === 'check-release').map((r) => r.name)).toEqual([...asked, names[asked.length]]);
  });

  test('a name selector overrides the guessed name', async () => {
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', {}, '.torrent-search--list__uploader a');
    await page.check.ready;
    await page.settled();

    expect(page.sent.filter((r) => r.type === 'check-release').map((r) => r.name)).toEqual(['bob', 'bob', 'bob']);
  });

  test('picking a release name finds the name in every row, and a click that the page\'s own script makes picks nothing', async () => {
    const page = load('numbered-list-no-magnets.html', 'https://list.test/torrents', {}, '.torrent-search--list__uploader a');
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    const picked = page.check.pick();
    expect(page.clickOn('tr[data-torrent-id="203"] .torrent-search--list__uploader', false)).toBe(false);
    page.clickOn('tr[data-torrent-id="202"] .torrent-search--list__name');
    expect(await picked).toEqual({
      ok: true,
      selector: 'td.torrent-search--list__overview > div > a.torrent-search--list__name',
    });
    await page.settled();

    expect(page.sent.map((r) => r.name)).toEqual([OTHER, BIG, 'Nobody.Has.This.2019.1080p.BluRay.x264-NONE']);
  });
});

describe('a numbered list with no download links', () => {
  test('names each row from its details link, and a click opens the torrent in qui', async () => {
    const page = load('numbered-details-only.html', 'https://list.test/users/me/active', {
      names: { [SHOW]: release(SHOW, true) },
    });
    await page.check.ready;
    await page.settled();

    expect(page.sent).toEqual([
      { type: 'check-release', name: SHOW, size: { bytes: Math.round(1.43 * GiB), margin: Math.floor(0.005 * GiB) } },
      { type: 'check-release', name: 'Nobody.Has.This.2019.1080p.BluRay.x264-NONE', size: { bytes: 8 * GiB, margin: GiB / 2 } },
    ]);
    expect(page.badges().map((b) => [b.row, b.after])).toEqual([['301', SHOW]]);

    page.sent.length = 0;
    page.click('301');
    expect(page.sent).toEqual([{ type: 'open-torrent-in-qui', instanceId: '1', hash: 'f00d', name: SHOW }]);
  });
});

describe('a list whose name links are laid out as boxes', () => {
  test('puts the badge inside the name, after its text, so it stays on the name line', async () => {
    const page = load('numbered-flex-names.html', 'https://list.test/torrents/similar/1', {
      sources: { 'list.test:401': have('beef', 'Some.Film.2026.720p.AMZN.WEB-DL.DDP5.1.H.264-GRP') },
    });
    await page.check.ready;
    await page.settled();

    const host = page.document.querySelector('[data-qui-badge]')!;
    expect(host.parentElement?.localName).toBe('a');
    expect(host.previousSibling?.textContent).toBe('Some.Film.2026.720p.AMZN.WEB-DL.DDP5.1.H.264-GRP');
  });
});

describe('a list that floats the spans of its rows', () => {
  test('puts the badge after the row\'s details link, and the page\'s styles cannot move it', async () => {
    const page = load('album-top-list.html', 'https://album.test/top10.php', {
      sources: { 'album.test:7001': have('beef', 'Some.Show.S02E06.1080p.WEB-DL-GRP') },
    });
    await page.check.ready;
    await page.settled();

    const host = page.document.querySelector('[data-qui-badge]')!;
    expect(host.previousElementSibling?.textContent).toBe('S02E06');
    expect(page.window.getComputedStyle(host as never).float).not.toBe('right');
    expect(page.window.getComputedStyle(host as never).display).toBe('inline');
  });
});

describe('the page of one torrent', () => {
  test('names the torrent from its heading and size label, and puts the badge after the download link', async () => {
    const page = load('numbered-torrent-page.html', 'https://list.test/torrents/301', {
      names: { [SHOW]: release(SHOW, true) },
    });
    const summary = await page.check.ready;
    await page.settled();

    expect(summary).toMatchObject({ rows: 1, badges: 1 });
    expect(page.sent).toEqual([
      sourceCheck('list.test:301'),
      { type: 'check-release', name: SHOW, size: { bytes: Math.round(1.43 * GiB), margin: Math.floor(0.005 * GiB) } },
    ]);
    const host = page.document.querySelector('#download [data-qui-badge]');
    expect(host?.previousElementSibling?.textContent).toBe('Download');
  });

  test('keeps its badge when the page rebuilds the download row', async () => {
    const page = load('numbered-torrent-page.html', 'https://list.test/torrents/301', {
      names: { [SHOW]: release(SHOW, true) },
    });
    await page.check.ready;
    await page.settled();

    const old = page.document.querySelector('#download')!;
    const rebuilt = page.document.createElement('li');
    rebuilt.id = 'download';
    rebuilt.innerHTML = '<a href="https://list.test/torrents/download/301">Download</a>';
    old.replaceWith(rebuilt);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await page.settled();

    expect(page.document.querySelectorAll('#download [data-qui-badge]')).toHaveLength(1);
  });
});

describe('a list whose rows show a format line under the page title', () => {
  const DV = 'Some Film 2025 H.265 MKV WEB-DL 2160p Atmos DV AMZN-GRP';
  const REPACK = 'Some Film 2025 REPACK H.264 MKV WEB-DL 1080p AMZN-GRP';

  test('builds each name from the page title, the tags in the address, and the format line', async () => {
    const page = load('format-line.html', 'https://format.test/library/title/some-film.77', {
      names: { [DV]: release(DV, true) },
    });
    await page.check.ready;
    await page.settled();

    expect(page.sent).toEqual([
      sourceCheck('format.test:501', 'format.test:502'),
      { type: 'check-release', name: DV, size: { bytes: Math.round(25.05 * GiB), margin: Math.floor(0.005 * GiB) } },
      { type: 'check-release', name: REPACK, size: { bytes: Math.round(9.5 * GiB), margin: Math.floor(0.005 * GiB) } },
    ]);
    expect(page.badges()).toMatchObject([{ row: 'resulttorrent501', label: 'qui has this release' }]);
    expectOnlyAllowedRequests(page.requests);
  });

  test('after the page moves to another title in place, names use the new title', async () => {
    const page = load('format-line.html', 'https://format.test/library/title/some-film.77', {});
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    page.window.history.pushState({}, '', '/library/title/other-film.78');
    page.document.querySelector('h1 a')!.textContent = 'Other Film';
    const table = page.document.querySelector('table')!;
    table.innerHTML = table.innerHTML.replace(/<qui-badge[^>]*><\/qui-badge>/g, '').replaceAll('some-film', 'other-film').replaceAll('.50', '.60');
    await page.settled();

    expect(page.sent.map((r) => r.name ?? r.type)).toEqual([
      'check-sources',
      'Other Film 2025 H.265 MKV WEB-DL 2160p Atmos DV AMZN-GRP',
      'Other Film 2025 REPACK H.264 MKV WEB-DL 1080p AMZN-GRP',
    ]);
  });

  test('a pick of the format line keeps building the name', async () => {
    const page = load('format-line.html', 'https://format.test/library/title/some-film.77', {});
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    const picked = page.check.pick();
    page.clickOn('#resulttorrent502 .text-compact');
    expect(await picked).toMatchObject({ ok: true });
    await page.settled();

    expect(page.sent.map((r) => r.name)).toEqual([DV, REPACK]);
  });
});

describe('a season page whose rows carry magnets', () => {
  const PACK = 'Some.Show.S01.1080p.WEB-DL.DDP5.1.H.264-GRP';

  test('names each torrent from its magnet, with the exact size, and fetches no file list', async () => {
    const page = load('album-magnets.html', 'https://album.test/torrents.php?id=77', {
      names: { [PACK]: { badge: { kind: 'episodes', instanceId: '1', instanceName: 'seedbox', held: 3, total: 8, belowThreshold: true }, refused: false } },
    });
    await page.check.ready;
    await page.settled();

    expect(page.requests.filter((r) => FILE_LIST.test(r))).toEqual([]);
    expect(page.sent).toEqual([
      { type: 'check-hashes', hashes: ['1111111111111111111111111111111111111111', '2222222222222222222222222222222222222222'] },
      { type: 'check-release', name: PACK, size: { bytes: 25177616361, margin: 0 } },
      { type: 'check-release', name: 'Some.Show.S01.720p.WEB-DL.DDP5.1.H.264-GRP', size: { bytes: 10598575518, margin: 0 } },
    ]);
    expect(page.badges()).toMatchObject([{ row: 'torrent2001', label: '3/8 episodes in qui', tone: 'partial' }]);
    expectOnlyAllowedRequests(page.requests);
  });
});

describe('an album page with file lists', () => {
  const FOLDER = 'Nils Frahm - Room for the Elephant (2026) [WEB FLAC]';

  test('names each torrent from its file list, and skips torrents whose file list cannot be read', async () => {
    const page = load('album.html', 'https://album.test/torrents.php?id=55', {
      fileLists: { 1001: samplePage('filelist-1001.html'), 1002: samplePage('filelist-1002.html') },
      names: { [FOLDER]: release(FOLDER, true) },
    });
    await page.check.ready;
    await page.settled();

    expect(page.requests.filter((r) => FILE_LIST.test(r))).toEqual([
      'https://album.test/torrents.php?action=filelist&id=1001',
      'https://album.test/torrents.php?action=filelist&id=1002',
      'https://album.test/torrents.php?action=filelist&id=1003',
    ]);
    expect(page.sent).toEqual([
      sourceCheck('album.test:1001', 'album.test:1002', 'album.test:1003'),
      { type: 'check-release', name: FOLDER, size: { bytes: Math.round(412.73 * MiB), margin: Math.floor(0.005 * MiB) } },
    ]);
    expect(page.badges()).toMatchObject([{ row: 'torrent1001', label: 'qui has this release', tone: 'ready' }]);
    expectOnlyAllowedRequests(page.requests);
  });

  const fileLists = () => page.requests.filter((r) => FILE_LIST.test(r));
  let page: ReturnType<typeof load>;

  test('stops fetching file lists after an answer that is not a file list', async () => {
    const list = samplePage('filelist-1001.html');
    for (const answers of <Answers[]>[
      { fileLists: { 1002: list, 1003: list } },
      { fileLists: { 1001: '<html><body><form action="login.php"></form></body></html>', 1002: list, 1003: list } },
      { fileLists: { 1001: list, 1002: list, 1003: list }, fileListsUnreachable: true },
    ]) {
      page = load('album.html', 'https://album.test/torrents.php?id=55', answers);
      await page.check.ready;
      await page.settled();

      expect(fileLists()).toEqual(['https://album.test/torrents.php?action=filelist&id=1001']);
    }
  });

  test('fetches at most 20 file lists on a page, one at a time, with a pause before each after the first', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => `<tr id="torrent${3001 + i}"><td>
      <span>[ <a href="torrents.php?action=download&amp;id=${3001 + i}">DL</a> ]</span> &raquo; <a href="#">FLAC / Lossless / WEB</a>
      </td><td>412.73 MB</td></tr>`).join('');
    const list = samplePage('filelist-1001.html');
    page = load(`<!DOCTYPE html><html><body><table>${rows}</table></body></html>`, 'https://album.test/torrents.php?id=55', {
      fileLists: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [3001 + i, list])),
    });
    await page.check.ready;
    await page.settled();

    expect(fileLists()).toHaveLength(20);
    expect(page.waitsBeforeFileList).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  test('fetches no file list when qui refuses name checks or no instance is enabled', async () => {
    for (const nameChecks of ['refused', 'no-instances'] as const) {
      page = load('album.html', 'https://album.test/torrents.php?id=55', {
        fileLists: { 1001: samplePage('filelist-1001.html') },
        nameChecks,
      });

      expect(await page.check.ready).toMatchObject({ refused: nameChecks === 'refused' });
      await page.settled();
      expect(fileLists()).toEqual([]);
      expect(page.sent.map((r) => r.type)).toEqual(['check-sources']);
    }
  });

  test('a refused name check stops the file lists still waiting', async () => {
    page = load('album.html', 'https://album.test/torrents.php?id=55', {
      fileLists: { 1001: samplePage('filelist-1001.html'), 1002: samplePage('filelist-1002.html'), 1003: samplePage('filelist-1001.html') },
      names: { [FOLDER]: { badge: { kind: 'none' }, refused: true } },
    });

    expect(await page.check.ready).toMatchObject({ refused: true });
    await page.settled();
    expect(fileLists()).toEqual(['https://album.test/torrents.php?action=filelist&id=1001']);
  });

  test('stop ends the file lists still waiting', async () => {
    page = load('album.html', 'https://album.test/torrents.php?id=55', {
      fileLists: { 1001: samplePage('filelist-1001.html'), 1002: samplePage('filelist-1002.html'), 1003: samplePage('filelist-1001.html') },
      onFileList: () => page.check.stop(),
    });
    await page.check.ready;
    await page.settled();

    expect(fileLists()).toEqual(['https://album.test/torrents.php?action=filelist&id=1001']);
  });

  test('reads a file list that is already on the page, and fetches only the others', async () => {
    const page = load('album-inline-files.html', 'https://album.test/torrents.php?id=55', {
      fileLists: { 1002: samplePage('filelist-1002.html') },
      names: { [FOLDER]: release(FOLDER, true) },
    });
    await page.check.ready;
    await page.settled();

    expect(page.requests.filter((r) => FILE_LIST.test(r))).toEqual([
      'https://album.test/torrents.php?action=filelist&id=1002',
      'https://album.test/torrents.php?action=filelist&id=1003',
    ]);
    expect(page.sent.map((r) => r.name)).toContain(FOLDER);
    expect(page.badges()).toMatchObject([{ row: 'torrent1001', label: 'qui has this release', tone: 'ready' }]);
    expectOnlyAllowedRequests(page.requests);
  });

  test('uses the release name and the byte size that a row states, and fetches no file list', async () => {
    const STATED = 'Some.Film.1979.1080p.BluRay.x264-GRP';
    const page = load('album-stated-names.html', 'https://album.test/torrents.php?id=60', {
      names: { [STATED]: release(STATED, true) },
    });
    await page.check.ready;
    await page.settled();

    expect(page.sent).toEqual([
      sourceCheck('album.test:601', 'album.test:602'),
      { type: 'check-release', name: STATED, size: { bytes: 9876543210, margin: 0 } },
      { type: 'check-release', name: 'Some.Film.1979.720p.BluRay.x264-OTHER', size: { bytes: Math.round(4.5 * GiB), margin: Math.floor(0.005 * GiB) } },
    ]);
    expect(page.badges()).toMatchObject([{ row: 'row601', label: 'qui has this release', after: 'x264 / MKV / Blu-ray / 1080p / GRP' }]);
    expect(page.requests.filter((r) => FILE_LIST.test(r))).toEqual([]);
    expectOnlyAllowedRequests(page.requests);
  });

  test('a badge click opens the picker for the row\'s download link', async () => {
    const page = load('album.html', 'https://album.test/torrents.php?id=55', {
      fileLists: { 1001: samplePage('filelist-1001.html') },
      names: { [FOLDER]: release(FOLDER, true) },
    });
    await page.check.ready;
    await page.settled();
    page.sent.length = 0;

    page.click('torrent1001');

    expect(page.sent).toEqual([{
      type: 'open-cross-seed-from-page',
      linkUrl: 'https://album.test/torrents.php?action=download&id=1001&torrent_pass=0123abcd',
      instanceId: '1',
    }]);
  });
});

describe('a list of torrents whose rows show no release name', () => {
  test('checks each row by its download link alone, with no name check and no file list', async () => {
    const page = load('album-browse.html', 'https://album.test/torrents.php?searchstr=nils', {
      sources: { 'album.test:1002': have('beef', 'Nils Frahm - Room for the Elephant (2026) [WEB MP3]') },
    });
    expect(await page.check.ready).toEqual({ rows: 2, checked: 2, badges: 1, refused: false });
    await page.settled();

    expect(page.sent).toEqual([sourceCheck('album.test:1001', 'album.test:1002')]);
    expect(page.requests).toEqual(['background: check-sources']);
    expect(page.badges()).toMatchObject([{ label: 'You have this torrent', after: 'MP3 / 320 / WEB' }]);
  });
});

describe('a page that moves in place from a list to an album page', () => {
  test('fetches the file lists of the album page', async () => {
    const page = load('album-browse.html', 'https://album.test/torrents.php?searchstr=nils', {
      fileLists: { 1001: samplePage('filelist-1001.html') },
    });
    await page.check.ready;
    await page.settled();

    page.window.history.pushState({}, '', '/torrents.php?id=55');
    page.document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(samplePage('album.html'))![1]!;
    await page.settled();

    expect(page.requests.filter((r) => FILE_LIST.test(r))[0]).toBe('https://album.test/torrents.php?action=filelist&id=1001');
  });
});

describe('nameSelectorFor', () => {
  test('finds no selector for an element outside the row', () => {
    const window = new Window({ url: 'https://list.test/torrents' });
    window.document.write(samplePage('numbered-list.html'));
    const document = window.document as unknown as Document;
    const rows = [...document.querySelectorAll('tbody tr')];

    expect(nameSelectorFor(rows[0]!, document.querySelector('nav a')!, rows)).toBeNull();
  });
});
