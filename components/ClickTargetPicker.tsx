import { useEffect, useState } from 'react';
import { Badge, Flex, Text } from '@radix-ui/themes';
import { Cross2Icon } from '@radix-ui/react-icons';
import { sendToBackground } from '@/lib/messaging';
import { allTargets, sameTarget, targetViews, type ClickTarget } from '@/lib/click-targets';
import { cachedData, enabledInstanceList, enabledInstances, favorites, type CacheData } from '@/lib/storage';
import type { Instance } from '@/lib/api';
import { errorMessage } from '@/lib/requests';

interface Known {
  cache: CacheData;
  enabled: Instance[];
  favorites: ClickTarget[];
}

const SELECT_STYLE = {
  height: 22,
  maxWidth: 160,
  padding: '0 4px',
  borderRadius: 'var(--radius-2)',
  background: 'var(--color-surface)',
  color: 'var(--color-text)',
  border: '1px solid var(--gray-a6)',
  fontSize: 12,
};

const REMOVE_STYLE = {
  all: 'unset' as const,
  display: 'inline-flex',
  marginLeft: 2,
  cursor: 'pointer',
  opacity: 0.7,
};

export function ClickTargetPicker({ site, targets }: { site: string; targets: ClickTarget[] }) {
  const [known, setKnown] = useState<Known | null>(null);
  const [chosen, setChosen] = useState(targets);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setChosen(targets), [targets]);

  useEffect(() => {
    Promise.all([cachedData.getValue(), enabledInstances.getValue(), favorites.getValue()]).then(([cache, enabled, favs]) => {
      setKnown({ cache, enabled: enabledInstanceList(cache.instances, enabled), favorites: favs });
    });
  }, []);

  if (!known) return null;

  async function save(next: ClickTarget[]) {
    const before = chosen;
    setChosen(next);
    setError(null);
    try {
      await sendToBackground({ type: 'set-click-targets', site, targets: next });
    } catch (err) {
      setChosen(before);
      setError(errorMessage(err));
    }
  }

  const free = allTargets(known.cache, known.enabled).filter((t) => !chosen.some((c) => sameTarget(c, t)));
  const favored = free.filter((t) => known.favorites.some((f) => sameTarget(f, t)));
  const groups = [
    { label: 'Favorites', targets: favored },
    ...known.enabled.map((instance) => ({
      label: instance.name,
      targets: free.filter((t) => t.instanceId === instance.id && !favored.includes(t)),
    })),
  ].filter((group) => group.targets.length > 0);
  const choices = groups.flatMap((group) => group.targets);

  return (
    <Flex direction="column" gap="1">
      <Flex align="center" gap="1" wrap="wrap">
        <Text size="1" style={{ color: 'var(--color-muted)', marginRight: 2 }}>
          {chosen.length ? 'Clicks add to' : 'Clicks go to the browser'}
        </Text>
        {targetViews(chosen, known.cache, known.enabled).map((view) => (
          <Badge
            key={view.label}
            size="1"
            variant="soft"
            color={view.gone ? 'red' : 'blue'}
            title={view.gone ? 'This category or instance no longer exists, so clicks on this target are refused' : undefined}
          >
            {view.label}
            <button
              type="button"
              aria-label={`Stop adding to ${view.label}`}
              style={REMOVE_STYLE}
              onClick={() => save(chosen.filter((t) => !sameTarget(t, view.target)))}
            >
              <Cross2Icon width={10} height={10} />
            </button>
          </Badge>
        ))}
        {choices.length > 0 && (
          <select
            aria-label="Add a target for clicks"
            title={chosen.length ? 'With more than one target, a click asks which one, right at the link' : undefined}
            value=""
            style={SELECT_STYLE}
            onChange={(e) => {
              const target = choices[Number(e.target.value)];
              if (target) save([...chosen, target]);
            }}
          >
            <option value="" disabled>{chosen.length ? 'Add…' : 'Send to qui…'}</option>
            {groups.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.targets.map((target) => {
                  const index = choices.indexOf(target);
                  const view = targetViews([target], known.cache, known.enabled)[0]!;
                  const text = group.label === 'Favorites' ? view.label : target.category || 'No category';
                  return <option key={index} value={index}>{text}</option>;
                })}
              </optgroup>
            ))}
          </select>
        )}
      </Flex>
      {error && <Text size="1" color="red">{error}</Text>}
    </Flex>
  );
}
