import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const TRACKER_NAMES = new Set([
  'b2b05c15b1ed7961', '3b1f12a82e6e8d42', 'c1400c51a6aa1493', '2377a625f76d98f9', 'e31d7ce27125e7f4',
  '2725a1e33ec7b770', '7cacdb58305beb1a', '6d54d7f42c1698ce', 'ce9d93c7d0775045', '30875bbe6ced2e51',
  '12636d9ae6d8140a', '25f0b0f6fd8b8323', 'd47139adfdb42dca', '364b0deed999ba65', '0f03cd7c9da257cb',
  'a00ff066d8758358', 'e479f3e86018581c', '24e2b738ef018139', 'f7b05550222fe2cb', '6070ce5dd0199ba9',
  'c8f9ba9c1db431da', '2d615d6f8845c441', '8d1e04676f5f550c', 'd41a696042a955e0', '2c86ad6cb12b352d',
]);

const hashOf = (word: string) => createHash('sha256').update(word).digest('hex').slice(0, 16);

function namesIn(text: string, names: Set<string>): string[] {
  const found = new Set<string>();
  for (const [word] of text.toLowerCase().matchAll(/[a-z0-9]+(?:[-._][a-z0-9]+)*/g)) {
    const parts = word.split(/[-._]/);
    for (let start = 0; start < parts.length; start++) {
      for (let end = start + 1; end <= parts.length; end++) {
        const joined = parts.slice(start, end).join('');
        if (names.has(hashOf(joined))) found.add(joined);
      }
    }
  }
  return [...found];
}

describe('tracker names', () => {
  test('a name counts when its parts sit apart in an address or a file name', () => {
    const names = new Set([hashOf('sometracker')]);

    expect(namesIn('see https://some-tracker.test/torrents', names)).toEqual(['sometracker']);
    expect(namesIn('fixtures/pages/SomeTracker.html', names)).toEqual(['sometracker']);
    expect(namesIn('some tracker', names)).toEqual([]);
  });

  test('no tracked file names a tracker or tracker software; name the page shape instead', () => {
    const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
    const offences: string[] = [];
    for (const file of files) {
      const content = readFileSync(file);
      const text = content.includes(0) ? '' : content.toString('utf8');
      const names = namesIn(`${file}\n${text}`, TRACKER_NAMES);
      if (names.length) offences.push(`${file}: ${names.join(', ')}`);
    }

    expect(offences).toEqual([]);
  });
});
