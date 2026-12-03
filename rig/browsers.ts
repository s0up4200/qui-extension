import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer, { type Browser, type Page, type Target } from 'puppeteer-core';

declare const chrome: typeof import('wxt/browser').browser;

export type BrowserName = 'chrome' | 'firefox';

export const BROWSERS: readonly BrowserName[] = ['chrome', 'firefox'];

const BUILD = { chrome: 'chrome-mv3', firefox: 'firefox-mv3' };
const BINARY_ENV = { chrome: 'CHROME_BIN', firefox: 'FIREFOX_BIN' };
const BINARIES = {
  chrome: [
    '/usr/lib/chromium/chromium',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome-stable',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ],
  firefox: ['/usr/bin/firefox', '/Applications/Firefox.app/Contents/MacOS/firefox'],
};
const FIREFOX_UUID = '0b5f6b6c-3c5e-4a4e-9d1b-6a2f1c8e7d10';
const VIEWPORT = { width: 1100, height: 800 };
const PAGE_LOAD_MS = 15_000;
const FIREFOX_NAVIGATION_MS = 1_500;
const CLOSE_MS = 5_000;

export interface ExtensionBrowser {
  name: BrowserName;
  version: string;
  extensionPage(file: string, over?: Page): Promise<Page>;
  webPage(url: string): Promise<Page>;
  front(page: Page): Promise<void>;
  pages(): Promise<Page[]>;
  restart(): Promise<void>;
  stopBackground(): Promise<void>;
  close(): Promise<void>;
}

interface BiDi {
  send(method: string, params: object): Promise<{ result: Record<string, any> }>;
}

function chromeIdOf(folder: string): string {
  const hex = createHash('sha256').update(folder).digest('hex').slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join('');
}

function binary(name: BrowserName): string {
  const fromEnv = process.env[BINARY_ENV[name]];
  const found = fromEnv ?? BINARIES[name].find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`No ${name} found. Set ${BINARY_ENV[name]} to its executable.`);
  return found;
}

function copyBuildWithAccess(builds: string, name: BrowserName, origins: string[]): { folder: string; profile: string; geckoId?: string } {
  const build = path.join(builds, BUILD[name]);
  if (!fs.existsSync(path.join(build, 'manifest.json'))) {
    throw new Error(`No build in ${build}. Run "bun run build" and "bun run build:firefox" first.`);
  }
  const home = path.join(builds, 'field-test', name);
  const folder = path.join(home, 'extension');
  const profile = path.join(home, 'profile');
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(profile, { recursive: true });
  fs.cpSync(build, folder, { recursive: true });
  const manifestFile = path.join(folder, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.host_permissions = origins.map((origin) => `${origin}/*`);
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  return { folder, profile, geckoId: manifest.browser_specific_settings?.gecko?.id };
}

async function stopChromeBackground(browser: Browser, base: string): Promise<void> {
  const isBackground = (target: Target) => target.type() === 'service_worker' && target.url().startsWith(base);
  const worker = await (await browser.waitForTarget(isBackground, { timeout: PAGE_LOAD_MS })).worker();
  if (!worker) throw new Error('Chrome gave no handle to the service worker.');
  await worker.close();
  const deadline = Date.now() + CLOSE_MS;
  while (browser.targets().some(isBackground)) {
    if (Date.now() > deadline) throw new Error('The service worker did not stop.');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function stopFirefoxBackground(browser: Browser, geckoId: string): Promise<void> {
  const { connection } = browser as unknown as { connection: BiDi };
  const tree = await connection.send('browsingContext.getTree', { 'moz:scope': 'chrome' });
  const answer = await connection.send('script.evaluate', {
    target: { context: tree.result.contexts[0].context },
    awaitPromise: true,
    expression: `(async () => {
      const { extension } = WebExtensionPolicy.getByID(${JSON.stringify(geckoId)});
      await extension.terminateBackground({ ignoreDevToolsAttached: true });
      return extension.backgroundState;
    })()`,
  });
  const state = answer.result.result?.value;
  if (state !== 'stopped') throw new Error(`The background page did not stop: ${JSON.stringify(answer.result)}`);
}

async function start(
  name: BrowserName, folder: string, profile: string, geckoId: string | undefined, alwaysPrivate: boolean,
): Promise<{ browser: Browser; base: string }> {
  if (name === 'chrome') {
    const browser = await puppeteer.launch({
      browser: 'chrome', executablePath: binary(name), headless: true, enableExtensions: [folder], defaultViewport: VIEWPORT, userDataDir: profile,
    });
    const base = `chrome-extension://${chromeIdOf(folder)}`;
    await browser.waitForTarget((target) => target.type() === 'service_worker' && target.url().startsWith(base), { timeout: PAGE_LOAD_MS });
    return { browser, base };
  }
  if (!geckoId) throw new Error('The Firefox build has no gecko id in its manifest.');
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: binary(name),
    headless: true,
    defaultViewport: VIEWPORT,
    userDataDir: profile,
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    extraPrefsFirefox: {
      'extensions.webextensions.uuids': JSON.stringify({ [geckoId]: FIREFOX_UUID }),
      'extensions.webextensions.keepUuidOnUninstall': true,
      'extensions.webextensions.keepStorageOnUninstall': true,
      'browser.privatebrowsing.autostart': alwaysPrivate,
    },
  });
  const { connection } = browser as unknown as { connection: BiDi };
  await connection.send('webExtension.install', { extensionData: { type: 'path', path: folder }, 'moz:allowPrivateBrowsing': alwaysPrivate });
  return { browser, base: `moz-extension://${FIREFOX_UUID}` };
}

export async function launch(
  name: BrowserName, builds: string, origins: string[], { alwaysPrivate = false } = {},
): Promise<ExtensionBrowser> {
  if (alwaysPrivate && name !== 'firefox') throw new Error('Only Firefox has a mode that is always private.');
  const { folder, profile, geckoId } = copyBuildWithAccess(builds, name, origins);
  let { browser, base } = await start(name, folder, profile, geckoId, alwaysPrivate);
  const protocol = new URL(base).protocol;
  const extensionPages = new WeakSet<Page>();
  async function close(): Promise<void> {
    const closed = browser.close().then(() => true, () => false);
    const waited = new Promise<false>((resolve) => setTimeout(() => resolve(false), CLOSE_MS));
    if (!(await Promise.race([closed, waited]))) browser.process()?.kill('SIGKILL');
  }
  return {
    name,
    version: await browser.version(),
    async extensionPage(file, over) {
      const page = await browser.newPage();
      await over?.bringToFront();
      const loaded = page.goto(`${base}/${file}`, {
        waitUntil: 'domcontentloaded',
        timeout: name === 'firefox' ? FIREFOX_NAVIGATION_MS : PAGE_LOAD_MS,
      });
      await (name === 'firefox' ? loaded.catch(() => null) : loaded);
      await page.waitForFunction(
        (wanted) => location.protocol === wanted && document.readyState === 'complete',
        { timeout: PAGE_LOAD_MS, polling: 100 },
        protocol,
      );
      extensionPages.add(page);
      return page;
    },
    async webPage(url) {
      const page = await browser.newPage();
      await page.goto(url, { waitUntil: 'load', timeout: PAGE_LOAD_MS });
      return page;
    },
    async front(page) {
      if (!extensionPages.has(page)) return page.bringToFront();
      await page.evaluate(async () => {
        const tab = await chrome.tabs.getCurrent();
        if (tab?.id !== undefined) await chrome.tabs.update(tab.id, { active: true });
      });
    },
    pages: () => browser.pages(),
    async restart() {
      await close();
      ({ browser, base } = await start(name, folder, profile, geckoId, alwaysPrivate));
    },
    stopBackground: () => (name === 'chrome' ? stopChromeBackground(browser, base) : stopFirefoxBackground(browser, geckoId!)),
    close,
  };
}
