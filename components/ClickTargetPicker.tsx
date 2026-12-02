import { useEffect, useState } from 'react';
import { Button, Flex, Text } from '@radix-ui/themes';
import { sendToBackground } from '@/lib/messaging';
import { allTargets, sameTarget, targetViews, toggleTarget, type ClickTarget } from '@/lib/click-targets';
import { cachedData, enabledInstanceList, enabledInstances, favorites, type CacheData } from '@/lib/storage';
import type { Instance } from '@/lib/api';
import { errorMessage } from '@/lib/requests';

interface Known {
  cache: CacheData;
  enabled: Instance[];
  favorites: ClickTarget[];
}

const SELECT_STYLE = {
  padding: '2px 6px',
  borderRadius: 'var(--radius-2)',
  background: 'var(--color-surface)',
  color: 'var(--color-text)',
  border: '1px solid var(--gray-a6)',
  fontSize: 12,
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

  const offered = allTargets(known.cache, known.enabled);
  const chips = [
    ...known.favorites.filter((f) => offered.some((t) => sameTarget(t, f))),
    ...chosen.filter((t) => !known.favorites.some((f) => sameTarget(f, t))),
  ];
  const views = targetViews(chips, known.cache, known.enabled);
  const more = offered.filter((t) => !chips.some((c) => sameTarget(c, t)));
  const moreViews = targetViews(more, known.cache, known.enabled);

  return (
    <Flex direction="column" gap="1">
      <Flex align="center" gap="1" wrap="wrap">
        <Text size="1" style={{ color: 'var(--color-muted)', marginRight: 4 }}>Clicks add to</Text>
        {views.map((view) => {
          const on = chosen.some((t) => sameTarget(t, view.target));
          return (
            <Button
              key={view.label}
              size="1"
              variant={on ? 'solid' : 'soft'}
              color={view.gone ? 'red' : on ? undefined : 'gray'}
              title={view.gone ? 'This category or instance no longer exists. Click to remove it.' : on ? 'Click to stop adding here' : 'Click to add here'}
              aria-pressed={on}
              onClick={() => save(toggleTarget(chosen, view.target))}
            >
              {view.label}
            </Button>
          );
        })}
        {more.length > 0 && (
          <select
            aria-label="Add another target"
            value=""
            style={SELECT_STYLE}
            onChange={(e) => {
              const target = more[Number(e.target.value)];
              if (target) save([...chosen, target]);
            }}
          >
            <option value="" disabled>{chips.length ? 'More…' : 'Pick a category…'}</option>
            {moreViews.map((view, index) => <option key={view.label} value={index}>{view.label}</option>)}
          </select>
        )}
      </Flex>
      {chosen.length === 0 && (
        <Text size="1" style={{ color: 'var(--color-muted)' }}>Off: the browser handles clicks on this site.</Text>
      )}
      {chosen.length > 1 && (
        <Text size="1" style={{ color: 'var(--color-muted)' }}>A click asks which one, right at the link.</Text>
      )}
      {error && <Text size="1" color="red">{error}</Text>}
    </Flex>
  );
}
