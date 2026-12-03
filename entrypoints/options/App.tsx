import { useState, useEffect } from 'react';
import { Card, Heading, Text, TextField, TextArea, Button, Flex, Box, IconButton, Switch, Grid, ScrollArea, Badge, Tabs } from '@radix-ui/themes';
import { StarFilledIcon, StarIcon, ReloadIcon, CopyIcon, CheckIcon, ExternalLinkIcon, GitHubLogoIcon, ChevronDownIcon, ChevronRightIcon, MagnifyingGlassIcon, GlobeIcon, HeartIcon } from '@radix-ui/react-icons';
import {
  favorites,
  addPaused,
  skipRecheck,
  favoritesOnly,
  crossSeedMenuPosition,
  otherPathMenuPosition,
  savePaths as savePathsStorage,
  enabledInstances as enabledInstancesStorage,
  cachedData as cachedDataStorage,
  enabledInstanceList,
  isFavorite,
  toggleFavorite,
  wantedOptionsTab,
} from '@/lib/storage';
import type { Favorite, CacheData, MenuPosition, OptionsTab } from '@/lib/storage';
import { getRefreshResult, getSaveConnectionResult } from '@/lib/connection-errors';
import type { RefreshResult } from '@/lib/cache';
import { urlToOrigin, requestHostPermission } from '@/lib/permissions';
import { connectionState, loadConnection, normalizeUrl, type Connection } from '@/lib/connection';
import { sendToBackground } from '@/lib/messaging';
import { errorMessage } from '@/lib/requests';
import { PageChecks } from './PageChecks';


function BtcIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="#F7931A">
      <path d="M23.638 14.904c-1.602 6.43-8.113 10.34-14.542 8.736C2.67 22.05-1.244 15.525.362 9.105 1.962 2.67 8.475-1.243 14.9.358c6.43 1.605 10.342 8.115 8.738 14.546zm-6.35-4.613c.24-1.59-.974-2.45-2.64-3.03l.54-2.153-1.315-.33-.525 2.107c-.345-.087-.7-.169-1.053-.25l.53-2.12-1.316-.33-.54 2.155c-.285-.065-.565-.13-.84-.2l.001-.005-1.815-.453-.35 1.407s.975.224.955.238c.535.136.63.494.614.778l-.614 2.465c.037.01.085.025.138.047l-.14-.036-.86 3.45c-.065.162-.23.404-.6.315.013.02-.956-.239-.956-.239l-.652 1.514 1.71.427c.318.08.63.164.938.242l-.545 2.19 1.315.328.54-2.164c.36.1.707.19 1.05.273l-.538 2.156 1.316.33.545-2.19c2.24.427 3.93.254 4.64-1.774.57-1.637-.03-2.58-1.217-3.196.854-.2 1.508-.76 1.68-1.93h.003z" />
    </svg>
  );
}

function EthIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="#627EEA">
      <path d="M11.944 17.97L4.58 13.62 11.943 24l7.37-10.38-7.372 4.35h.003zM12.056 0L4.69 12.223l7.365 4.354 7.365-4.35L12.056 0z" />
    </svg>
  );
}

function LtcIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="#345D9D">
      <path d="M12 0a12 12 0 1012 12A12 12 0 0012 0zm-.262 3.617h2.83a.46.46 0 01.46.46v.09L13.354 12h3.51a.46.46 0 01.45.54l-.36 1.8a.46.46 0 01-.45.38h-4.2l-1.088 4.34h4.8a.46.46 0 01.45.54l-.36 1.8a.46.46 0 01-.45.37H8.454a.46.46 0 01-.45-.54l1.668-6.51-1.9.67-.08.01a.37.37 0 01-.36-.28l-.36-1.46a.46.46 0 01.28-.53l3.1-1.08L12.2 4.08a.46.46 0 01.44-.46z" />
    </svg>
  );
}

function XmrIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="#FF6600">
      <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm0 1.2c5.96 0 10.8 4.84 10.8 10.8 0 1.457-.29 2.848-.816 4.116h-3.084V7.883L12 14.783l-6.9-6.9v8.233H1.97A10.755 10.755 0 011.2 12C1.2 6.04 6.04 1.2 12 1.2zm-4.5 8.383l4.5 4.5 4.5-4.5v6.333h3.15v3.384A10.76 10.76 0 0112 22.8a10.76 10.76 0 01-7.65-3.183v-3.384H7.5V9.583z" />
    </svg>
  );
}

function CoffeeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#FFDD00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 2v2" />
      <path d="M14 2v2" />
      <path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1" />
      <path d="M6 2v2" />
    </svg>
  );
}

function DiscordIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="#5865F2">
      <path d="M20.317 4.37a19.791 19.791 0 00-4.885-1.515.074.074 0 00-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 00-5.487 0 12.64 12.64 0 00-.617-1.25.077.077 0 00-.079-.037A19.736 19.736 0 003.677 4.37a.07.07 0 00-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 00.031.057 19.9 19.9 0 005.993 3.03.078.078 0 00.084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 00-.041-.106 13.107 13.107 0 01-1.872-.892.077.077 0 01-.008-.128 10.2 10.2 0 00.372-.292.074.074 0 01.077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 01.078.01c.12.098.246.198.373.292a.077.077 0 01-.006.127 12.299 12.299 0 01-1.873.892.077.077 0 00-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 00.084.028 19.839 19.839 0 006.002-3.03.077.077 0 00.032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 00-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

const CRYPTO_ADDRESSES = [
  { label: 'BTC', address: 'bc1qfe093kmhvsa436v4ksz0udfcggg3vtnm2tjgem', Icon: BtcIcon },
  { label: 'ETH', address: '0xD8f517c395a68FEa8d19832398d4dA7b45cbc38F', Icon: EthIcon },
  { label: 'LTC', address: 'ltc1q86nx64mu2j22psj378amm58ghvy4c9dw80z88h', Icon: LtcIcon },
  { label: 'XMR', address: '8AMPTPgjmLG9armLBvRA8NMZqPWuNT4US3kQoZrxDDVSU21kpYpFr1UCWmmtcBKGsvDCFA3KTphGXExWb3aHEu67JkcjAvC', Icon: XmrIcon },
];

const ABOUT_LINKS = [
  { label: 'GitHub', href: 'https://github.com/s0up4200', Icon: GitHubLogoIcon },
  { label: 'bowlofsoup.dev', href: 'https://www.bowlofsoup.dev/', Icon: GlobeIcon },
  { label: 'Discord', href: 'https://discord.autobrr.com/qui', Icon: DiscordIcon },
];

const SUPPORT_LINKS = [
  { label: 'GitHub Sponsors', note: 'Monthly or one-time sponsorship via GitHub.', href: 'https://github.com/sponsors/s0up4200', Icon: GitHubLogoIcon },
  { label: 'Ko-fi', note: 'One-time or monthly support.', href: 'https://ko-fi.com/s0up4200', Icon: HeartIcon },
  { label: 'Buy Me a Coffee', note: 'Quick one-time support.', href: 'https://buymeacoffee.com/s0up4200', Icon: CoffeeIcon },
];

type Status = 'idle' | 'saving' | 'testing' | 'refreshing' | 'success' | 'error';

function PositionSelect({ label, offLabel, value, onChange }: {
  label: string;
  offLabel: string;
  value: MenuPosition;
  onChange: (value: MenuPosition) => void;
}) {
  return (
    <Flex asChild justify="between" align="center">
      <label>
        <Text size="2">{label}</Text>
        <select
          value={value}
          onChange={(e) => onChange(e.target.value as MenuPosition)}
          style={{
            padding: '4px 8px',
            borderRadius: 'var(--radius-2)',
            background: 'var(--color-surface)',
            color: 'var(--color-text)',
            border: '1px solid var(--gray-a6)',
          }}
        >
          <option value="top">Top</option>
          <option value="bottom">Bottom</option>
          <option value="disabled">{offLabel}</option>
        </select>
      </label>
    </Flex>
  );
}

export default function App() {
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');
  const [needsPermission, setNeedsPermission] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<OptionsTab>('server');
  const [cachedData, setCachedData] = useState<CacheData | null>(null);
  const [favs, setFavs] = useState<Favorite[]>([]);
  const [paused, setPaused] = useState(false);
  const [skipCheck, setSkipCheck] = useState(false);
  const [savePathsText, setSavePathsText] = useState('');
  const [enabledInstanceIds, setEnabledInstanceIds] = useState<string[] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [expandedInstances, setExpandedInstances] = useState<Set<string>>(new Set());
  const [favsOnly, setFavsOnly] = useState(false);
  const [crossSeedPosition, setCrossSeedPosition] = useState<MenuPosition>('top');
  const [otherPathPosition, setOtherPathPosition] = useState<MenuPosition>('disabled');
  const [proxyAuthExpanded, setProxyAuthExpanded] = useState(false);
  const [authUsername, setAuthUsername] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [savedConnection, setSavedConnection] = useState<Connection>({
    url: '',
    apiKey: '',
    authUsername: '',
    authPassword: '',
  });

  useEffect(() => {
    async function load() {
      const [
        saved,
        state,
        savedFavs,
        savedPaused,
        savedSkip,
        savedSavePaths,
        savedFavsOnly,
        savedCrossSeedPosition,
        savedOtherPathPosition,
        savedEnabledInstances,
      ] = await Promise.all([
        loadConnection(),
        connectionState(),
        favorites.getValue(),
        addPaused.getValue(),
        skipRecheck.getValue(),
        savePathsStorage.getValue(),
        favoritesOnly.getValue(),
        crossSeedMenuPosition.getValue(),
        otherPathMenuPosition.getValue(),
        enabledInstancesStorage.getValue(),
      ]);
      setUrl(saved.url);
      setKey(saved.apiKey);
      setNeedsPermission(state === 'no-access');
      setFavs(savedFavs);
      setPaused(savedPaused);
      setSkipCheck(savedSkip);
      setSavePathsText(savedSavePaths.join('\n'));
      setFavsOnly(savedFavsOnly);
      setCrossSeedPosition(savedCrossSeedPosition);
      setOtherPathPosition(savedOtherPathPosition);
      setEnabledInstanceIds(savedEnabledInstances);
      setAuthUsername(saved.authUsername);
      setAuthPassword(saved.authPassword);
      setSavedConnection(saved);
      if (saved.authUsername || saved.authPassword) {
        setProxyAuthExpanded(true);
      }

      const data = await cachedDataStorage.getValue();
      setCachedData(data);
      // Expand all instances by default
      setExpandedInstances(new Set(data.instances.map((i) => i.id)));
      setTab((await wantedOptionsTab.getValue()) ?? (state === 'ready' ? 'menu' : 'server'));
      await wantedOptionsTab.removeValue();
      setLoading(false);
    }
    load();
    return wantedOptionsTab.watch((wanted) => {
      if (!wanted) return;
      setTab(wanted);
      wantedOptionsTab.removeValue();
    });
  }, []);

  function showTab(next: OptionsTab) {
    setTab(next);
    if (status === 'success' || status === 'error') {
      setStatus('idle');
      setMessage('');
    }
  }

  const allInstanceIds = cachedData?.instances.map((instance) => instance.id) ?? [];
  const enabledInstances = enabledInstanceList(cachedData?.instances ?? [], enabledInstanceIds);
  const enabledInstanceSet = new Set(enabledInstances.map((instance) => instance.id));

  const q = filter.toLowerCase();
  const filteredInstances = enabledInstances.filter((instance) =>
    instance.name.toLowerCase().includes(q)
    || (cachedData?.categoriesByInstance[instance.id] ?? []).some((cat) => cat.name.toLowerCase().includes(q)),
  );

  function toggleExpanded(instanceId: string) {
    setExpandedInstances((prev) => {
      const next = new Set(prev);
      if (next.has(instanceId)) {
        next.delete(instanceId);
      } else {
        next.add(instanceId);
      }
      return next;
    });
  }

  function filteredCategories(instanceId: string) {
    const categories = cachedData?.categoriesByInstance[instanceId] || [];
    const q = filter.toLowerCase();
    if (!q) return categories;
    return categories.filter((cat) => cat.name.toLowerCase().includes(q));
  }

  const isDirty =
    normalizeUrl(url) !== normalizeUrl(savedConnection.url)
    || key !== savedConnection.apiKey
    || authUsername !== savedConnection.authUsername
    || authPassword !== savedConnection.authPassword;

  async function showCache(): Promise<void> {
    const data = await cachedDataStorage.getValue();
    setCachedData(data);
    setExpandedInstances(new Set(data.instances.map((i) => i.id)));
  }

  async function refreshAndUpdateCache(): Promise<RefreshResult> {
    const result = await sendToBackground({ type: 'refresh-cache' });
    await showCache();
    return result;
  }

  async function handleSave() {
    setStatus('saving');
    setMessage('');

    const origin = urlToOrigin(url);
    if (!origin) {
      setStatus('error');
      setMessage('Invalid URL format');
      return;
    }

    // Must be the first await, or the user gesture is lost.
    if (!(await requestHostPermission(url))) {
      setStatus('error');
      setMessage('Access to the server was denied. Settings were not saved.');
      return;
    }
    setNeedsPermission(false);
    setMessage('Saving...');

    try {
      const { failedInstances } = await sendToBackground({
        type: 'save-connection', url, apiKey: key, authUsername, authPassword,
      });
      const result = getSaveConnectionResult(null, failedInstances);
      setStatus(result.status);
      setMessage(result.message);
    } catch (err) {
      const result = getSaveConnectionResult(err);
      setStatus(result.status);
      setMessage(result.message);
    } finally {
      // A failed refresh still saved the settings, and a new address emptied the cache.
      setSavedConnection(await loadConnection());
      await showCache();
    }
  }

  async function handleTest() {
    setStatus('testing');
    setMessage('Testing connection...');

    try {
      await sendToBackground({ type: 'test-connection' });
      setStatus('success');
      setMessage('Connected! Found qui server.');
    } catch (err) {
      setStatus('error');
      setMessage(errorMessage(err));
    }
  }

  async function handleRefresh() {
    setStatus('refreshing');
    setMessage('Refreshing...');

    try {
      const { failedInstances } = await refreshAndUpdateCache();
      const result = getRefreshResult(failedInstances);
      setStatus(result.status);
      setMessage(result.message);
    } catch (err) {
      setStatus('error');
      setMessage(errorMessage(err));
    }
  }

  async function toggle(instanceId: string, category: string) {
    const next = toggleFavorite(favs, instanceId, category);
    await favorites.setValue(next);
    setFavs(next);
  }

  async function handlePausedChange(checked: boolean) {
    setPaused(checked);
    await addPaused.setValue(checked);
  }

  async function handleSkipChange(checked: boolean) {
    setSkipCheck(checked);
    await skipRecheck.setValue(checked);
  }

  // One path per line. Drop blank lines, trim, collapse duplicates.
  function parseSavePaths(text: string): string[] {
    return [...new Set(text.split('\n').map((p) => p.trim()).filter(Boolean))];
  }

  async function handleSavePathsChange(text: string) {
    setSavePathsText(text);
    await savePathsStorage.setValue(parseSavePaths(text));
  }

  function handleSavePathsBlur() {
    setSavePathsText(parseSavePaths(savePathsText).join('\n'));
  }

  async function handleFavsOnlyChange(checked: boolean) {
    setFavsOnly(checked);
    await favoritesOnly.setValue(checked);
  }

  async function handleCrossSeedPositionChange(value: MenuPosition) {
    setCrossSeedPosition(value);
    await crossSeedMenuPosition.setValue(value);
  }

  async function handleOtherPathPositionChange(value: MenuPosition) {
    setOtherPathPosition(value);
    await otherPathMenuPosition.setValue(value);
  }

  function normalizeEnabledSelection(nextSelected: Set<string>): string[] | null {
    if (nextSelected.size === 0) return [];
    if (nextSelected.size === allInstanceIds.length) return null;
    return Array.from(nextSelected);
  }

  async function updateEnabledInstances(nextSelected: Set<string>): Promise<void> {
    const normalized = normalizeEnabledSelection(nextSelected);
    await enabledInstancesStorage.setValue(normalized);
    setEnabledInstanceIds(normalized);
  }

  async function handleInstanceToggle(instanceId: string, checked: boolean): Promise<void> {
    const nextSelected = new Set(enabledInstanceSet);
    if (checked) {
      nextSelected.add(instanceId);
    } else {
      nextSelected.delete(instanceId);
    }
    await updateEnabledInstances(nextSelected);
  }

  async function handleSelectAllInstances(): Promise<void> {
    await updateEnabledInstances(new Set(allInstanceIds));
  }

  async function handleClearAllInstances(): Promise<void> {
    await updateEnabledInstances(new Set());
  }

  async function handleCopy(address: string) {
    await navigator.clipboard.writeText(address);
    setCopied(address);
    setTimeout(() => setCopied(null), 2000);
  }

  function statusColor(): 'green' | 'red' | 'gray' {
    if (status === 'success') return 'green';
    if (status === 'error') return 'red';
    return 'gray';
  }

  if (loading) {
    return (
      <Box p="6" style={{ maxWidth: 900, margin: '0 auto' }}>
        <Text color="gray">Loading...</Text>
      </Box>
    );
  }

  return (
    <Box p="6" style={{ maxWidth: 900, margin: '0 auto' }}>
      <Tabs.Root value={tab} onValueChange={(next) => showTab(next as OptionsTab)}>
        <Tabs.List>
          <Tabs.Trigger value="server">Server</Tabs.Trigger>
          <Tabs.Trigger value="menu">Menu</Tabs.Trigger>
          <Tabs.Trigger value="page-checks">Page checks</Tabs.Trigger>
          <Tabs.Trigger value="support">Support</Tabs.Trigger>
        </Tabs.List>

        <Box pt="5">
          <Tabs.Content value="server">
            <Grid columns={{ initial: '1', md: '1fr 1fr' }} gap="5" align="start">
              <Card>
                <Flex direction="column" gap="4">
                  <Heading size="3">Server</Heading>

                  <Flex direction="column" gap="1">
                    <Text size="2" color="gray">Server URL</Text>
                    <TextField.Root
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="http://localhost:7476"
                    />
                  </Flex>

                  <Flex direction="column" gap="1">
                    <Text size="2" color="gray">API Key</Text>
                    <TextField.Root
                      type="password"
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                      placeholder="your-api-key"
                    />
                  </Flex>

                  <Flex direction="column" gap="2">
                    <Flex
                      align="center"
                      gap="2"
                      onClick={() => setProxyAuthExpanded(!proxyAuthExpanded)}
                      style={{ cursor: 'pointer' }}
                    >
                      {proxyAuthExpanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
                      <Text size="2" color="gray">Basic Auth</Text>
                    </Flex>

                    {proxyAuthExpanded && (
                      <Flex direction="column" gap="2" pl="4">
                        <Flex direction="column" gap="1">
                          <Text size="1" color="gray">Username</Text>
                          <TextField.Root
                            value={authUsername}
                            onChange={(e) => setAuthUsername(e.target.value)}
                            placeholder="proxy username"
                          />
                        </Flex>
                        <Flex direction="column" gap="1">
                          <Text size="1" color="gray">Password</Text>
                          <TextField.Root
                            type="password"
                            value={authPassword}
                            onChange={(e) => setAuthPassword(e.target.value)}
                            placeholder="proxy password"
                          />
                        </Flex>
                        <Text size="1" color="gray">
                          Optional. Sends Authorization header for HTTP Basic Auth.
                        </Text>
                      </Flex>
                    )}
                  </Flex>

                  {needsPermission && (
                    <Flex direction="column" gap="2">
                      <Text size="2" color="red">
                        qui needs permission to reach {savedConnection.url}. Grant access to reconnect.
                      </Text>
                      <Button color="red" onClick={handleSave}>
                        Grant access
                      </Button>
                    </Flex>
                  )}

                  <Flex gap="3">
                    <Button onClick={handleSave} disabled={status === 'saving'}>
                      Save
                    </Button>
                    <Button
                      variant="soft"
                      onClick={handleTest}
                      disabled={status === 'saving' || status === 'testing' || isDirty}
                    >
                      Test Connection
                    </Button>
                  </Flex>
                  {isDirty && (
                    <Text size="1" color="gray">
                      Save settings to enable connection testing.
                    </Text>
                  )}

                  {message && (
                    <Text size="2" color={statusColor()}>
                      {message}
                    </Text>
                  )}

                  <Text size="1" color="gray">
                    Needs qBittorrent 5.0 or newer: folder suggestions in “Other path…”, and blue page badges for .torrent links.
                  </Text>
                </Flex>
              </Card>

              <Card>
                <Flex direction="column" gap="3">
                  <Flex justify="between" align="center">
                    <Heading size="3">Instances</Heading>
                    <Button
                      variant="soft"
                      size="1"
                      onClick={handleRefresh}
                      disabled={status === 'saving' || status === 'refreshing'}
                    >
                      <ReloadIcon />
                      Refresh
                    </Button>
                  </Flex>
                  {!cachedData || cachedData.instances.length === 0 ? (
                    <Text size="2" color="gray">
                      No instances found. Configure server and click Refresh.
                    </Text>
                  ) : (
                    <Flex direction="column" gap="2">
                      {cachedData.instances.map((instance) => {
                        const count = (cachedData.categoriesByInstance[instance.id] ?? []).length;
                        return (
                          <Flex key={instance.id} align="center" justify="between" gap="3">
                            <Text size="2" truncate>{instance.name}</Text>
                            <Text size="1" color="gray">{count} {count === 1 ? 'category' : 'categories'}</Text>
                          </Flex>
                        );
                      })}
                    </Flex>
                  )}
                  <Text size="1" color="gray">
                    The qBittorrent instances that qui reports. Choose the ones for the context menu in the Menu tab.
                  </Text>
                </Flex>
              </Card>
            </Grid>
          </Tabs.Content>


          

          <Tabs.Content value="menu">
            <Grid columns={{ initial: '1', md: '320px 1fr' }} gap="5">
              <Flex direction="column" gap="4" className="options-left-column">
                <Card>
                  <Flex direction="column" gap="3">
                    <Heading size="3">Menu</Heading>

                    <PositionSelect label="Cross-seed menu" offLabel="Disabled" value={crossSeedPosition} onChange={handleCrossSeedPositionChange} />
                    <PositionSelect label="Other path… in menu" offLabel="Off" value={otherPathPosition} onChange={handleOtherPathPositionChange} />

                    <Flex justify="between" align="center">
                      <Text size="2">Instances in context menu</Text>
                      <Flex align="center" gap="2">
                        <Button
                          size="1"
                          variant="ghost"
                          onClick={handleSelectAllInstances}
                          disabled={!cachedData || cachedData.instances.length === 0}
                        >
                          All
                        </Button>
                        <Button
                          size="1"
                          variant="ghost"
                          onClick={handleClearAllInstances}
                          disabled={!cachedData || cachedData.instances.length === 0}
                        >
                          None
                        </Button>
                      </Flex>
                    </Flex>

                    {!cachedData || cachedData.instances.length === 0 ? (
                      <Text size="2" color="gray">
                        No instances found. Configure server and click Refresh.
                      </Text>
                    ) : (
                      <Flex direction="column" gap="2">
                        {cachedData.instances.map((instance) => (
                          <Flex key={instance.id} align="center" justify="between">
                            <Text size="2">{instance.name}</Text>
                            <Switch
                              size="1"
                              checked={enabledInstanceSet.has(instance.id)}
                              onCheckedChange={(checked) => handleInstanceToggle(instance.id, checked)}
                            />
                          </Flex>
                        ))}
                      </Flex>
                    )}

                  </Flex>
                </Card>

                <Card>
                  <Flex direction="column" gap="3">
                    <Heading size="3">Save paths</Heading>
                    <Text size="2" color="gray">
                      One absolute path per line. Each path is added to every instance in the context menu.
                    </Text>
                    <TextArea
                      size="2"
                      rows={4}
                      value={savePathsText}
                      onChange={(e) => handleSavePathsChange(e.target.value)}
                      onBlur={handleSavePathsBlur}
                      placeholder={'/data/downloads/movies\nD:\\Downloads\\Music'}
                      spellCheck={false}
                    />
                  </Flex>
                </Card>

                <Card>
                  <Flex direction="column" gap="3">
                    <Heading size="3">Torrent Settings</Heading>

                    <Flex justify="between" align="center">
                      <Text size="2">Add as paused</Text>
                      <Switch checked={paused} onCheckedChange={handlePausedChange} />
                    </Flex>

                    <Flex justify="between" align="center">
                      <Text size="2">Skip recheck</Text>
                      <Switch checked={skipCheck} onCheckedChange={handleSkipChange} />
                    </Flex>

                  </Flex>
                </Card>
              </Flex>

            <Flex direction="column" gap="3">
              <Flex justify="between" align="center" gap="3">
                <Heading size="3">Favorites</Heading>
                <Flex align="center" gap="2" style={{ flex: 1 }}>
                  <TextField.Root
                    size="2"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter..."
                    style={{ flex: 1 }}
                  >
                    <TextField.Slot>
                      <MagnifyingGlassIcon height="14" width="14" />
                    </TextField.Slot>
                  </TextField.Root>
                  <Button
                    variant="soft"
                    size="2"
                    onClick={handleRefresh}
                    disabled={status === 'saving' || status === 'refreshing'}
                  >
                    <ReloadIcon />
                    Refresh
                  </Button>
                </Flex>
              </Flex>

              <Flex align="center" gap="2" px="2">
                <Switch size="1" checked={favsOnly} onCheckedChange={handleFavsOnlyChange} />
                <Text size="1" color="gray">Only show favorites in context menu</Text>
              </Flex>

              {message && (
                <Text size="2" color={statusColor()} style={{ padding: '0 8px' }}>
                  {message}
                </Text>
              )}

              <ScrollArea className="options-favorites-scroll">
                {!cachedData || cachedData.instances.length === 0 ? (
                  <Text size="2" color="gray">
                    No instances found. Configure server and click Refresh.
                  </Text>
                ) : enabledInstances.length === 0 ? (
                  <Text size="2" color="gray">
                    No instances selected. Enable at least one instance in Menu.
                  </Text>
                ) : filteredInstances.length === 0 ? (
                  <Text size="2" color="gray">
                    No matches for "{filter}"
                  </Text>
                ) : (
                  <Flex direction="column" gap="2">
                    {filteredInstances.map((instance) => {
                      const categories = filteredCategories(instance.id);
                      const allCategories = cachedData.categoriesByInstance[instance.id] || [];
                      const isExpanded = expandedInstances.has(instance.id);
                      const rows = [{ category: '' }, ...categories.map((cat) => ({ category: cat.name }))];

                      return (
                        <Flex key={instance.id} direction="column">
                          <Flex
                            align="center"
                            gap="2"
                            py="2"
                            px="2"
                            onClick={() => toggleExpanded(instance.id)}
                            className="options-instance-header"
                          >
                            {isExpanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
                            <Text size="2" weight="medium" style={{ flex: 1 }}>
                              {instance.name}
                            </Text>
                            <Badge size="1" variant="soft" color="gray">
                              {allCategories.length + 1}
                            </Badge>
                          </Flex>

                          {isExpanded && (
                            <Flex direction="column" pl="6">
                              {rows.map((row) => (
                                <Flex
                                  key={`${instance.id}-${row.category}`}
                                  align="center"
                                  justify="between"
                                  py="1"
                                  px="2"
                                  className="options-category-row"
                                >
                                  <Text size="2" color="gray">
                                    {row.category || '(No category)'}
                                  </Text>
                                  <IconButton
                                    variant="ghost"
                                    size="1"
                                    onClick={() => toggle(instance.id, row.category)}
                                  >
                                    {isFavorite(favs, instance.id, row.category)
                                      ? <StarFilledIcon color="var(--yellow-9)" />
                                      : <StarIcon />
                                    }
                                  </IconButton>
                                </Flex>
                              ))}
                            </Flex>
                          )}
                        </Flex>
                      );
                    })}
                  </Flex>
                )}
              </ScrollArea>
            </Flex>
            </Grid>
          </Tabs.Content>

          <Tabs.Content value="page-checks">
            <PageChecks />
          </Tabs.Content>

          <Tabs.Content value="support">
            <Grid columns={{ initial: '1', md: '1fr 1fr' }} gap="5" align="start">
              <Card>
                <Flex direction="column" gap="3">
                  <Flex align="baseline" gap="2">
                    <Heading size="3">soup</Heading>
                    <Text size="2" color="gray">@s0up4200</Text>
                  </Flex>
                  <Text size="2" color="gray" style={{ lineHeight: 1.6 }}>
                    Software developer from Norway, building open-source tools in the self-hosted space. Creator of qui and maintainer in the autobrr ecosystem.
                  </Text>
                  <Text size="2" color="gray" style={{ lineHeight: 1.6 }}>
                    Dad of two. When I'm not writing code or chasing kids, I'm probably tweaking my home infrastructure or diving into yet another side project.
                  </Text>
                  <Flex direction="column" gap="2" pt="1">
                    {ABOUT_LINKS.map(({ label, href, Icon }) => (
                      <Flex key={href} asChild align="center" gap="2">
                        <a href={href} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                          <Icon />
                          <Text size="2">{label}</Text>
                          <ExternalLinkIcon color="var(--gray-9)" />
                        </a>
                      </Flex>
                    ))}
                  </Flex>
                </Flex>
              </Card>

              <Card>
                <Flex direction="column" gap="3">
                  <Heading size="3">Support my open source work</Heading>
                  <Text size="2" color="gray" style={{ lineHeight: 1.6 }}>
                    This extension is free. If it saves you time, a tip helps me keep building it.
                  </Text>
                  <Flex direction="column" gap="3">
                    {SUPPORT_LINKS.map(({ label, note, href, Icon }) => (
                      <Flex key={href} asChild align="center" gap="2">
                        <a href={href} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                          <Icon />
                          <Flex direction="column" style={{ flex: 1, minWidth: 0 }}>
                            <Text size="2">{label}</Text>
                            <Text size="1" color="gray">{note}</Text>
                          </Flex>
                          <ExternalLinkIcon color="var(--gray-9)" />
                        </a>
                      </Flex>
                    ))}
                  </Flex>
                  <Flex direction="column" gap="2" pt="2" style={{ borderTop: '1px solid var(--gray-a5)' }}>
                    {CRYPTO_ADDRESSES.map(({ label, address, Icon }) => (
                      <Flex key={label} align="center" gap="2">
                        <Icon />
                        <Text size="1" weight="medium" style={{ minWidth: 28 }}>{label}</Text>
                        <Text size="1" color="gray" style={{ fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                          {address}
                        </Text>
                        <IconButton variant="ghost" size="1" onClick={() => handleCopy(address)}>
                          {copied === address ? <CheckIcon color="var(--green-9)" /> : <CopyIcon />}
                        </IconButton>
                      </Flex>
                    ))}
                  </Flex>
                </Flex>
              </Card>
            </Grid>
          </Tabs.Content>
        </Box>
      </Tabs.Root>
    </Box>
  );
}
