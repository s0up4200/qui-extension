import type { Instance } from './api';
import type { CacheData } from './storage';

export interface ClickTarget {
  instanceId: string;
  category: string;
}

export interface TargetView {
  target: ClickTarget;
  label: string;
  gone: boolean;
}

export function sameTarget(a: ClickTarget, b: ClickTarget): boolean {
  return a.instanceId === b.instanceId && a.category === b.category;
}

export function toggleTarget(targets: ClickTarget[], target: ClickTarget): ClickTarget[] {
  return targets.some((t) => sameTarget(t, target)) ? targets.filter((t) => !sameTarget(t, target)) : [...targets, target];
}

export function targetLabel(target: ClickTarget, cache: CacheData, enabled: Instance[]): string {
  const category = target.category || 'No category';
  if (enabled.length === 1 && enabled[0]!.id === target.instanceId) return category;
  const instance = cache.instances.find((i) => i.id === target.instanceId)?.name ?? target.instanceId;
  return `${instance} / ${category}`;
}

export function targetViews(targets: ClickTarget[], cache: CacheData, enabled: Instance[]): TargetView[] {
  return targets.map((target) => ({
    target,
    label: targetLabel(target, cache, enabled),
    gone: !enabled.some((i) => i.id === target.instanceId)
      || (target.category !== '' && !(cache.categoriesByInstance[target.instanceId] ?? []).some((c) => c.name === target.category)),
  }));
}

export function allTargets(cache: CacheData, enabled: Instance[]): ClickTarget[] {
  return enabled.flatMap((instance) => [
    { instanceId: instance.id, category: '' },
    ...(cache.categoriesByInstance[instance.id] ?? []).map((c) => ({ instanceId: instance.id, category: c.name })),
  ]);
}
