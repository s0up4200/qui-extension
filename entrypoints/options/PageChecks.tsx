import { useEffect, useState } from 'react';
import { Badge, Button, Flex, Switch, Text, TextField } from '@radix-ui/themes';
import { sendToBackground } from '@/lib/messaging';
import { allSiteSettings, pageChecks, pageCheckSites, type SiteSettings } from '@/lib/page-check-sites';
import { ClickTargetPicker } from '@/components/ClickTargetPicker';
import { Panel, PanelText } from '@/components/settings-kit';
import { errorMessage, PAGE_CHECKS_NEED_A_SECRET_STORE } from '@/lib/requests';

function isValidSelector(selector: string): boolean {
  try {
    document.createDocumentFragment().querySelector(selector);
    return true;
  } catch {
    return false;
  }
}

function SiteRow({ site, settings }: { site: string; settings: SiteSettings }) {
  const [selector, setSelector] = useState(settings.nameSelector);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setSelector(settings.nameSelector), [settings.nameSelector]);

  async function run(job: () => Promise<unknown>) {
    setError(null);
    try {
      await job();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function saveSelector(nameSelector: string) {
    if (nameSelector && !isValidSelector(nameSelector)) {
      setError('That selector is not valid CSS.');
      return;
    }
    run(() => sendToBackground({ type: 'set-name-selector', site, nameSelector }));
  }

  return (
    <Flex direction="column" gap="2" style={{ paddingTop: 12, borderTop: '1px solid var(--gray-a5)' }}>
      <Flex align="center" justify="between" gap="2">
        <Text size="2" weight="medium" truncate>{site}</Text>
        <Flex align="center" gap="2">
          {settings.automatic && <Badge size="1" color="green">Automatic</Badge>}
          <Button size="1" variant="ghost" color="red" onClick={() => run(() => sendToBackground({ type: 'remove-site', site }))}>Remove</Button>
        </Flex>
      </Flex>
      <Flex direction="column" gap="1">
        <Text size="1" color="gray">Name selector</Text>
        <Flex gap="2">
          <TextField.Root
            size="1"
            style={{ flex: 1 }}
            value={selector}
            placeholder="Read release names on its own"
            onChange={(e) => setSelector(e.target.value)}
          />
          <Button
            size="1"
            variant="soft"
            disabled={selector.trim() === settings.nameSelector}
            onClick={() => saveSelector(selector.trim())}
          >
            Save
          </Button>
          <Button
            size="1"
            variant="soft"
            color="gray"
            disabled={!settings.nameSelector}
            onClick={() => saveSelector('')}
          >
            Clear
          </Button>
        </Flex>
      </Flex>
      <div style={{ margin: '0 -8px' }}>
        <ClickTargetPicker site={site} targets={settings.clickTargets} />
      </div>
      {!settings.automatic && settings.clickTargets.length > 0 && (
        <Text size="1" color="gray">Clicks go to qui only while this site is checked automatically.</Text>
      )}
      {error && <Text size="1" color="red">{error}</Text>}
    </Flex>
  );
}

export function usePageChecksOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    pageChecks.getValue().then(setOn);
    return pageChecks.watch(setOn);
  }, []);
  return on;
}

export function PageChecksPanel() {
  const on = usePageChecksOn();
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    sendToBackground({ type: 'page-checks-blocked' }).then(setBlocked, (err) => setError(errorMessage(err)));
  }, []);

  async function toggle(next: boolean) {
    setError(null);
    try {
      await sendToBackground({ type: 'set-page-checks', on: next });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Panel title="Page checks" action={<Switch checked={on} disabled={blocked && !on} onCheckedChange={toggle} />}>
      <PanelText>
        Mark the torrents that qui already has on tracker pages, and add one with a click. While this is off, no page is checked.
      </PanelText>
      <PanelText>
        A check reads the torrent links of the page and asks your qui about them. Page checks never download a .torrent file, so browsing never shows up in a tracker's download log.
      </PanelText>
      {blocked && <PanelText>{PAGE_CHECKS_NEED_A_SECRET_STORE}</PanelText>}
      {error && <Text size="1" color="red">{error}</Text>}
    </Panel>
  );
}

export function PageCheckSitesPanel() {
  const on = usePageChecksOn();
  const [sites, setSites] = useState<Record<string, SiteSettings>>({});

  useEffect(() => {
    allSiteSettings().then(setSites);
    return pageCheckSites.watch(() => {
      allSiteSettings().then(setSites);
    });
  }, []);

  const entries = Object.entries(sites).sort(([a], [b]) => a.localeCompare(b));

  return (
    <Panel title="Sites">
      {!on ? (
        <PanelText>Turn on page checks to check sites.</PanelText>
      ) : entries.length === 0 ? (
        <PanelText>No sites yet. On a tracker page, open the popup and turn on “Check this site automatically”.</PanelText>
      ) : (
        entries.map(([site, settings]) => <SiteRow key={site} site={site} settings={settings} />)
      )}
    </Panel>
  );
}
