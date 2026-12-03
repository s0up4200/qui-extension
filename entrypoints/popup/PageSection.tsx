import { useEffect, useState } from 'react';
import { Box, Button, Flex, Switch, Text } from '@radix-ui/themes';
import { browser } from 'wxt/browser';
import { sendToBackground } from '@/lib/messaging';
import { openOptions } from './open-options';
import {
  lastPick,
  PAGE_CHECK_SCRIPT_FILE,
  pageChecks,
  siteOf,
  sitePattern,
  siteSettings,
  type PickOutcome,
} from '@/lib/page-check-sites';
import { errorMessage } from '@/lib/requests';
import type { ClickTarget } from '@/lib/click-targets';
import { ClickTargetPicker } from '@/components/ClickTargetPicker';
import type { PageCheckMessage, PageCheckRun } from '../page-check.content';

const NOT_SCRIPTABLE = 'This page can’t be checked. The browser doesn’t let extensions read it.';

function describeRun(run: PageCheckRun | undefined): string {
  if (!run) return NOT_SCRIPTABLE;
  if (!run.ok) return run.error;
  if (run.rows === 0) return 'No torrent links found on this page.';
  const found = `Checked ${run.checked} of ${run.rows} torrent links. ${run.badges} ${run.badges === 1 ? 'has' : 'have'} a badge.`;
  return run.checked < run.rows ? `${found} The rest are checked as you scroll.` : found;
}

const PICK_LABEL = 'Badges missing?';
const PICK_HINT = 'Click one release name on the page, so the extension knows where this site puts them.';

function describePick(pick: PickOutcome): string | null {
  if (pick.ok) return 'Release names on this site now come from your pick.';
  if (pick.reason === 'cancelled') return null;
  if (pick.reason === 'no-rows') return 'There’s nothing to pick here: this page has no torrent links the extension knows.';
  return 'That pick did not work. Click a release name inside a torrent row.';
}

async function runPageCheck(tabId: number): Promise<PageCheckRun | undefined> {
  const [injection] = await browser.scripting.executeScript({ target: { tabId }, files: [PAGE_CHECK_SCRIPT_FILE] });
  return injection?.result as PageCheckRun | undefined;
}

export function PageSection() {
  const [tabId, setTabId] = useState<number | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [automatic, setAutomatic] = useState(false);
  const [targets, setTargets] = useState<ClickTarget[]>([]);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    async function load() {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!(await pageChecks.getValue())) return;
      const tabSite = siteOf(tab?.url);
      setTabId(tab?.id ?? null);
      setSite(tabSite);
      if (!tabSite) return;
      const [settings, granted, pick] = await Promise.all([
        siteSettings(tabSite),
        browser.permissions.contains({ origins: [sitePattern(tabSite)] }),
        lastPick.getValue(),
      ]);
      setAutomatic(settings.automatic && granted);
      setTargets(settings.clickTargets);
      if (pick?.site === tabSite) {
        setNote(describePick(pick));
        await lastPick.removeValue();
      }
    }
    load();
  }, []);

  async function checkPage() {
    if (tabId === null) return;
    setChecking(true);
    setNote(null);
    setRefused(false);
    try {
      const run = await runPageCheck(tabId);
      setNote(describeRun(run));
      setRefused(run?.ok === true && run.refused);
    } catch {
      setNote(NOT_SCRIPTABLE);
    } finally {
      setChecking(false);
    }
  }

  async function toggleAutomatic(on: boolean) {
    if (!site) return;
    try {
      if (on) {
        const asked = browser.permissions.request({ origins: [sitePattern(site)] });
        await sendToBackground({ type: 'want-automatic-site', site });
        const granted = await asked;
        await sendToBackground({ type: 'set-automatic-site', site, on: granted });
        setAutomatic(granted);
      } else {
        await sendToBackground({ type: 'set-automatic-site', site, on: false });
        setAutomatic(false);
      }
    } catch (err) {
      setNote(errorMessage(err));
    }
  }

  async function pickName() {
    if (tabId === null) return;
    const message: PageCheckMessage = { type: 'page-check-pick' };
    try {
      await browser.tabs.sendMessage(tabId, message).catch(async () => {
        await runPageCheck(tabId);
        await browser.tabs.sendMessage(tabId, message);
      });
      window.close();
    } catch {
      setNote(NOT_SCRIPTABLE);
    }
  }

  if (tabId === null) return null;

  const noteText = note && <Text size="1" style={{ color: 'var(--color-muted)', lineHeight: 1.5 }}>{note}</Text>;

  if (automatic) {
    return (
      <Box
        style={{
          margin: '12px 16px 0',
          background: 'var(--color-surface)',
          borderRadius: 12,
          border: '1px solid var(--color-border)',
          overflow: 'hidden',
        }}
      >
        {site && (
          <Box style={{ padding: '10px 6px 6px', borderBottom: '1px solid var(--color-border)' }}>
            <ClickTargetPicker site={site} targets={targets} />
          </Box>
        )}
        <Flex align="center" justify="between" gap="2" style={{ padding: '8px 14px' }}>
          <Text size="1" style={{ color: 'var(--color-muted)' }}>Checked automatically</Text>
          <Button size="1" variant="ghost" title={PICK_HINT} onClick={pickName}>{PICK_LABEL}</Button>
        </Flex>
        {noteText && <Box style={{ padding: '0 14px 10px' }}>{noteText}</Box>}
      </Box>
    );
  }

  return (
    <Box
      style={{
        margin: '12px 16px 0',
        padding: '12px 14px',
        background: 'var(--color-surface)',
        borderRadius: 12,
        border: '1px solid var(--color-border)',
      }}
    >
      <Flex direction="column" gap="2">
        <Button size="1" onClick={checkPage} disabled={checking}>
          {checking ? 'Checking…' : 'Check this page'}
        </Button>
        {noteText}
        {refused && (
          <Text size="1" style={{ color: 'var(--color-muted)', lineHeight: 1.5 }}>
            Badges for .torrent links need an API key with cross-seed access.{' '}
            <a href="#" onClick={(e) => { e.preventDefault(); openOptions('server'); }} style={{ color: 'var(--color-primary)' }}>
              Open settings
            </a>
          </Text>
        )}
        {site && (
          <>
            <Flex align="center" justify="between">
              <Text size="1" style={{ color: 'var(--color-muted)' }}>Check this site automatically</Text>
              <Switch size="1" checked={automatic} onCheckedChange={toggleAutomatic} />
            </Flex>
            <Button size="1" variant="ghost" title={PICK_HINT} onClick={pickName} style={{ alignSelf: 'flex-start' }}>
              {PICK_LABEL}
            </Button>
          </>
        )}
      </Flex>
    </Box>
  );
}
