# Privacy Policy — qui

**Last updated:** December 3, 2026

## Overview

qui is a browser extension that adds torrents to qBittorrent instances via a user-configured qui server. This policy describes how the extension handles your data.

## Data Storage

All saved data is stored locally on your device, in the browser's storage for this extension. This includes:

- Your qui server URL and API key
- Cached instance and category data from your qui server
- Your favorites and preferences
- The sites you choose to check, and for each site where its release names are and where clicks add torrents

Page check answers from your qui server stay in memory for 10 minutes, not on disk. Turning "Page checks" off forgets them. No data is synced to the cloud or stored on any external server controlled by us.

## Network Communication

The extension communicates with the qui server URL you configure, and with the site you are on only when you add a torrent or run a page check. No data is sent to the extension developer or any third party.

When you add a torrent, the extension sends the magnet link, or the .torrent file it fetched from the page you are on, along with your API key to your configured qui server. This happens when you add a torrent from the right-click menu, or when you click a download link or magnet on a site checked automatically where you picked a target. When you run a page check, the extension also sends torrent details from the page to your qui server, as described below.

## Page Checks

"Page checks" is off after install, so the extension reads no tracker page until you turn that switch on in options. When it is on, a check runs only when you click "Check this page" in the popup to check that tab once, or on a site where you grant access and turn on "Check this site automatically". A check reads magnet hashes, the site's own number for each torrent, and release names and sizes from the page's torrent links, then sends them only to your qui server to ask which torrents it already has. To read a release name, a check may load a torrent's file list from the same site you are on, and it never downloads a .torrent file. A site that is checked can see which of its torrent links get a badge, so it can learn which of the torrents it lists your qui server holds. On a site checked automatically, clicking torrent links stays untouched until you pick an instance and category; once you pick a target, a plain click on a download link or magnet sends that torrent to your qui server with the same data as the right-click menu.

## Data Collection

This extension does **not**:

- Collect or transmit browsing history
- Use analytics, telemetry, or tracking of any kind
- Send error reports or crash data to external services
- Collect personal information
- Share any data with third parties

## Permissions

- **Storage**: Save your configuration, cached data, and page check settings locally
- **Context Menus**: Provide right-click menu for adding torrents
- **Notifications**: Display success/error feedback after adding a torrent
- **Alarms**: Periodically refresh cached instance data
- **Active Tab**: Access the tab you are on when you add a torrent from a page or click "Check this page"
- **Scripting**: Fetch the .torrent file you picked from the tracker page it is on (where your session lives) and run a page check on the tab you ask for
- **Host Permissions** (optional): Communicate with your qui server at the URL you specify, and access each site you choose to check automatically. The browser asks for access to each site first, and turning the site or "Page checks" off gives that access back.

## Your Responsibility

You are responsible for keeping your qui server URL and API key confidential. The extension stores these locally and transmits the API key only to the server you configure.

## Changes

If this policy changes, the updated version will be published with the extension update.

## Contact

If you have questions about this policy, open an issue at [github.com/autobrr/qui-extension/issues](https://github.com/autobrr/qui-extension/issues).
