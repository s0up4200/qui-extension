import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { commentSources, readLayout, type KnownRow } from '../lib/page-layouts';
import { torrentSource } from '../lib/torrent-links';

function page(url: string, body: string) {
  const window = new Window({ url });
  window.document.write(`<!DOCTYPE html><html><body>${body}</body></html>`);
  const document = window.document as unknown as Document;
  const layout = readLayout(document);
  const link = (href: string) => {
    const found = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].find((a) => a.getAttribute('href') === href);
    if (!found) throw new Error(`no link ${href}`);
    const torrent = layout.torrentLink(found);
    return torrent && {
      row: torrent.row.id,
      anchor: torrent.anchor.id || torrent.anchor.localName,
      label: torrent.label && (torrent.label.id || torrent.label.localName),
      magnet: torrent.magnet,
      fileUrl: torrent.fileUrl,
      fileListId: torrent.fileListId,
      source: torrent.source,
    };
  };
  const known = (row: string): KnownRow => {
    const element = document.getElementById(row)!;
    const found: KnownRow = { element, urls: new Set() };
    for (const a of element.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const torrent = layout.torrentLink(a);
      if (!torrent) continue;
      if (!torrent.details) (found.urls as Set<string>).add(a.href);
      found.magnet ??= torrent.magnet;
      found.fileListId ??= torrent.fileListId;
    }
    return found;
  };
  const named = (row: string, selector = ''): { name?: string; element?: string; fileListId?: string } | null => {
    const found = layout.rowName(known(row), selector);
    return found && ('fileListId' in found ? found : { name: found.name, element: found.element?.id });
  };
  const sized = (row: string) => layout.rowSize(document.getElementById(row)!, undefined);
  return { layout, link, named, sized };
}

const LIST = 'https://tracker.test/torrents?page=2';

describe('torrentLink', () => {
  test('knows each shape of torrent link', () => {
    const { link } = page(LIST, `<table><tr id="row">
      <td><a href="magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&amp;dn=Some.Film.2020&amp;xl=10">M</a></td>
      <td><a href="https://tracker.test/dl/Some.Show.S01.torrent?passkey=x">T</a></td>
      <td><a href="https://tracker.test/torrents/download/123">D</a></td>
      <td><a href="https://tracker.test/download/some-film-2025-1080p-web-dl-grp.501">F</a></td>
    </tr></table>`);

    expect(link('magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&dn=Some.Film.2020&xl=10')).toMatchObject({
      row: 'row', magnet: { hash: 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a', name: 'Some.Film.2020', size: { bytes: 10, margin: 0 } },
    });
    for (const [href, source] of [
      ['https://tracker.test/dl/Some.Show.S01.torrent?passkey=x', undefined],
      ['https://tracker.test/torrents/download/123', 'tracker.test:123'],
      ['https://tracker.test/download/some-film-2025-1080p-web-dl-grp.501', 'tracker.test:501'],
    ] as const) {
      expect(link(href)).toMatchObject({ row: 'row', fileUrl: href, fileListId: undefined, source });
    }
  });

  test('a numbered details link makes a row of its own', () => {
    const { link } = page(LIST, `<table><tr id="row"><td><a href="https://tracker.test/torrents/123">a</a></td></tr></table>`);

    expect(link('https://tracker.test/torrents/123')).toMatchObject({ row: 'row', anchor: 'a', fileUrl: undefined });
  });

  test('a link to another host is no torrent link, whatever its shape', () => {
    const elsewhere = [
      'https://files.elsewhere.test/screens.torrent',
      'https://elsewhere.test/torrents/download/123',
      'https://elsewhere.test/torrents/123',
      'https://elsewhere.test/download/some-film-2025-1080p-web-dl-grp.501',
      'https://elsewhere.test/torrents.php?action=download&id=99',
    ];
    const { link } = page(LIST, elsewhere.map((href) => `<a href="${href.replace('&', '&amp;')}">x</a>`).join(''));

    for (const href of elsewhere) expect(link(href)).toBeNull();
  });

  test('ignores links that are not torrents', () => {
    const { link } = page(LIST, `
      <a href="https://tracker.test/torrents/some-film-2025-1080p-web-dl-grp.501">b</a>
      <a href="https://tracker.test/download/">c</a>
      <a href="/torrents.php?action=filelist&amp;id=99">d</a>
      <a href="javascript:void(0)">e</a>`);

    for (const href of [
      'https://tracker.test/torrents/some-film-2025-1080p-web-dl-grp.501',
      'https://tracker.test/download/',
      '/torrents.php?action=filelist&id=99',
      'javascript:void(0)',
    ]) {
      expect(link(href)).toBeNull();
    }
  });

  test('an album download names its file list and puts the badge after the row name that follows its link group', () => {
    const body = `<table><tr id="row"><td><span id="group">[ <a href="torrents.php?action=download&amp;id=99&amp;torrent_pass=x">DL</a> ]</span>
      &raquo; <a id="name" href="torrents.php?id=5&amp;torrentid=99">FLAC / Lossless / WEB</a></td></tr></table>`;
    const link = 'torrents.php?action=download&id=99&torrent_pass=x';

    expect(page('https://album.test/torrents.php?id=5', body).link(link)).toMatchObject({
      row: 'row', anchor: 'group', label: 'name', fileListId: '99', source: 'album.test:99',
    });
    expect(page('https://album.test/torrents.php?searchstr=x', body).link(link)).toMatchObject({
      row: 'row', anchor: 'group', label: 'name', fileListId: undefined, source: 'album.test:99',
    });
  });

  test('an album download that spends a token, sits on another site, or has no plain number is no download link', () => {
    const { link } = page('https://album.test/torrents.php?id=5', `<table><tr id="row"><td>
      <a href="torrents.php?action=download&amp;id=99&amp;usetoken=1">FL</a>
      <a href="https://elsewhere.test/torrents.php?action=download&amp;id=99">DL</a>
      <a href="torrents.php?action=download&amp;id=abc%26x">DL</a>
      <a href="torrents.php?action=download&amp;id=99">DL</a>
    </td></tr></table>`);

    for (const href of [
      'torrents.php?action=download&id=99&usetoken=1',
      'https://elsewhere.test/torrents.php?action=download&id=99',
      'torrents.php?action=download&id=abc%26x',
    ]) {
      expect(link(href)).toBeNull();
    }
    expect(link('torrents.php?action=download&id=99')).toMatchObject({ row: 'row', fileListId: '99' });
  });

  test('an album download with no row name after its link group puts the badge after the group', () => {
    const body = `<table><tr id="row"><td><span id="group">[ <a href="torrents.php?action=download&amp;id=99">DL</a> ]</span></td></tr></table>`;

    expect(page('https://album.test/torrents.php?id=5', body).link('torrents.php?action=download&id=99')).toMatchObject({ anchor: 'group', label: undefined });
  });
});

describe('rowName', () => {
  test('takes a row name from the pick, then the row, then the magnet, then the file list, then a guess', () => {
    const cells = {
      picked: '<td><span id="picked">Picked.Name.2020.1080p.WEB-DL-GRP</span></td>',
      magnet: '<td><a href="magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&amp;dn=Magnet.Name.2020.1080p.WEB-DL-GRP">M</a></td>',
      fileList: '<td><a href="torrents.php?action=download&amp;id=99">DL</a></td>',
      guessed: '<td><a id="guessed" href="torrents.php?id=5&amp;torrentid=99">Guessed.Name.2020.1080p.WEB-DL-GRP</a></td>',
    };
    const row = (stated: boolean, ...parts: (keyof typeof cells)[]) =>
      `<table><tr id="row"${stated ? ' data-releasename="Stated.Name.2020.1080p.WEB-DL-GRP"' : ''}>${parts.map((p) => cells[p]).join('')}</tr></table>`;
    const album = 'https://album.test/torrents.php?id=5';

    expect(page(album, row(true, 'picked', 'magnet', 'fileList')).named('row', '#picked')).toEqual({ name: 'Picked.Name.2020.1080p.WEB-DL-GRP', element: 'picked' });
    expect(page(album, row(true, 'picked', 'magnet', 'fileList')).named('row')?.name).toBe('Stated.Name.2020.1080p.WEB-DL-GRP');
    expect(page(album, row(false, 'picked', 'magnet', 'fileList')).named('row')).toEqual({ name: 'Magnet.Name.2020.1080p.WEB-DL-GRP', element: undefined });
    expect(page(album, row(false, 'fileList', 'guessed')).named('row')).toEqual({ fileListId: '99' });
    expect(page(album, row(false, 'fileList', 'guessed')).named('row', '#picked')).toEqual({ fileListId: '99' });
    expect(page(LIST, `<table><tr id="row"><td><a id="guessed" href="/torrents/9">Guessed.Name.2020.1080p.WEB-DL-GRP</a></td>
      <td><a href="/torrents/download/9">DL</a></td></tr></table>`).named('row')).toEqual({ name: 'Guessed.Name.2020.1080p.WEB-DL-GRP', element: 'guessed' });
  });

  const FORMAT_ROW = `<h1><a href="/title/1">Some Film</a> <a href="/year">2025</a></h1>
    <table><tr id="row">
      <td><a id="name" href="https://format.test/torrents/some-film-2025-proper-1080p-web-dl-h264-grp.7"> H.264 / MKV / WEB-DL / 1080p / GRP </a></td>
      <td><a href="https://format.test/download/some-film-2025-proper-1080p-web-dl-h264-grp.7">DL</a></td>
    </tr></table>`;

  test('builds a name from the heading, the tags in the address, and a format line', () => {
    const { named } = page('https://format.test/library/title/1', FORMAT_ROW);

    expect(named('row')).toEqual({ name: 'Some Film 2025 PROPER H.264 MKV WEB-DL 1080p-GRP', element: 'name' });
    expect(named('row', '#name')).toEqual({ name: 'Some Film 2025 PROPER H.264 MKV WEB-DL 1080p-GRP', element: 'name' });
  });

  test('keeps a short line under a format-line address as it is', () => {
    const { named } = page('https://format.test/library/title/1', FORMAT_ROW.replace(' H.264 / MKV / WEB-DL / 1080p / GRP ', 'Extras / GRP'));

    expect(named('row')?.name ?? null).not.toContain('Some Film');
  });

  test('keeps a slash-separated name that is not a format line', () => {
    const { named } = page(LIST, `<h1>Torrents</h1><table><tr id="row">
      <td><a href="https://tracker.test/torrents/9">Film A 1975 / Film B 1976 / Film C 1977 1080p BluRay-GRP</a></td>
      <td><a href="https://tracker.test/torrents/download/9">DL</a></td>
    </tr></table>`);

    expect(named('row')?.name).toBe('Film A 1975 / Film B 1976 / Film C 1977 1080p BluRay-GRP');
  });
});

describe('the page of one torrent', () => {
  const TORRENT_PAGE = `<h1>Some Film</h1><h1>Some.Film.2025.1080p.WEB-DL.H.264-GRP</h1>
    <ul><li id="row"><a href="https://tracker.test/torrents/download/7">Download</a></li></ul>
    <dl><dt>Size</dt><dd>1.5 GiB</dd></dl>`;

  test('takes the release name from the heading and the size from its label', () => {
    const { named, sized } = page('https://tracker.test/torrents/7', TORRENT_PAGE);

    expect(named('row')).toEqual({ name: 'Some.Film.2025.1080p.WEB-DL.H.264-GRP', element: undefined });
    expect(sized('row')).toEqual({ bytes: 1.5 * 1024 ** 3, margin: Math.floor(0.05 * 1024 ** 3) });
  });

  test('a page with more than one download link is a list, and its heading names no row', () => {
    const { named, sized } = page('https://tracker.test/torrents/7',
      `${TORRENT_PAGE}<ul><li><a href="https://tracker.test/torrents/download/8">Download</a></li></ul>`);

    expect(named('row')).toBeNull();
    expect(sized('row')).toBeUndefined();
  });
});

describe('folderOnPage', () => {
  test('reads a file list already on the page, and leaves the rest to a fetch', () => {
    const { layout } = page('https://album.test/torrents.php?id=5', `
      <div id="files_1"><div class="filelist_path">/Artist - Album (2026) [FLAC]/</div></div>
      <div id="files_2"></div>`);

    expect(layout.folderOnPage('1')).toBe('Artist - Album (2026) [FLAC]');
    expect(layout.folderOnPage('2')).toBeUndefined();
    expect(layout.folderOnPage('3')).toBeUndefined();
  });
});

describe('commentSources', () => {
  test('names the site and the number of the torrent that each link opens', () => {
    expect(commentSources('https://www.list.test/torrents/521840')).toEqual(['list.test:521840']);
    expect(commentSources('Uploaded at https://format.test/torrents/some-film-2025-1080p-grp.501 by someone'))
      .toEqual(['format.test:501']);
    expect(commentSources('https://album.test/torrents.php?torrentid=6397286')).toEqual(['album.test:6397286']);
    expect(commentSources('https://www.movies.test/torrents.php?id=7&torrentid=12')).toEqual(['movies.test:12']);
    expect(commentSources('https://series.test/torrents.php?action=reqlink&id=2299513')).toEqual(['series.test:2299513']);
    expect(commentSources('https://series.test/torrents.php?action=download&id=2299513')).toEqual(['series.test:2299513']);
  });

  test('a year, a codec, or another number in a link names no torrent', () => {
    expect(commentSources('https://format.test/torrents/some-film-2025-1080p-ddp-5-1-grp.501')).toEqual(['format.test:501']);
    expect(commentSources('https://www.movies.test/details.php?id=7&hit=1')).toEqual([]);
    expect(commentSources('https://movies.test/torrents.php?id=7')).toEqual([]);
    expect(commentSources('https://movies.test/torrents.php?action=edit&id=7')).toEqual([]);
  });

  test('a comment without a link names nothing', () => {
    expect(commentSources('')).toEqual([]);
    expect(commentSources('Ripped by GRP, torrent 6397286')).toEqual([]);
    expect(commentSources('https://not a link/1')).toEqual([]);
  });

  test('keeps at most 20 sources of a long comment', () => {
    const comment = Array.from({ length: 30 }, (_, i) => `https://site.test/torrents/${i + 1}`).join(' ');
    expect(commentSources(comment)).toHaveLength(20);
  });

  test('names a torrent the way its download link does', () => {
    expect(torrentSource(new URL('https://WWW.Album.test/torrents.php?action=download&id=6397286'), '06397286'))
      .toBe(commentSources('https://album.test/torrents.php?torrentid=6397286')[0]!);
  });
});
