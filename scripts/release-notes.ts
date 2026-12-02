import { version } from '../package.json';

const AMO_LIMIT = 3000;

export function releaseNotes(changelog: string, version: string): { github: string; amo: string } {
  const section = changelog.split(/^## /m).find((s) => s.startsWith(`${version} `));
  if (!section) throw new Error(`CHANGELOG.md has no section for ${version}`);

  const parts = section.slice(section.indexOf('\n')).split(/^(?=### )/m).map((p) => p.trim()).filter(Boolean);
  const highlights = parts.find((p) => p.startsWith('### Highlights\n'));
  if (!highlights) throw new Error(`The CHANGELOG.md section for ${version} has no ### Highlights`);

  const bullets = highlights.slice('### Highlights\n'.length).trim();
  const changes = parts.filter((p) => p !== highlights).join('\n\n');
  const amo = bullets.replaceAll('**', '');
  if (amo.length > AMO_LIMIT) throw new Error(`The Highlights are ${amo.length} characters, and AMO allows ${AMO_LIMIT}`);

  return { github: `## Highlights\n\n${bullets}\n\n## Changelog\n\n${changes}\n`, amo };
}

if (import.meta.main) {
  const notes = releaseNotes(await Bun.file('CHANGELOG.md').text(), version);
  await Bun.write('.output/release-notes.md', notes.github);
  await Bun.write('.output/amo-metadata.json', JSON.stringify({ version: { release_notes: { 'en-US': notes.amo } } }));
}
