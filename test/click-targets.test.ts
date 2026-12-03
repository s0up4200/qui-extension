import { describe, expect, test } from 'bun:test';
import { allTargets, clickChoices, sameChoice, targetViews, type ClickChoice } from '../lib/click-targets';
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
  const site = { automatic: true, clickTargets: [seedbox, { instanceId: '2', category: 'music' }, { instanceId: '1', category: 'tv' }] };
  const shape = (positions: Parameters<typeof clickChoices>[3], enabled = cache.instances) =>
    clickChoices(site, cache, enabled, positions).map((c) => `${c.instance}: ${c.label}`);
  const none = { 'cross-seed': 'disabled', 'other-path': 'disabled' } as const;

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

  test('an instance that is not enabled keeps its targets, gone, but gets no actions', () => {
    const choices = clickChoices(site, cache, [cache.instances[0]!], { 'cross-seed': 'top', 'other-path': 'disabled' });

    expect(choices.map((c) => `${c.instance}: ${c.label}`))
      .toEqual(['seedbox: Cross-seed in qui', 'seedbox: movies', 'seedbox: tv', 'nas: music']);
    expect(choices.map((c) => c.kind === 'add' && c.gone)).toEqual([false, false, false, true]);
  });

  test('each add names its target', () => {
    expect(clickChoices(site, cache, cache.instances, none).map((c) => c.kind === 'add' && c.target))
      .toEqual([seedbox, { instanceId: '1', category: 'tv' }, { instanceId: '2', category: 'music' }]);
  });

  test('a site that is not checked automatically has no click choices', () => {
    expect(clickChoices({ ...site, automatic: false }, cache, cache.instances, { 'cross-seed': 'top', 'other-path': 'top' })).toEqual([]);
  });
});

describe('sameChoice', () => {
  const add = (instanceId: string, category: string): ClickChoice =>
    ({ kind: 'add', target: { instanceId, category }, gone: false, label: 'any', instance: 'any' });
  const act = (kind: 'cross-seed' | 'other-path', instanceId: string): ClickChoice =>
    ({ kind, instanceId, label: 'any', instance: 'any' });

  test('matches by kind, instance, and category, never by label', () => {
    expect(sameChoice(add('1', 'tv'), { ...add('1', 'tv'), label: 'other' })).toBe(true);
    expect(sameChoice(add('1', 'tv'), add('1', 'movies'))).toBe(false);
    expect(sameChoice(add('1', 'tv'), add('2', 'tv'))).toBe(false);
    expect(sameChoice(act('cross-seed', '1'), act('cross-seed', '1'))).toBe(true);
    expect(sameChoice(act('cross-seed', '1'), act('other-path', '1'))).toBe(false);
    expect(sameChoice(act('other-path', '1'), act('other-path', '2'))).toBe(false);
    expect(sameChoice(add('1', ''), act('other-path', '1'))).toBe(false);
    expect(sameChoice(act('other-path', '1'), add('1', ''))).toBe(false);
  });
});
