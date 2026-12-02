import { describe, expect, test } from 'bun:test';
import { allTargets, clickChoices, targetViews } from '../lib/click-targets';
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

test('allTargets lists no category and each category of each enabled instance', () => {
  expect(allTargets(cache, [cache.instances[1]!])).toEqual([
    { instanceId: '2', category: '' },
    { instanceId: '2', category: 'music' },
  ]);
});

describe('clickChoices', () => {
  const views = targetViews([seedbox, { instanceId: '2', category: 'music' }, { instanceId: '1', category: 'tv' }], cache, cache.instances);
  const shape = (positions: Parameters<typeof clickChoices>[1], enabled = cache.instances) =>
    clickChoices(views, positions, enabled).map((c) => `${c.instance}: ${c.label}`);

  test('groups the targets by instance, with the actions at the ends that the menu settings name', () => {
    expect(shape({ 'cross-seed': 'top', 'other-path': 'bottom' })).toEqual([
      'seedbox: Cross-seed in qui', 'seedbox: movies', 'seedbox: tv', 'seedbox: Other path…',
      'nas: Cross-seed in qui', 'nas: music', 'nas: Other path…',
    ]);
  });

  test('puts cross-seed first when both actions share an end, and leaves out a disabled one', () => {
    expect(shape({ 'cross-seed': 'bottom', 'other-path': 'bottom' }).slice(0, 4))
      .toEqual(['seedbox: movies', 'seedbox: tv', 'seedbox: Cross-seed in qui', 'seedbox: Other path…']);
    expect(shape({ 'cross-seed': 'disabled', 'other-path': 'top' }).slice(0, 3))
      .toEqual(['seedbox: Other path…', 'seedbox: movies', 'seedbox: tv']);
  });

  test('an instance that is not enabled keeps its targets but gets no actions', () => {
    expect(shape({ 'cross-seed': 'top', 'other-path': 'disabled' }, [cache.instances[0]!]))
      .toEqual(['seedbox: Cross-seed in qui', 'seedbox: movies', 'seedbox: tv', '2: music']);
  });

  test('each add names the index of its target', () => {
    expect(clickChoices(views, { 'cross-seed': 'disabled', 'other-path': 'disabled' }, cache.instances)
      .map((c) => c.kind === 'add' && c.target)).toEqual([0, 2, 1]);
  });
});
