import type { Instance } from './api';
import type { CacheData, MenuPosition } from './storage';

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

export type ClickAction = 'cross-seed' | 'other-path';

export type ClickChoice =
  | { kind: 'add'; target: number; label: string; instance: string }
  | { kind: ClickAction; instanceId: string; label: string; instance: string };

const ACTION_LABELS: Record<ClickAction, string> = { 'cross-seed': 'Cross-seed in qui', 'other-path': 'Other path…' };

export function clickChoices(
  views: TargetView[],
  positions: Record<ClickAction, MenuPosition>,
  enabled: Instance[],
): ClickChoice[] {
  const actionsAt = (end: MenuPosition) => (['cross-seed', 'other-path'] as const).filter((action) => positions[action] === end);
  const instanceIds = [...new Set(views.map((view) => view.target.instanceId))];
  return instanceIds.flatMap((instanceId) => {
    const instance = enabled.find((i) => i.id === instanceId)?.name ?? instanceId;
    const actions = (end: MenuPosition): ClickChoice[] => enabled.some((i) => i.id === instanceId)
      ? actionsAt(end).map((kind) => ({ kind, instanceId, label: ACTION_LABELS[kind], instance }))
      : [];
    const adds: ClickChoice[] = views.flatMap((view, target) => view.target.instanceId === instanceId
      ? [{ kind: 'add' as const, target, label: view.target.category || 'No category', instance }]
      : []);
    return [...actions('top'), ...adds, ...actions('bottom')];
  });
}
