import { expect, test } from 'bun:test';
import { Glob } from 'bun';

const KIT_ONLY = ['Card', 'Grid', 'Heading', 'Tabs'];
const USE_THE_KIT = 'use SettingsTabs and Panel from components/settings-kit.tsx';
const root = `${import.meta.dir}/..`;

function outsideTheKit(file: string, source: string): string[] {
  const found: string[] = [];
  for (const [, namespace, names] of source.matchAll(/import\s+(?:(\*\s+as\s+\w+|\w+)|\{([^}]*)\})\s+from\s+'@radix-ui\/themes'/g)) {
    if (namespace) found.push(`${file} imports all of Radix Themes as ${namespace}: import the parts by name`);
    for (const name of (names ?? '').split(',').map((part) => part.trim().split(/\s+/)[0]!)) {
      if (KIT_ONLY.includes(name)) found.push(`${file} imports ${name}: ${USE_THE_KIT}`);
    }
  }
  for (const [tag] of source.matchAll(/<h[1-6][\s>]/g)) found.push(`${file} writes its own heading ${tag.trim()}: ${USE_THE_KIT}`);
  return found;
}

test('the options page builds its tabs and boxes only with the settings kit', async () => {
  const outside: string[] = [];
  for await (const file of new Glob('entrypoints/options/**/*.tsx').scan(root)) {
    outside.push(...outsideTheKit(file, await Bun.file(`${root}/${file}`).text()));
  }
  expect(outside).toEqual([]);
});

test('the check sees a renamed import, a whole-library import, and a plain heading', () => {
  expect(outsideTheKit('a.tsx', "import { Text, Card as Box2 } from '@radix-ui/themes';")).toHaveLength(1);
  expect(outsideTheKit('a.tsx', "import {\n  Flex,\n  Tabs,\n} from '@radix-ui/themes';")).toHaveLength(1);
  expect(outsideTheKit('a.tsx', "import * as Themes from '@radix-ui/themes';")).toHaveLength(1);
  expect(outsideTheKit('a.tsx', 'const title = <h3 className="x">Sites</h3>;')).toHaveLength(1);
  expect(outsideTheKit('a.tsx', "import { Text, Flex } from '@radix-ui/themes';\nconst row = <header>ok</header>;")).toEqual([]);
});
