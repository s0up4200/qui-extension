import { describe, expect, test } from 'bun:test';
import { allTargets, targetViews, toggleTarget } from '../lib/click-targets';
import type { CacheData } from '../lib/storage';

const cache: CacheData = {
  instances: [{ id: '1', name: 'seedbox' }, { id: '2', name: 'nas' }],
  categoriesByInstance: { '1': [{ name: 'movies' }, { name: 'tv' }], '2': [{ name: 'music' }] },
};
const seedbox = { instanceId: '1', category: 'movies' };

describe('targetViews', () => {
  test('names only the category when one instance is enabled, and the instance too when more are', () => {
    const targets = [seedbox, { instanceId: '1', category: '' }];

    expect(targetViews(targets, cache, [cache.instances[0]!]).map((v) => v.label)).toEqual(['movies', 'No category']);
    expect(targetViews(targets, cache, cache.instances).map((v) => v.label)).toEqual(['seedbox / movies', 'seedbox / No category']);
  });

  test('a target is gone when its instance is not enabled or its category no longer exists', () => {
    const targets = [seedbox, { instanceId: '1', category: 'anime' }, { instanceId: '2', category: 'music' }, { instanceId: '1', category: '' }];

    expect(targetViews(targets, cache, [cache.instances[0]!]).map((v) => [v.label, v.gone])).toEqual([
      ['movies', false],
      ['anime', true],
      ['nas / music', true],
      ['No category', false],
    ]);
  });
});

test('toggleTarget adds a target once and removes it again', () => {
  const added = toggleTarget([], seedbox);

  expect(added).toEqual([seedbox]);
  expect(toggleTarget(added, { ...seedbox })).toEqual([]);
});

test('allTargets lists no category and each category of each enabled instance', () => {
  expect(allTargets(cache, [cache.instances[1]!])).toEqual([
    { instanceId: '2', category: '' },
    { instanceId: '2', category: 'music' },
  ]);
});
