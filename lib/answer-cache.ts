/** Where a cache keeps its entries between service worker restarts. */
export interface CacheStore {
  get(): Promise<CacheEntries | null>;
  set(entries: CacheEntries): Promise<void>;
}

/** Each key, with its value and the time it was written. Oldest first. */
export type CacheEntries = [key: string, value: unknown, written: number][];

export interface AnswerLookup {
  read(keys: string[]): Promise<Map<string, unknown>>;
  write(entries: [key: string, value: unknown][]): Promise<void>;
  cleared(): boolean;
}

export interface AnswerCache {
  lookup(): AnswerLookup;
  clear(): Promise<void>;
}

/**
 * Keeps qui's answers in memory, and mirrors them to the store so they live through a service worker restart.
 * An entry expires `lifetimeMs` after its write. Past `max` entries, the oldest go first.
 */
export function createAnswerCache(
  store: CacheStore,
  { lifetimeMs, max, now = Date.now }: { lifetimeMs: number; max: number; now?: () => number },
): AnswerCache {
  let loaded: Promise<Map<string, [unknown, number]>> | null = null;
  let saving: Promise<void> = Promise.resolve();
  let clears = 0;

  function entries(): Promise<Map<string, [unknown, number]>> {
    loaded ??= store.get().then(
      (saved) => new Map((saved ?? []).map(([key, value, written]) => [key, [value, written]])),
      () => new Map(),
    );
    return loaded;
  }

  function save(map: Map<string, [unknown, number]>): Promise<void> {
    const snapshot: CacheEntries = [...map].map(([key, [value, written]]) => [key, value, written]);
    saving = saving.then(() => store.set(snapshot)).catch(() => {});
    return saving;
  }

  const fresh = (written: number) => now() - written < lifetimeMs;

  async function read(keys: string[]): Promise<Map<string, unknown>> {
    const map = await entries();
    const found = new Map<string, unknown>();
    for (const key of keys) {
      const entry = map.get(key);
      if (entry && fresh(entry[1])) found.set(key, entry[0]);
    }
    return found;
  }

  async function write(written: [key: string, value: unknown][], begun: number): Promise<void> {
    if (written.length === 0) return;
    const map = await entries();
    if (begun !== clears) return;
    const at = now();
    for (const [key, value] of written) {
      map.delete(key);
      map.set(key, [value, at]);
    }
    for (const [key, [, time]] of map) {
      if (map.size <= max && fresh(time)) break;
      map.delete(key);
    }
    await save(map);
  }

  return {
    lookup() {
      const begun = clears;
      return { read, write: (written) => write(written, begun), cleared: () => begun !== clears };
    },
    async clear() {
      clears++;
      const map = await entries();
      if (map.size === 0) return;
      map.clear();
      await save(map);
    },
  };
}
