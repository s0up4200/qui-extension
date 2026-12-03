import type { ReactNode } from 'react';
import { Box, Card, Flex, Grid, Heading, Tabs, Text } from '@radix-ui/themes';

export interface SettingsTab<Id extends string> {
  id: Id;
  label: string;
  aside: ReactNode;
  main: ReactNode;
}

export function SettingsTabs<Id extends string>({ tabs, value, onChange }: {
  tabs: SettingsTab<Id>[];
  value: Id;
  onChange: (id: Id) => void;
}) {
  return (
    <Box p="6" style={{ maxWidth: 900, margin: '0 auto' }}>
      <Tabs.Root value={value} onValueChange={(next) => onChange(next as Id)}>
        <Tabs.List>
          {tabs.map((tab) => <Tabs.Trigger key={tab.id} value={tab.id}>{tab.label}</Tabs.Trigger>)}
        </Tabs.List>
        {tabs.map((tab) => (
          <Tabs.Content key={tab.id} value={tab.id}>
            <Grid columns={{ initial: '1', md: 'minmax(0, 2fr) minmax(0, 3fr)' }} gap="5" align="start" pt="5">
              <Flex direction="column" gap="4" className="settings-aside">{tab.aside}</Flex>
              <Flex direction="column" gap="4">{tab.main}</Flex>
            </Grid>
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </Box>
  );
}

export function Panel({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <Card>
      <Flex direction="column" gap="3">
        <Flex justify="between" align="center" gap="3" style={{ minHeight: 24 }}>
          <Heading size="3">{title}</Heading>
          {action}
        </Flex>
        {children}
      </Flex>
    </Card>
  );
}

export function PanelText({ children }: { children: ReactNode }) {
  return <Text size="2" color="gray" style={{ lineHeight: 1.6 }}>{children}</Text>;
}

export function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Flex justify="between" align="center" gap="3">
      <Text size="2">{label}</Text>
      {children}
    </Flex>
  );
}
