# qui extension

A browser extension that sends torrent links to qBittorrent instances through a qui server, and shows on tracker pages what qui already holds.

## Language

**Save path**:
A folder on the qBittorrent host where the files of a torrent go.
_Avoid_: Download folder, location

**Saved path**:
A save path that the user lists in options and that shows in the menu.
_Avoid_: Path preset, favorite path

**Background request**:
A message from a page of the extension that asks the background to do one job.
_Avoid_: API message, message type

**One-time path**:
A save path that the user types in the "Other path…" window for one torrent, and that the extension does not keep.
_Avoid_: Custom path, manual path

**Connection**:
The qui server address, the API key, and the optional Basic Auth login that the extension uses to reach qui.
_Avoid_: config, server settings

**Secret**:
The API key or the Basic Auth password of the connection.
_Avoid_: credential, token

**Secret store**:
The place in the browser where the extension keeps the secrets, out of reach of a script in a page.
_Avoid_: vault, key store

**Server access**:
The browser's permission for the extension to reach the address of the qui server.
_Avoid_: host permission

**Page check**:
A run of the extension over one tracker page. It reads the torrent links, asks qui about them, and draws page badges. It never downloads a `.torrent` file.
_Avoid_: scan, page scan

**Page badge**:
The marker that a page check draws on a torrent link. It is one of: you have this torrent, qui has this release, N/M episodes in qui.
_Avoid_: tag, label, indicator

**Torrent source**:
The site and the tracker's own number for a torrent, as "host:number". A page check reads it from a download link, and from the links in a torrent's comment in qBittorrent. A torrent in qui whose comment names the row's source is the row's own torrent.
_Avoid_: torrent ID (that is the tracker's number alone), origin

**Automatic site**:
A site where the user turned on "Check this site automatically". The extension holds access to it only while the switch is on.
_Avoid_: enabled site, watched site

**Name selector**:
The per-site selector, picked by point and click or typed in the options page, that finds the release name in a torrent row.
_Avoid_: name rule, site rule

**Click target**:
An instance and category that a plain click on a torrent's download link or magnet adds to, set per automatic site. With several, a chooser at the link asks which one, and offers "Cross-seed in qui" and "Other path…" too.
_Avoid_: default target, click rule
