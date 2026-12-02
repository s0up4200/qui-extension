import { describe, expect, test } from 'bun:test';
import { releaseNotes } from '../scripts/release-notes';

const changelog = `# Changelog

## Unreleased

### Added
- Something not released yet, which needs qui 1.2.0.

## 1.2.0 - 2026-12-01

### Highlights
- **Page badges.** See which torrents qui already holds.
- **Fixes and polish.** Clearer errors.

### Added
- Page badges: the long entry.

### Fixed
- Options: the fixed entry.

## 1.1.0 - 2026-11-01

### Highlights
- **Older release.** Not this one.

### Added
- The older entry.
`;

describe('releaseNotes', () => {
  test('the GitHub notes put the Highlights of the version first, then its changelog', () => {
    expect(releaseNotes(changelog, '1.2.0').github).toBe(`## Highlights

- **Page badges.** See which torrents qui already holds.
- **Fixes and polish.** Clearer errors.

## Changelog

### Added
- Page badges: the long entry.

### Fixed
- Options: the fixed entry.
`);
  });

  test('the Firefox notes are the Highlights alone, without the bold marks', () => {
    expect(releaseNotes(changelog, '1.2.0').amo).toBe(
      '- Page badges. See which torrents qui already holds.\n- Fixes and polish. Clearer errors.',
    );
  });

  test('a version without Highlights fails', () => {
    const highlights = '### Highlights\n- **Page badges.** See which torrents qui already holds.\n- **Fixes and polish.** Clearer errors.\n\n';
    expect(() => releaseNotes(changelog.replace(highlights, ''), '1.2.0')).toThrow('no ### Highlights');
  });

  test('a version without a section fails', () => {
    expect(() => releaseNotes(changelog, '1.3.0')).toThrow('no section for 1.3.0');
  });

  test('Highlights over the AMO limit fail', () => {
    const long = changelog.replace('Clearer errors.', 'x'.repeat(3000));
    expect(() => releaseNotes(long, '1.2.0')).toThrow('AMO allows 3000');
  });
});
