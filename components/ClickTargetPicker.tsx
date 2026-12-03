import { useEffect, useState } from 'react';
import { Flex, Text } from '@radix-ui/themes';
import { Cross2Icon, PlusIcon } from '@radix-ui/react-icons';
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

  const addLabel = chosen.length ? 'Add another…' : 'Send to qui…';

  return (
    <Flex direction="column">
      <Text size="1" style={{ color: 'var(--color-muted)', padding: '0 8px 4px' }}>
        {chosen.length ? 'Clicks add to' : 'Clicks go to the browser'}
      </Text>
      {targetViews(chosen, known.cache, known.enabled).map((view) => (
        <Flex key={view.label} align="center" justify="between" gap="2" className="popup-row" style={{ padding: '4px 4px 4px 8px', borderRadius: 8 }}>
          <Text
            size="2"
            truncate
            color={view.gone ? 'red' : undefined}
            title={view.gone ? 'This category or instance no longer exists, so clicks on this target are refused' : undefined}
            style={{ flex: 1, minWidth: 0 }}
          >
            {view.label}
          </Text>
          <button
            type="button"
            className="target-remove"
            aria-label={`Stop adding to ${view.label}`}
            title={`Stop adding to ${view.label}`}
            onClick={() => save(chosen.filter((t) => !sameTarget(t, view.target)))}
          >
            <Cross2Icon width={13} height={13} />
          </button>
        </Flex>
      ))}
      {choices.length > 0 && (
        <label
          className="target-add"
          title={chosen.length ? 'With more than one target, a click asks which one, right at the link' : undefined}
        >
          <PlusIcon width={13} height={13} />
          <Text size="2">{addLabel}</Text>
          <select
            aria-label="Add a target for clicks"
            value=""
            onChange={(e) => {
              const target = choices[Number(e.target.value)];
              if (target) save([...chosen, target]);
            }}
          >
            <option value="" disabled>{addLabel}</option>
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
        </label>
      )}
      {error && <Text size="1" color="red" style={{ padding: '4px 8px 0' }}>{error}</Text>}
    </Flex>
  );
}
