import { useEffect, useState } from 'react';
import { Badge, Button, Card, Flex, Heading, Text, TextField } from '@radix-ui/themes';
import { sendToBackground } from '@/lib/messaging';
import { pageCheckSites, type SiteSettings } from '@/lib/page-check-sites';
import { errorMessage } from '@/lib/requests';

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
    <Flex direction="column" gap="2" style={{ paddingTop: 8, borderTop: '1px solid var(--color-border)' }}>
      <Flex align="center" justify="between" gap="2">
        <Text size="2" truncate>{site}</Text>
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
      {error && <Text size="1" color="red">{error}</Text>}
    </Flex>
  );
}

export function PageChecks() {
  const [sites, setSites] = useState<Record<string, SiteSettings>>({});

  useEffect(() => {
    pageCheckSites.getValue().then(setSites);
    return pageCheckSites.watch((value) => setSites(value ?? {}));
  }, []);

  const entries = Object.entries(sites).sort(([a], [b]) => a.localeCompare(b));

  return (
    <Card>
      <Flex direction="column" gap="3">
        <Heading size="3">Page checks</Heading>
        {entries.length === 0 ? (
          <Text size="2" color="gray">
            No sites yet. On a tracker page, open the popup to check that site automatically or to pick where its release names are.
          </Text>
        ) : (
          entries.map(([site, settings]) => <SiteRow key={site} site={site} settings={settings} />)
        )}
      </Flex>
    </Card>
  );
}
