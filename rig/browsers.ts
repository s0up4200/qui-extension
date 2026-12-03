import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';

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
  close(): Promise<void>;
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

async function start(name: BrowserName, folder: string, profile: string, geckoId: string | undefined): Promise<{ browser: Browser; base: string }> {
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
    extraPrefsFirefox: { 'extensions.webextensions.uuids': JSON.stringify({ [geckoId]: FIREFOX_UUID }) },
  });
  await browser.installExtension(folder);
  return { browser, base: `moz-extension://${FIREFOX_UUID}` };
}

export async function launch(name: BrowserName, builds: string, origins: string[]): Promise<ExtensionBrowser> {
  const { folder, profile, geckoId } = copyBuildWithAccess(builds, name, origins);
  const { browser, base } = await start(name, folder, profile, geckoId);
  const protocol = new URL(base).protocol;
  const extensionPages = new WeakSet<Page>();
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
    async close() {
      const closed = browser.close().then(() => true, () => false);
      const waited = new Promise<false>((resolve) => setTimeout(() => resolve(false), CLOSE_MS));
      if (!(await Promise.race([closed, waited]))) browser.process()?.kill('SIGKILL');
    },
  };
}
