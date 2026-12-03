import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { secretStore, type SecretStore } from '../lib/secret-store';

const originalBrowser = Reflect.get(globalThis, 'browser');
Object.assign(globalThis, { browser: fakeBrowser });
const { connectionState, holdSecrets, loadConnection, saveConnection, secretsInReachOfPages } = await import('../lib/connection');

let granted = true;
const contains = spyOn(fakeBrowser.permissions, 'contains').mockImplementation(async () => granted);
let secrets: SecretStore;
const refreshed = async () => ({ failedInstances: [] });

beforeEach(() => {
  fakeBrowser.reset();
  granted = true;
  secrets = secretStore(new IDBFactory());
  holdSecrets(secrets);
});

afterAll(() => {
  contains.mockRestore();
  fakeBrowser.reset();
  Object.assign(globalThis, { browser: originalBrowser });
});

describe('a saved connection', () => {
  test('loads again, with its secrets kept out of storage.local', async () => {
    const connection = { url: 'https://qui.test', apiKey: 'key', authUsername: 'user', authPassword: 'pass' };

    await saveConnection(connection, refreshed);

    expect(await loadConnection()).toEqual(connection);
    expect(await fakeBrowser.storage.local.get(null)).toEqual({ serverUrl: 'https://qui.test', basicAuthUsername: 'user' });
  });

  test('loses its Basic Auth password when an empty one is saved', async () => {
    await saveConnection({ url: 'https://qui.test', apiKey: 'key', authUsername: 'user', authPassword: 'pass' }, refreshed);

    await saveConnection({ url: 'https://qui.test', apiKey: 'key', authUsername: '', authPassword: '' }, refreshed);

    expect(await secrets.read()).toEqual({ apiKey: 'key', authPassword: '' });
  });
});

describe('a new server address', () => {
  test('is never stored beside the secrets of the old server, also when the save fails', async () => {
    await saveConnection({ url: 'https://old.test', apiKey: 'old-key', authUsername: 'user', authPassword: 'old-pass' }, refreshed);
    holdSecrets({
      ...secrets,
      write: async (next) => {
        if (next.apiKey === 'new-key') throw new Error('The disk is full');
        await secrets.write(next);
      },
    });

    await expect(saveConnection({ url: 'https://new.test', apiKey: 'new-key', authUsername: 'user', authPassword: '' }, refreshed))
      .rejects.toThrow('The disk is full');

    expect(await loadConnection()).toEqual({ url: 'https://new.test', apiKey: '', authUsername: 'user', authPassword: '' });
  });

  test('keeps the secrets when only they change', async () => {
    const writes: unknown[] = [];
    await saveConnection({ url: 'https://old.test', apiKey: 'old-key', authUsername: '', authPassword: '' }, refreshed);
    holdSecrets({ ...secrets, write: async (next) => { writes.push(next); await secrets.write(next); } });

    await saveConnection({ url: 'https://old.test/', apiKey: 'new-key', authUsername: '', authPassword: '' }, refreshed);

    expect(writes).toEqual([{ apiKey: 'new-key', authPassword: '' }]);
  });
});

describe('the secrets that an older version saved in storage.local', () => {
  const old = { serverUrl: 'https://qui.test', apiKey: 'old-key', basicAuthUsername: 'user', basicAuthPassword: 'old-pass' };
  const moved = { url: 'https://qui.test', apiKey: 'old-key', authUsername: 'user', authPassword: 'old-pass' };
  const withoutSecrets = { serverUrl: 'https://qui.test', basicAuthUsername: 'user' };

  beforeEach(async () => {
    await fakeBrowser.storage.local.set(old);
  });

  test('move to the secret store at the first read, and the connection stays', async () => {
    expect(await loadConnection()).toEqual(moved);
    expect(await fakeBrowser.storage.local.get(null)).toEqual(withoutSecrets);
    expect(await loadConnection()).toEqual(moved);
  });

  test('are removed at the next start when a move stopped after it wrote them to the secret store', async () => {
    await secrets.write({ apiKey: 'old-key', authPassword: 'old-pass' });

    expect(await loadConnection()).toEqual(moved);
    expect(await fakeBrowser.storage.local.get(null)).toEqual(withoutSecrets);
  });

  test('stay when the secret store refuses them, and move at the next read', async () => {
    let refusals = 1;
    holdSecrets({
      ...secrets,
      write: async (next) => {
        if (refusals-- > 0) throw new Error('The disk is full');
        await secrets.write(next);
      },
    });

    await expect(loadConnection()).rejects.toThrow('The disk is full');
    expect(await fakeBrowser.storage.local.get(null)).toEqual(old);
    expect(await loadConnection()).toEqual(moved);
    expect(await fakeBrowser.storage.local.get(null)).toEqual(withoutSecrets);
  });

  test('replace the secrets of an earlier install of this version', async () => {
    await secrets.write({ apiKey: 'key-from-before-the-downgrade', authPassword: '' });

    expect(await loadConnection()).toEqual(moved);
  });

  test('never replace a connection that is saved while they move', async () => {
    const next = { url: 'https://qui.test', apiKey: 'new-key', authUsername: 'user', authPassword: '' };
    let finishFirstWrite = () => {};
    const firstWriteHeld = new Promise<void>((resolve) => { finishFirstWrite = resolve; });
    let writes = 0;
    holdSecrets({
      ...secrets,
      write: async (written) => {
        if (writes++ === 0) await firstWriteHeld;
        await secrets.write(written);
      },
    });

    const loaded = loadConnection();
    const saved = saveConnection(next, refreshed);
    await new Promise((resolve) => setTimeout(resolve, 20));
    finishFirstWrite();
    await Promise.all([loaded, saved]);

    expect(await loadConnection()).toEqual(next);
    expect(await fakeBrowser.storage.local.get(null)).toEqual(withoutSecrets);
  });
});

describe('a fresh install', () => {
  test('has an empty connection and writes nothing', async () => {
    const writes: unknown[] = [];
    holdSecrets({ ...secrets, write: async (next) => { writes.push(next); } });

    expect(await loadConnection()).toEqual({ url: '', apiKey: '', authUsername: '', authPassword: '' });
    expect(writes).toEqual([]);
    expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  });
});

describe('a browser that gives the extension no IndexedDB', () => {
  function indexedDbThatFails(errorName: string): IDBFactory {
    return {
      open() {
        const request = { error: new DOMException('IndexedDB failed', errorName) } as IDBOpenDBRequest;
        queueMicrotask(() => request.onerror?.(new Event('error')));
        return request;
      },
    } as Partial<IDBFactory> as IDBFactory;
  }
  const connection = { url: 'https://qui.test', apiKey: 'key', authUsername: 'user', authPassword: 'pass' };
  const inStorage = { serverUrl: 'https://qui.test', apiKey: 'key', basicAuthUsername: 'user', basicAuthPassword: 'pass' };

  beforeEach(() => {
    holdSecrets(secretStore(indexedDbThatFails('InvalidStateError')));
  });

  test('keeps a saved connection in storage.local', async () => {
    await saveConnection(connection, refreshed);

    expect(await loadConnection()).toEqual(connection);
    expect(await fakeBrowser.storage.local.get(null)).toEqual(inStorage);
  });

  test('leaves the secrets of an older version in storage.local', async () => {
    await fakeBrowser.storage.local.set(inStorage);

    expect(await loadConnection()).toEqual(connection);
    expect(await fakeBrowser.storage.local.get(null)).toEqual(inStorage);
  });

  test('has its secrets in reach of a script in a page, and a browser with IndexedDB has not', async () => {
    expect(await secretsInReachOfPages()).toBe(true);

    holdSecrets(secrets);
    expect(await secretsInReachOfPages()).toBe(false);
  });

  test('moves the secrets once IndexedDB is back', async () => {
    await saveConnection(connection, refreshed);

    holdSecrets(secrets);

    expect(await loadConnection()).toEqual(connection);
    expect(await fakeBrowser.storage.local.get(null)).toEqual({ serverUrl: 'https://qui.test', basicAuthUsername: 'user' });
  });

  test('is not assumed after another IndexedDB failure, which goes to the caller', async () => {
    holdSecrets(secretStore(indexedDbThatFails('UnknownError')));
    await fakeBrowser.storage.local.set(inStorage);

    await expect(loadConnection()).rejects.toThrow('IndexedDB failed');
    await expect(saveConnection({ ...connection, url: 'https://other.test' }, refreshed)).rejects.toThrow('IndexedDB failed');
    expect(await fakeBrowser.storage.local.get(null)).toEqual(inStorage);
  });
});

describe('connectionState', () => {
  test('is not configured on a fresh install', async () => {
    expect(await connectionState()).toBe('not-configured');
  });

  test('is not configured with an address but no API key', async () => {
    await saveConnection({ url: 'https://qui.test', apiKey: '', authUsername: '', authPassword: '' }, refreshed);
    expect(await connectionState()).toBe('not-configured');
  });

  test('is no access when the browser has no server access', async () => {
    await saveConnection({ url: 'https://qui.test', apiKey: 'key', authUsername: '', authPassword: '' }, refreshed);
    granted = false;
    expect(await connectionState()).toBe('no-access');
  });

  test('is ready with an address, an API key, and server access', async () => {
    await saveConnection({ url: 'https://qui.test', apiKey: 'key', authUsername: '', authPassword: '' }, refreshed);
    expect(await connectionState()).toBe('ready');
  });
});

describe('a page of the extension', () => {
  test('holds no secrets, and gets them from the background', async () => {
    await saveConnection({ url: 'https://qui.test', apiKey: 'key', authUsername: 'user', authPassword: 'pass' }, refreshed);
    const asked: unknown[] = [];
    fakeBrowser.runtime.onMessage.addListener((message, _sender, answer) => {
      asked.push(message);
      secrets.read().then((data) => answer({ success: true, data }));
      return true;
    });
    const asPage: string = '../lib/connection?page';
    const page = await import(asPage) as typeof import('../lib/connection');

    expect(await page.loadConnection()).toEqual({ url: 'https://qui.test', apiKey: 'key', authUsername: 'user', authPassword: 'pass' });
    expect(await page.connectionState()).toBe('ready');
    expect(asked).toEqual([{ type: 'read-secrets' }, { type: 'read-secrets' }]);
    await expect(page.saveConnection({ url: 'https://qui.test', apiKey: 'other', authUsername: '', authPassword: '' }, refreshed))
      .rejects.toThrow('Only the background saves the secrets');
  });
});
