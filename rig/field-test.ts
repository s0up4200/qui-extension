import fs from 'node:fs';
import path from 'node:path';
import { TimeoutError, type Page } from 'puppeteer-core';
import { BROWSERS, launch, type BrowserName, type ExtensionBrowser } from './browsers';
import { INSTANCE, startFakeQui, startFakeSite, type FakeQui, type FakeSite, type Held } from './fakes';
import { PAGE_CHECKS_NEED_A_SECRET_STORE } from '../lib/requests';
import { SECRETS_DATABASE, SECRETS_RECORD, SECRETS_TABLE } from '../lib/secret-store';

declare const chrome: typeof import('wxt/browser').browser;

const ROOT = path.resolve(import.meta.dir, '..');
const API_KEY = 'rig-api-key';
const OLD_PASSWORD = 'rig-password-of-the-released-version';
const REPLACED_KEY = 'rig-key-that-the-update-replaces';
const KEY_FIELD = 'input[placeholder="your-api-key"]';
const PASSWORD_FIELD = 'input[placeholder="proxy password"]';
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
  browser: string;
  name: string;
  ok: boolean;
  detail: string;
}

type Check = (name: string, read: () => unknown, expected: unknown, options?: { settled?: boolean }) => Promise<void>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function checker(browser: string, results: Result[]): Check {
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
  const response = await extensionPage.evaluate((r) => chrome.runtime.sendMessage(r), request) as { success: boolean; data?: unknown; error?: { message: string } };
  if (!response?.success) throw new Error(`${request.type} failed: ${response?.error?.message ?? 'no answer'}`);
  return response.data;
}

async function stored(extensionPage: Page, key: string): Promise<unknown> {
  return extensionPage.evaluate(async (k) => (await chrome.storage.local.get(k))[k] ?? null, key);
}

type Reach = 'readable' | 'refused' | 'nothing there';

interface ContentScriptReach {
  keyInStorage: Reach;
  addressInStorage: Reach;
  keyInSecretStore: Reach;
  secretsFromBackground: Reach;
}

function contentScriptReach(extensionPage: Page, url: string): Promise<ContentScriptReach> {
  return extensionPage.evaluate(async (pageUrl, database, table, record) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === pageUrl);
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab!.id! },
      args: [database, table, record],
      func: async (secretsDatabase: string, secretsTable: string, secretsRecord: string) => {
        type Answer = 'readable' | 'refused' | 'nothing there';
        const inStorage = (key: string): Promise<Answer> => chrome.storage.local.get(key)
          .then((found): Answer => (found[key] ? 'readable' : 'nothing there'), (): Answer => 'refused');
        const keyInSecretStore = new Promise<Answer>((resolve) => {
          let created = false;
          const opening = indexedDB.open(secretsDatabase);
          opening.onupgradeneeded = () => { created = true; };
          opening.onerror = () => resolve('refused');
          opening.onsuccess = () => {
            const opened = opening.result;
            const answer = (found: Answer) => {
              opened.close();
              if (created) indexedDB.deleteDatabase(secretsDatabase);
              resolve(found);
            };
            if (!opened.objectStoreNames.contains(secretsTable)) return answer('nothing there');
            const reading = opened.transaction(secretsTable).objectStore(secretsTable).get(secretsRecord);
            reading.onsuccess = () => answer(reading.result?.apiKey ? 'readable' : 'nothing there');
            reading.onerror = () => answer('refused');
          };
        });
        const secretsFromBackground = chrome.runtime.sendMessage({ type: 'read-secrets' })
          .then((response: { success?: boolean } | undefined): Answer => (response?.success ? 'readable' : 'refused'), (): Answer => 'refused');
        return {
          keyInStorage: await inStorage('apiKey'),
          addressInStorage: await inStorage('serverUrl'),
          keyInSecretStore: await keyInSecretStore,
          secretsFromBackground: await secretsFromBackground,
        };
      },
    });
    return injection!.result as ContentScriptReach;
  }, url, SECRETS_DATABASE, SECRETS_TABLE, SECRETS_RECORD);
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

function shooter(shotsFolder: string | undefined, run: string) {
  return async (page: Page, file: string): Promise<void> => {
    if (!shotsFolder) return;
    fs.mkdirSync(shotsFolder, { recursive: true });
    await page.screenshot({ path: path.join(shotsFolder, `${run}-${file}.png`) as `${string}.png` });
  };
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
    await using target = await page.waitForFunction(
      (sel, wanted) => [...document.querySelectorAll(sel)]
        .find((element) => [element, element.firstElementChild].some((part) => part?.textContent?.trim() === wanted))!,
      { polling: 'mutation', timeout: WAIT_MS }, selector, text,
    ).catch((error) => {
      if (error instanceof TimeoutError) throw new Error(`no ${selector} with the text "${text}"`, { cause: error });
      throw error;
    });
    await front(page);
    await target.click();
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
    const shot = shooter(shotsFolder, name);

    let options = await browser.extensionPage('options.html');
    const selectedTab = () => options.evaluate(() => document.querySelector('[role="tab"][aria-selected="true"]')?.firstElementChild?.textContent ?? '');
    await check('a fresh install has page checks off', () => stored(options, 'pageChecks'), null);
    await check('settings open on Server before a server is set', selectedTab, 'Server');

    await front(options);
    await options.type('input[placeholder="http://localhost:7476"]', qui.url);
    await options.type(KEY_FIELD, API_KEY);
    await clickText(options, 'button', 'Save');
    await check('Save reaches qui with the API key and caches its instance',
      async () => ((await stored(options, 'cachedData')) as { instances: { name: string }[] } | null)?.instances.map((i) => i.name) ?? [],
      [INSTANCE.name]);
    await check('qui refused no request', () => qui!.refused, 0);
    await shot(options, 'options-server');

    const list = await browser.webPage(listUrl);
    await watchClicks(list);
    const openPopup = () => browser!.extensionPage('popup.html', list);

    const popupConnection = async (shown: Page) => {
      const text = await pageText(shown);
      return { asksForSetup: text.includes('Set up your qui server'), listsTheInstance: text.includes(INSTANCE.name) };
    };
    const connected = { asksForSetup: false, listsTheInstance: true };
    const reachesQui = () => ask(options, { type: 'test-connection' }).then(() => 'qui answered', (error) => String(error));
    const fieldValue = (field: string) => options.evaluate((selector) => document.querySelector<HTMLInputElement>(selector)?.value ?? null, field);

    let popup = await openPopup();
    await check('after the save, the popup shows the connection as ready', () => popupConnection(popup), connected);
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

    const reach = () => contentScriptReach(options, listUrl);
    const keyFound = (found: Reach) => (found === 'readable' ? 'the key' : 'no key');
    await check('a content script cannot read the API key from storage', async () => keyFound((await reach()).keyInStorage), 'no key');
    await check('a content script finds no API key in the secret store', async () => keyFound((await reach()).keyInSecretStore), 'no key');
    await check('a content script cannot ask the background for the secrets', async () => (await reach()).secretsFromBackground, 'refused');
    await check('a content script reads the other settings only where the browser has no storage access level',
      async () => (await reach()).addressInStorage, name === 'chrome' ? 'refused' : 'readable');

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

    await browser.restart();
    options = await browser.extensionPage('options.html');
    await check('after a browser restart, settings open on Menu, because the connection is ready', selectedTab, 'Menu');
    await clickText(options, '[role="tab"]', 'Server');
    await check('the Server tab still shows the API key', () => fieldValue(KEY_FIELD), API_KEY);
    popup = await browser.extensionPage('popup.html');
    await check('the popup shows the connection as ready', () => popupConnection(popup), connected);
    await popup.close();
    await check('the background reaches qui with the key', reachesQui, 'qui answered');
    await browser.stopBackground();
    await check('after the background stops and starts again, it reaches qui with the key', reachesQui, 'qui answered');

    await ask(options, { type: 'save-connection', url: qui.url, apiKey: REPLACED_KEY, authUsername: '', authPassword: '' }).catch(() => {});
    await check('a key that qui refuses is saved, for the update to replace',
      async () => ((await ask(options, { type: 'read-secrets' })) as { apiKey: string }).apiKey, REPLACED_KEY);
    const refusedBeforeTheUpdate = qui.refused;
    await options.evaluate((apiKey, basicAuthPassword) => chrome.storage.local.set({ apiKey, basicAuthPassword }), API_KEY, OLD_PASSWORD);
    await browser.restart();
    options = await browser.extensionPage('options.html');
    await check('an update removes the secrets that the released version kept in storage',
      async () => ({ apiKey: await stored(options, 'apiKey'), basicAuthPassword: await stored(options, 'basicAuthPassword') }),
      { apiKey: null, basicAuthPassword: null });
    await clickText(options, '[role="tab"]', 'Server');
    await check('the connection has them after the update', async () => ({ apiKey: await fieldValue(KEY_FIELD), password: await fieldValue(PASSWORD_FIELD) }),
      { apiKey: API_KEY, password: OLD_PASSWORD });
    await check('the background reaches qui after the update', reachesQui, 'qui answered');
    await check('qui refused no request after the update', () => qui!.refused, refusedBeforeTheUpdate);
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

async function runWithoutIndexedDb(results: Result[], builds: string, shotsFolder: string | undefined): Promise<void> {
  const label = 'firefox, always private';
  const check = checker(label, results);
  const shot = shooter(shotsFolder, 'firefox-always-private');
  let qui: FakeQui | undefined;
  let browser: ExtensionBrowser | undefined;
  try {
    qui = startFakeQui(API_KEY, HELD, () => '');
    browser = await launch('firefox', builds, ['http://127.0.0.1'], { alwaysPrivate: true });
    console.log(`\n${label}: ${browser.version}`);
    const { clickText } = actions(browser.front);
    let options = await browser.extensionPage('options.html');
    const selectedTab = () => options.evaluate(() => document.querySelector('[role="tab"][aria-selected="true"]')?.firstElementChild?.textContent ?? '');
    const pageChecksSwitch = () => options.evaluate(() => {
      const found = document.querySelector('button[role="switch"]');
      return { on: found?.getAttribute('aria-checked'), disabled: found?.hasAttribute('disabled') };
    });

    await options.type('input[placeholder="http://localhost:7476"]', qui.url);
    await options.type(KEY_FIELD, API_KEY);
    await clickText(options, 'button', 'Save');
    await check('with no IndexedDB, Save reaches qui with the API key and caches its instance',
      async () => ((await stored(options, 'cachedData')) as { instances: { name: string }[] } | null)?.instances.map((i) => i.name) ?? [],
      [INSTANCE.name]);
    await check('the API key stays in storage', () => stored(options, 'apiKey'), API_KEY);

    await clickText(options, '[role="tab"]', 'Page checks');
    await check('the page checks switch is off and disabled', pageChecksSwitch, { on: 'false', disabled: true });
    await check('the tab says why', async () => (await pageText(options)).includes(PAGE_CHECKS_NEED_A_SECRET_STORE), true);
    await check('the background refuses to turn page checks on',
      () => ask(options, { type: 'set-page-checks', on: true }).then(() => 'turned on', (error) => String(error.message)),
      `set-page-checks failed: ${PAGE_CHECKS_NEED_A_SECRET_STORE}`);
    await check('page checks stay off', () => stored(options, 'pageChecks'), null, { settled: true });
    await shot(options, 'options-page-checks');

    const site = 'http://127.0.0.1';
    await options.evaluate((automaticSite) => chrome.storage.local.set({
      pageChecks: true,
      pageCheckSites: { [automaticSite]: { automatic: true, nameSelector: '', clickTargets: [] } },
    }), site);
    await browser.restart();
    options = await browser.extensionPage('options.html');
    await check('after a restart, settings open on Menu, because the connection is ready', selectedTab, 'Menu');
    await check('the start turned off page checks and an automatic site that were left on',
      async () => ({
        pageChecks: await stored(options, 'pageChecks'),
        automatic: ((await stored(options, 'pageCheckSites')) as Record<string, SiteSettings> | null)?.[site]?.automatic ?? false,
      }),
      { pageChecks: false, automatic: false });
    await check('the background reaches qui with the key',
      () => ask(options, { type: 'test-connection' }).then(() => 'qui answered', (error) => String(error)), 'qui answered');
    await check('qui refused no request', () => qui!.refused, 0);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (process.env.RIG_DEBUG && error instanceof Error) console.log(error.stack);
    results.push({ browser: label, name: 'the run finished', ok: false, detail });
    console.log(`FAIL ${label} the run stopped: ${detail}`);
    if (qui) console.log(`     qui calls: ${qui.calls.join(', ')}`);
  } finally {
    await browser?.close().catch(() => {});
    qui?.stop();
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
if (wanted.includes('firefox')) await runWithoutIndexedDb(results, builds, folders.get('--shots'));
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed in ${wanted.join(' and ')}.`);
for (const failure of failed) console.log(`FAIL ${failure.browser}: ${failure.name} (${failure.detail})`);
process.exit(failed.length ? 1 : 0);
