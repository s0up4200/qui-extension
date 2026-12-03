export interface Secrets {
  apiKey: string;
  authPassword: string;
}

export interface SecretPlace {
  read(): Promise<Secrets>;
  write(secrets: Secrets): Promise<void>;
}

export interface SecretStore extends SecretPlace {
  usable(): Promise<boolean>;
}

export const SECRETS_DATABASE = 'qui-secrets';
export const SECRETS_TABLE = 'connection';
export const SECRETS_RECORD = 'secrets';

const NO_INDEXED_DB_HERE = 'InvalidStateError';

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export function secretStore(indexedDb: IDBFactory): SecretStore {
  async function inDatabase<T>(job: (database: IDBDatabase) => Promise<T>): Promise<T> {
    const opening = indexedDb.open(SECRETS_DATABASE, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(SECRETS_TABLE);
    const database = await settled(opening);
    try {
      return await job(database);
    } finally {
      database.close();
    }
  }

  return {
    usable: () => inDatabase(async () => true).catch((error: unknown) => {
      if ((error as { name?: unknown } | null)?.name === NO_INDEXED_DB_HERE) return false;
      throw error;
    }),
    read: () => inDatabase(async (database) => {
      const saved: Partial<Secrets> | undefined = await settled(
        database.transaction(SECRETS_TABLE).objectStore(SECRETS_TABLE).get(SECRETS_RECORD),
      );
      return { apiKey: saved?.apiKey ?? '', authPassword: saved?.authPassword ?? '' };
    }),
    write: ({ apiKey, authPassword }) => inDatabase(async (database) => {
      const transaction = database.transaction(SECRETS_TABLE, 'readwrite', { durability: 'strict' });
      transaction.objectStore(SECRETS_TABLE).put({ apiKey, authPassword }, SECRETS_RECORD);
      await committed(transaction);
    }),
  };
}
