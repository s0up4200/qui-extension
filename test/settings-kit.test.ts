import { expect, test } from 'bun:test';
import { Glob } from 'bun';

const KIT_ONLY = ['Card', 'Grid', 'Heading', 'Tabs'];

test('the options page builds its tabs and boxes only with the settings kit', async () => {
  const outside: string[] = [];
  for await (const file of new Glob('entrypoints/options/*.tsx').scan(`${import.meta.dir}/..`)) {
    const source = await Bun.file(`${import.meta.dir}/../${file}`).text();
    const names = /import \{([^}]*)\} from '@radix-ui\/themes'/.exec(source)?.[1]?.split(',').map((name) => name.trim()) ?? [];
    for (const name of names.filter((n) => KIT_ONLY.includes(n))) {
      outside.push(`${file} imports ${name}: use SettingsTabs and Panel from components/settings-kit.tsx`);
    }
  }
  expect(outside).toEqual([]);
});
