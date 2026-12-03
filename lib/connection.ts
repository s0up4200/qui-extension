import { storage } from 'wxt/utils/storage';
import type { RefreshResult } from './cache';
import { sendToBackground } from './messaging';
import { hasHostPermission, MISSING_HOST_PERMISSION } from './permissions';
import type { SecretPlace, SecretStore } from './secret-store';
import { cachedData } from './storage';

/** The qui server address, the API key, and the optional Basic Auth login. */
export interface Connection {
  url: string;
  apiKey: string;
  authUsername: string;
  authPassword: string;
}

export type ConnectionState = 'not-configured' | 'no-access' | 'ready';

const serverUrl = storage.defineItem<string>('local:serverUrl', { fallback: '' });
const basicAuthUsername = storage.defineItem<string>('local:basicAuthUsername', { fallback: '' });

const SECRETS_OF_OLDER_VERSIONS = ['local:apiKey', 'local:basicAuthPassword'] as const;

const keptInStorage: SecretPlace = {
  async read() {
    const [apiKey, authPassword] = await Promise.all(SECRETS_OF_OLDER_VERSIONS.map((key) => storage.getItem<string>(key)));
    return { apiKey: apiKey ?? '', authPassword: authPassword ?? '' };
  },
  async write({ apiKey, authPassword }) {
    const [keyItem, passwordItem] = SECRETS_OF_OLDER_VERSIONS;
    await storage.setItems([{ key: keyItem, value: apiKey }, { key: passwordItem, value: authPassword }]);
  },
};

const heldByTheBackground: SecretPlace = {
  read: () => sendToBackground({ type: 'read-secrets' }),
  write: () => Promise.reject(new Error('Only the background saves the secrets')),
};

async function moveSecretsOfOlderVersions(store: SecretStore): Promise<void> {
  const [apiKey, authPassword] = await Promise.all(SECRETS_OF_OLDER_VERSIONS.map((key) => storage.getItem<string>(key)));
  if (apiKey === null && authPassword === null) return;
  await store.write({ apiKey: apiKey ?? '', authPassword: authPassword ?? '' });
  await storage.removeItems([...SECRETS_OF_OLDER_VERSIONS]);
}

async function placeOfSecrets(store: SecretStore): Promise<SecretPlace> {
  if (!(await store.usable())) return keptInStorage;
  await moveSecretsOfOlderVersions(store);
  return store;
}

function chosenOnce(store: SecretStore): () => Promise<SecretPlace> {
  let chosen: Promise<SecretPlace> | undefined;
  return () => {
    chosen ??= placeOfSecrets(store).catch((error) => {
      chosen = undefined;
      throw error;
    });
    return chosen;
  };
}

let secrets: () => Promise<SecretPlace> = async () => heldByTheBackground;

export function holdSecrets(store: SecretStore): void {
  secrets = chosenOnce(store);
}

export async function secretsInReachOfPages(): Promise<boolean> {
  return (await secrets()) === keptInStorage;
}

export function normalizeUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

/** The saved connection, to fill the form of the options page. */
export async function loadConnection(): Promise<Connection> {
  const [url, authUsername, { apiKey, authPassword }] = await Promise.all([
    serverUrl.getValue(),
    basicAuthUsername.getValue(),
    secrets().then((place) => place.read()),
  ]);
  return { url, apiKey, authUsername, authPassword };
}

async function stateOf(connection: Connection): Promise<ConnectionState> {
  if (!connection.url || !connection.apiKey) return 'not-configured';
  return (await hasHostPermission(connection.url)) ? 'ready' : 'no-access';
}

/** Does not call qui. Test Connection is the check that qui answers. */
export async function connectionState(): Promise<ConnectionState> {
  return stateOf(await loadConnection());
}

/** The connection for a qui call. Throws when it is not configured or has no server access. */
export async function readyConnection(): Promise<Connection> {
  const connection = await loadConnection();
  const state = await stateOf(connection);
  if (state === 'not-configured') throw new Error('qui server not configured');
  if (state === 'no-access') throw new Error(MISSING_HOST_PERMISSION);
  return connection;
}

/**
 * Saves the connection and refreshes the cache. Runs in the background, for the "save connection" request.
 * The page asks for server access first, because only its click handler can show the prompt.
 * When the refresh fails, the settings stay saved and the error goes to the caller.
 */
export async function saveConnection(input: Connection, refresh: () => Promise<RefreshResult>): Promise<RefreshResult> {
  const place = await secrets();
  const url = normalizeUrl(input.url);
  if (url !== normalizeUrl(await serverUrl.getValue())) {
    await place.write({ apiKey: '', authPassword: '' });
    await cachedData.removeValue();
  }
  await serverUrl.setValue(url);
  await basicAuthUsername.setValue(input.authUsername);
  await place.write({ apiKey: input.apiKey, authPassword: input.authPassword });
  return refresh();
}
