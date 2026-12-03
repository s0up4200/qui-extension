import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'puppeteer-core';
import { BROWSERS, launch, type BrowserName, type ExtensionBrowser } from './browsers';
import { INSTANCE, startFakeQui, startFakeSite, type FakeQui, type FakeSite, type Held } from './fakes';

declare const chrome: typeof import('wxt/browser').browser;

const ROOT = path.resolve(import.meta.dir, '..');
const API_KEY = 'rig-api-key';
const SHOW = 'Some.Show.S01.1080p.WEB-DL.DDP5.1.H.264-GRP';
const SHOW_HASH = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a';
const MOVIE = 'That.Movie.2025.2160p.UHD.BluRay.REMUX.HDR.HEVC.TrueHD.7.1-FRAMESTOR';
const UNSEEN = 'Unseen.Film.2024.1080p.WEB-DL.DDP5.1.H.264-NOGRP';
const UNSEEN_MAGNET = 'magnet:?xt=urn:btih:3333333333333333333333333333333333333333';
const OTHER = 'Other.Release.2023.1080p.BluRay.x264-GRP';
const POSTED = 'Screens';
const HELD: Held = {
  byHash: [{ hash: SHOW_HASH, name: SHOW }],
  bySource: [{ id: '104', hash: '4'.repeat(40), name: OTHER }],
  byName: [{ hash: '2'.repeat(40), name: MOVIE }],
};
const HELD_ROWS = ['row-101', 'row-102', 'row-104'];
const BADGE = '[data-qui-badge]';
const CHOOSER = `qui-panel${BADGE}`;
const WAIT_MS = 8_000;
const POLL_MS = 100;
const SETTLE_MS = 700;

interface SiteSettings {
  automatic: boolean;
  clickTargets: { instanceId: string; category: string }[];
}

interface Result {
  browser: BrowserName;
  name: string;
  ok: boolean;
  detail: string;
}

type Check = (name: string, read: () => unknown, expected: unknown, options?: { settled?: boolean }) => Promise<void>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function checker(browser: BrowserName, results: Result[]): Check {
  return async (name, read, expected, { settled = false } = {}) => {
    const wanted = JSON.stringify(expected);
    const deadline = Date.now() + (settled ? 0 : WAIT_MS);
    if (settled) await sleep(SETTLE_MS);
    let got = JSON.stringify(await read());
    while (got !== wanted && Date.now() < deadline) {
      await sleep(POLL_MS);
      got = JSON.stringify(await read());
    }
    const ok = got === wanted;
    results.push({ browser, name, ok, detail: ok ? '' : `expected ${wanted}, got ${got}` });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${browser.padEnd(7)} ${name}${ok ? '' : `\n     expected ${wanted}\n     got      ${got}`}`);
  };
}

async function ask(extensionPage: Page, request: { type: string; [key: string]: unknown }): Promise<unknown> {
  const response = await extensionPage.evaluate((r) => chrome.runtime.sendMessage(r), request) as { success: boolean; data?: unknown; error?: string };
  if (!response?.success) throw new Error(`${request.type} failed: ${response?.error ?? 'no answer'}`);
  return response.data;
}

async function stored(extensionPage: Page, key: string): Promise<unknown> {
  return extensionPage.evaluate(async (k) => (await chrome.storage.local.get(k))[k] ?? null, key);
}

function badgeRows(site: Page): Promise<string[]> {
  return site.evaluate((badge) => [...document.querySelectorAll('tr')].filter((row) => row.querySelector(badge)).map((row) => row.id), BADGE);
}

async function watchClicks(site: Page): Promise<void> {
  await site.evaluate(() => {
    const seen: string[] = [];
    const left: string[] = [];
    Object.assign(window, { rigClicks: { seen, left } });
    const linkId = (event: Event) => (event.target as Element).closest?.('a')?.id;
    window.addEventListener('click', (event) => {
      const id = linkId(event);
      if (id) seen.push(id);
    }, true);
    window.addEventListener('click', (event) => {
      const id = linkId(event);
      if (!id || event.defaultPrevented) return;
      left.push(id);
      event.preventDefault();
    });
  });
}

function pageText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText);
}

function actions(front: (page: Page) => Promise<void>) {
  async function reload(site: Page): Promise<void> {
    await front(site);
    await site.reload({ waitUntil: 'load' });
    await watchClicks(site);
  }

  async function clickLink(site: Page, id: string, modifier?: 'Control'): Promise<'caught' | 'left to the browser' | 'no click'> {
    await site.evaluate(() => {
      const { seen, left } = (window as unknown as { rigClicks: { seen: string[]; left: string[] } }).rigClicks;
      seen.length = 0;
      left.length = 0;
    });
    await front(site);
    if (modifier) await site.keyboard.down(modifier);
    await site.click(`#${id}`);
    if (modifier) await site.keyboard.up(modifier);
    await sleep(300);
    const { seen, left } = await site.evaluate(() => (window as unknown as { rigClicks: { seen: string[]; left: string[] } }).rigClicks);
    if (!seen.includes(id)) return 'no click';
    return left.includes(id) ? 'left to the browser' : 'caught';
  }

  async function click(page: Page, selector: string): Promise<void> {
    await front(page);
    await page.click(selector);
  }

  async function clickText(page: Page, selector: string, text: string): Promise<void> {
    const marked = await page.evaluate((sel, wanted) => {
      const found = [...document.querySelectorAll(sel)]
        .find((element) => [element, element.firstElementChild].some((part) => part?.textContent?.trim() === wanted));
      found?.setAttribute('data-rig-target', wanted);
      return !!found;
    }, selector, text);
    if (!marked) throw new Error(`no ${selector} with the text "${text}"`);
    await click(page, `[data-rig-target="${text}"]`);
  }

  async function pickClickTarget(popup: Page, category: string): Promise<void> {
    const select = 'select[aria-label="Add a target for clicks"]';
    await popup.waitForSelector(select, { timeout: WAIT_MS });
    const value = await popup.evaluate((sel, wanted) => {
      const options = [...document.querySelectorAll<HTMLOptionElement>(`${sel} option`)];
      return options.find((option) => option.textContent === wanted)?.value;
    }, select, category);
    if (value === undefined) throw new Error(`the popup offers no click target "${category}"`);
    await front(popup);
    await popup.select(select, value);
  }

  return { reload, clickLink, click, clickText, pickClickTarget };
}

async function run(name: BrowserName, results: Result[], builds: string, shotsFolder: string | undefined): Promise<void> {
  const check = checker(name, results);
  let site: FakeSite | undefined;
  let qui: FakeQui | undefined;
  let browser: ExtensionBrowser | undefined;
  try {
    site = startFakeSite(path.join(ROOT, 'rig/pages'));
    qui = startFakeQui(API_KEY, HELD, () => site!.origin);
    const siteKey = 'http://127.0.0.1';
    const listUrl = `${site.origin}/torrents`;
    browser = await launch(name, builds, [siteKey]);
    console.log(`\n${name}: ${browser.version}`);
    const front = browser.front;
    const { reload, clickLink, click, clickText, pickClickTarget } = actions(front);
    const count = (route: string) => qui!.calls.filter((call) => call === route).length;
    const downloads = () => site!.hits.filter((hit) => hit.startsWith('/torrents/download/'));
    const siteSettings = async () => ((await stored(options, 'pageCheckSites')) as Record<string, SiteSettings> | null)?.[siteKey] ?? null;
    const clickTargets = async () => ((await siteSettings())?.clickTargets ?? []).map((target) => `${target.instanceId}/${target.category}`);
    const shot = async (page: Page, file: string) => {
      if (!shotsFolder) return;
      fs.mkdirSync(shotsFolder, { recursive: true });
      await page.screenshot({ path: path.join(shotsFolder, `${name}-${file}.png`) as `${string}.png` });
    };

    const options = await browser.extensionPage('options.html');
    const selectedTab = () => options.evaluate(() => document.querySelector('[role="tab"][aria-selected="true"]')?.firstElementChild?.textContent ?? '');
    await check('a fresh install has page checks off', () => stored(options, 'pageChecks'), null);
    await check('settings open on Server before a server is set', selectedTab, 'Server');

    await front(options);
    await options.type('input[placeholder="http://localhost:7476"]', qui.url);
    await options.type('input[placeholder="your-api-key"]', API_KEY);
    await clickText(options, 'button', 'Save');
    await check('Save reaches qui with the API key and caches its instance',
      async () => ((await stored(options, 'cachedData')) as { instances: { name: string }[] } | null)?.instances.map((i) => i.name) ?? [],
      [INSTANCE.name]);
    await check('qui refused no request', () => qui!.refused, 0);
    await shot(options, 'options-server');

    const list = await browser.webPage(listUrl);
    await watchClicks(list);
    const openPopup = () => browser!.extensionPage('popup.html', list);

    let popup = await openPopup();
    await check('while page checks are off, the popup shows no page controls',
      async () => (await pageText(popup)).includes('Check this page'), false, { settled: true });
    await popup.close();

    await clickText(options, '[role="tab"]', 'Page checks');
    await click(options, 'button[role="switch"]');
    await check('the switch in options turns page checks on',
      async () => ({ stored: await stored(options, 'pageChecks'), shown: await options.evaluate(() => document.querySelector('button[role="switch"]')?.getAttribute('aria-checked')) }),
      { stored: true, shown: 'true' });
    await shot(options, 'options-page-checks');
    await check('with page checks on, nothing is checked until the user asks',
      async () => ({ badges: await badgeRows(list), hashRequests: count(`POST /api/instances/${INSTANCE.id}/torrents/check-duplicates`) }),
      { badges: [], hashRequests: 0 }, { settled: true });

    popup = await openPopup();
    await clickText(popup, 'button', 'Check this page');
    await front(list);
    await check('"Check this page" reports the rows and the badges',
      async () => /Checked \d+ of \d+ torrent links\. \d+ (has|have) a badge\./.exec(await pageText(popup))?.[0] ?? '',
      'Checked 5 of 5 torrent links. 3 have a badge.');
    await check('rows that qui holds by hash, by torrent source, and by name get a badge, and the row qui lacks gets none',
      () => badgeRows(list), HELD_ROWS);
    await check('the check sends one hash request and one source request',
      () => [count(`POST /api/instances/${INSTANCE.id}/torrents/check-duplicates`), count(`GET /api/instances/${INSTANCE.id}/torrents`)], [1, 1]);
    await check('only the rows still without a badge get a name check', () => [...qui!.nameChecks].sort(), [MOVIE, POSTED, UNSEEN].sort());
    await check('the page check downloads no .torrent file', downloads, []);
    await check('the page cannot open a badge to read it',
      () => list.evaluate((badge) => [...document.querySelectorAll(badge)].every((host) => host.shadowRoot === null), BADGE), true);
    await shot(list, 'page-badges');
    await shot(popup, 'popup-checked');

    await check('a content script cannot read the API key from storage',
      () => options.evaluate(async (url) => {
        const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
        const [injection] = await chrome.scripting.executeScript({
          target: { tabId: tab!.id! },
          func: () => chrome.storage.local.get('apiKey').then((found) => (found.apiKey ? 'readable' : 'empty'), () => 'refused'),
        });
        return injection?.result;
      }, listUrl),
      name === 'chrome' ? 'refused' : 'readable');
    if (name === 'firefox') console.log('     known gap: Firefox has no storage access level, so the key is readable there');

    const kept = new Set(await browser.pages());
    await click(list, `#row-101 ${BADGE}`);
    await check('a click on a "you have this torrent" badge opens that torrent in qui',
      () => qui!.opened.some((opened) => opened.startsWith(`/instances/${INSTANCE.id}?`) && opened.includes(`torrent=${SHOW_HASH}`)), true);
    for (const page of await browser.pages()) if (!kept.has(page)) await page.close();

    await popup.evaluate(() => {
      const label = [...document.querySelectorAll('span')].find((span) => span.textContent === 'Check this site automatically')!;
      label.parentElement!.querySelector('[role="switch"]')!.setAttribute('data-rig-switch', 'automatic');
    });
    await click(popup, '[data-rig-switch="automatic"]');
    await check('the popup switch makes the site automatic', async () => (await siteSettings())?.automatic ?? false, true);
    await pickClickTarget(popup, 'tv');
    await front(list);
    await check('the popup saves a click target', clickTargets, [`${INSTANCE.id}/tv`]);
    await shot(popup, 'popup-automatic');

    await reload(list);
    await check('an automatic site is checked on load, with no popup', () => badgeRows(list), HELD_ROWS);

    await check('a plain click on a row\'s download link is caught', () => clickLink(list, 'dl-103'), 'caught', { settled: true });
    await check('that click sends the file to qui once, to the click target', () => qui!.adds,
      [{ instance: String(INSTANCE.id), category: 'tv', urls: '', file: true }]);
    await check('the file is fetched once, by that click', downloads, ['/torrents/download/103']);
    await check('a "Torrent Added" notice shows',
      () => options.evaluate(async () => Object.keys(await chrome.notifications.getAll()).some((id) => id.startsWith('Torrent Added'))), true);
    await check('a plain click on a row\'s magnet is caught', () => clickLink(list, 'magnet-103'), 'caught', { settled: true });
    await check('that click sends the magnet to qui',
      () => qui!.adds.slice(1).map((add) => ({ ...add, urls: add.urls.slice(0, UNSEEN_MAGNET.length) })),
      [{ instance: String(INSTANCE.id), category: 'tv', urls: UNSEEN_MAGNET, file: false }]);
    await check('a magnet that a member posted in a comment goes to the browser', () => clickLink(list, 'posted-magnet'), 'left to the browser', { settled: true });
    await check('a posted download link to another host goes to the browser', () => clickLink(list, 'posted-file'), 'left to the browser', { settled: true });
    await check('a Ctrl click on a download link goes to the browser', () => clickLink(list, 'dl-103', 'Control'), 'left to the browser', { settled: true });
    await check('those three clicks add nothing', () => qui!.adds.length, 2, { settled: true });

    const opened = qui.opened.length;
    await check('a click on the download link of a row with a badge is caught', () => clickLink(list, 'dl-101'), 'caught', { settled: true });
    await check('it does what the badge does, and adds nothing', () => ({ opened: qui!.opened.length - opened, adds: qui!.adds.length }), { opened: 1, adds: 2 });
    for (const page of await browser.pages()) if (!kept.has(page)) await page.close();

    await pickClickTarget(popup, 'movies');
    await check('the popup saves a second click target', clickTargets, [`${INSTANCE.id}/tv`, `${INSTANCE.id}/movies`]);
    await front(list);
    await check('with two targets, a click is caught', () => clickLink(list, 'dl-103'), 'caught', { settled: true });
    await check('and a chooser opens at the link', () => list.evaluate((chooser) => !!document.querySelector(chooser), CHOOSER), true);
    await shot(list, 'page-chooser');
    await list.keyboard.press('3');
    await check('key 3 picks the second target, after "Cross-seed in qui" and the first target', () => qui!.adds.at(-1)?.category ?? '', 'movies');
    await check('the chooser closes', () => list.evaluate((chooser) => !!document.querySelector(chooser), CHOOSER), false);

    await ask(options, { type: 'set-automatic-site', site: siteKey, on: false });
    await check('turning the site off removes the badges of its open page', () => badgeRows(list), []);
    await check('with the site off, a click goes to the browser', () => clickLink(list, 'dl-103'), 'left to the browser', { settled: true });
    await reload(list);
    await check('with the site off, a reload checks nothing', () => badgeRows(list), [], { settled: true });

    await ask(options, { type: 'set-automatic-site', site: siteKey, on: true });
    await reload(list);
    await check('the site turns on again', () => badgeRows(list), HELD_ROWS);
    await click(options, 'button[role="switch"]');
    await check('the switch in options turns page checks off', () => stored(options, 'pageChecks'), false);
    await check('that removes the badges of the open page and turns the site off',
      async () => ({ badges: await badgeRows(list), automatic: (await siteSettings())?.automatic ?? false }), { badges: [], automatic: false });
    const adds = qui.adds.length;
    await check('with page checks off, a click goes to the browser', () => clickLink(list, 'dl-103'), 'left to the browser', { settled: true });
    await check('and adds nothing', () => qui!.adds.length, adds, { settled: true });

    await click(options, 'button[role="switch"]');
    await check('the switch turns page checks on again, and the site stays off',
      async () => ({ on: await stored(options, 'pageChecks'), automatic: (await siteSettings())?.automatic ?? false }), { on: true, automatic: false });
    await reload(list);
    popup = await openPopup();
    await clickText(popup, 'button', 'Check this page');
    await front(list);
    await check('"Check this page" gives badges on a site that is not automatic', () => badgeRows(list), HELD_ROWS);
    await popup.close();
    await click(options, 'button[role="switch"]');
    await check('turning page checks off removes the badges of a page that was checked by hand', () => badgeRows(list), []);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (process.env.RIG_DEBUG && error instanceof Error) console.log(error.stack);
    results.push({ browser: name, name: 'the run finished', ok: false, detail });
    console.log(`FAIL ${name.padEnd(7)} the run stopped: ${detail}`);
    if (qui) console.log(`     qui calls: ${qui.calls.join(', ')}`);
    if (site) console.log(`     site hits: ${site.hits.join(', ')}`);
  } finally {
    await browser?.close().catch(() => {});
    qui?.stop();
    site?.stop();
  }
}

const USAGE = 'Usage: bun rig/field-test.ts [chrome] [firefox] [--shots <folder>] [--builds <folder>]';
const FOLDER_FLAGS = ['--shots', '--builds'];
const args = process.argv.slice(2);
const folders = new Map<string, string>();
const named: string[] = [];
for (let index = 0; index < args.length; index++) {
  const arg = args[index]!;
  if (!FOLDER_FLAGS.includes(arg)) {
    named.push(arg);
    continue;
  }
  const folder = args[++index];
  if (!folder) {
    console.error(`${arg} needs a folder. ${USAGE}`);
    process.exit(2);
  }
  folders.set(arg, path.resolve(folder));
}
const unknown = named.filter((arg) => !(BROWSERS as readonly string[]).includes(arg));
if (unknown.length) {
  console.error(`Unknown browser: ${unknown.join(', ')}. ${USAGE}`);
  process.exit(2);
}
const wanted = named.length ? BROWSERS.filter((browser) => named.includes(browser)) : BROWSERS;
const builds = folders.get('--builds') ?? path.join(ROOT, '.output');
const results: Result[] = [];
for (const browser of wanted) await run(browser, results, builds, folders.get('--shots'));
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed in ${wanted.join(' and ')}.`);
for (const failure of failed) console.log(`FAIL ${failure.browser}: ${failure.name} (${failure.detail})`);
process.exit(failed.length ? 1 : 0);
