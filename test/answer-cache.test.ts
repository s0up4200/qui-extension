import { describe, expect, test } from 'bun:test';
import { createAnswerCache, type CacheEntries, type CacheStore } from '../lib/answer-cache';

function memoryStore(failWrites = false) {
  let entries: CacheEntries | null = null;
  const store: CacheStore = {
    get: async () => entries,
    set: async (next) => {
      if (failWrites) throw new Error('quota');
      entries = next;
    },
  };
  return { store, saved: () => entries };
}

function cache({ max = 10, lifetimeMs = 1000 } = {}) {
  let time = 0;
  const memory = memoryStore();
  const make = () => createAnswerCache(memory.store, { lifetimeMs, max, now: () => time });
  return { answers: make(), restart: make, tick: (ms: number) => { time += ms; }, saved: memory.saved };
}

describe('createAnswerCache', () => {
  test('gives back what was written, and nothing for unknown keys', async () => {
    const { answers } = cache();
    await answers.write([['a', 1], ['b', { kind: 'none' }]]);

    expect([...await answers.read(['a', 'b', 'c'])]).toEqual([['a', 1], ['b', { kind: 'none' }]]);
  });

  test('an entry expires at its lifetime', async () => {
    const { answers, tick } = cache({ lifetimeMs: 1000 });
    await answers.write([['a', 1]]);

    tick(999);
    expect((await answers.read(['a'])).has('a')).toBe(true);
    tick(1);
    expect((await answers.read(['a'])).has('a')).toBe(false);
  });

  test('a rewrite starts the lifetime again', async () => {
    const { answers, tick } = cache({ lifetimeMs: 1000 });
    await answers.write([['a', 1]]);
    tick(800);
    await answers.write([['a', 2]]);
    tick(800);

    expect([...await answers.read(['a'])]).toEqual([['a', 2]]);
  });

  test('past the limit, the oldest writes go first', async () => {
    const { answers, saved } = cache({ max: 2 });
    await answers.write([['a', 1], ['b', 2]]);
    await answers.write([['a', 3]]);
    await answers.write([['c', 4]]);

    expect([...await answers.read(['a', 'b', 'c'])]).toEqual([['a', 3], ['c', 4]]);
    expect(saved()?.map(([key]) => key)).toEqual(['a', 'c']);
  });

  test('a write drops the expired entries from the store', async () => {
    const { answers, tick, saved } = cache({ lifetimeMs: 1000 });
    await answers.write([['old', 1]]);
    tick(1000);
    await answers.write([['new', 2]]);

    expect(saved()?.map(([key]) => key)).toEqual(['new']);
  });

  test('a restarted background reads the entries from the store', async () => {
    const { answers, restart } = cache();
    await answers.write([['a', 1]]);

    expect([...await restart().read(['a'])]).toEqual([['a', 1]]);
  });

  test('clear forgets every entry, in memory and in the store', async () => {
    const { answers, restart } = cache();
    await answers.write([['a', 1]]);
    await answers.clear();

    expect((await answers.read(['a'])).size).toBe(0);
    expect((await restart().read(['a'])).size).toBe(0);
  });

  test('a store that fails to save still answers from memory', async () => {
    const answers = createAnswerCache(memoryStore(true).store, { lifetimeMs: 1000, max: 10, now: () => 0 });
    await answers.write([['a', 1]]);

    expect([...await answers.read(['a'])]).toEqual([['a', 1]]);
  });
});
