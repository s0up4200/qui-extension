# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Chrome extension (Manifest V3) that adds torrents to qBittorrent instances via a qui server. Right-click a magnet/torrent link, pick an instance and category from nested context menus, and receive a notification confirming the torrent was added. A second menu, "Cross-seed in qui", sends a `.torrent` link to qui's manual cross-seed flow through a picker window. A third, "Other path…" (off by default), opens a window to add one torrent to a one-time path. A page check marks the torrent links of a tracker page that qui already holds (terms in `GLOSSARY.md`).

## Commands

```bash
bun install             # Install dependencies
bun run dev             # Dev server with HMR (Chrome)
bun run dev:firefox     # Dev server (Firefox)
bun run build           # Production build (Chrome)
bun run build:firefox   # Production build (Firefox)
bun run zip             # Package for Chrome Web Store
bun run zip:firefox     # Package for Firefox
bun run submit          # Build and upload to both stores; needs .env.submit
```

`bun test` runs the unit tests in `test/`. No lint command is configured.

`bun run field-test` builds both browsers and runs the built extension in headless Chrome and Firefox against a fake qui and a fake tracker page.

### WXT

`postinstall` runs `wxt prepare`, which writes the generated types and the base `tsconfig.json` to `.wxt/`. `bun run typecheck` needs them. `wxt.config.ts` holds the manifest; the version comes from `package.json`. Builds land in `.output/chrome-mv3` and `.output/firefox-mv3`.

## Workflow

- Update CHANGELOG.md for every commit.

### Rules

When a correction repeats a rule here that nothing enforces, enforce it in the same change.

| Rule | Enforced by |
|---|---|
| Code, tests, docs, and commits name page shapes, never trackers or tracker software. | `test/no-tracker-names.test.ts` for tracked files; nothing for commit messages. |
| A fact about how a tracker page shows torrents goes in `lib/page-layouts.ts`. `rowName` alone orders a row's name sources. | `RowName` type: `page-check.ts` gets a name or a file list id, never the sources; the name-order test in `test/page-layouts.test.ts`. |
| A download or details link is a torrent link only when it points to the page's own host, so a page check asks qui about no other site's torrents (ADR 0004). | `shapeOf` in `page-layouts.ts` is the only way a link gets a shape; the other-host test in `test/page-layouts.test.ts`. |
| A page check never downloads a `.torrent` file. | `test/page-check.test.ts`: the page's `fetch` throws, and the request tests list each request. |
| An answer from qui that arrives after a cache clear, a page check stop, or its row leaving the page changes nothing. | `AnswerCache.lookup()` drops the writes of a lookup from before a clear; `draw` in `page-check.ts` checks the row is current; tests in both. |
| Pages reach qui only through background requests. | Nothing yet; see ADR 0001. |
| A click goes to qui only when it is a real plain left click on a visible download link or magnet of a row that `page-layouts.ts` knows (a row with a download or details link to the page's own host), on an automatic site with a click target; a row with a badge does the badge's action. The page names a choice, and the background runs it only when the site's current choices hold it, with the instance and category from those choices. ADR 0003 holds the risk that remains. | `clickedDownload` in `page-check.ts` takes the link only from a row that is `known`, and `shapeOf` in `page-layouts.ts` gives a shape only to a link to the page's host; `clickChoices` gives a site that is off no choices; tests in `test/page-check.test.ts` (each modifier, the middle button, an untrusted click, an unknown link, a posted magnet or link to another host, a hidden or oversized link, each badge kind), `test/click-targets.test.ts`, and the `click-choice` tests in `test/requests.test.ts`. |
| qui gets each added link as one link: it splits its `urls` field on commas and line breaks. | `addTorrent` in `lib/api.ts` escapes commas and refuses line breaks; test in `test/api.test.ts`. |
| A content script sends only the requests in `CONTENT_SCRIPT_REQUESTS`, and gets neither secret in either browser. In Chrome it reads no storage. In Firefox it can read the other settings in `storage.local`. Where the browser gives no secret store, the secrets stay in `storage.local` and page checks stay off (ADR 0005). | `handleRequest` rejects the rest, and `read-secrets` answers only a page of the extension; the secret store is IndexedDB of the extension's origin, where a content script gets the database of the page; `set-page-checks` and each request in `CONTENT_SCRIPT_REQUESTS` refuse while `secretsInReachOfPages()` holds (tests in `test/requests.test.ts` and `test/connection.test.ts`), and each start of the background turns page checks off while it holds; in Chrome the background limits `storage.local` to extension pages. The field test tries each route in both browsers, and runs Firefox once with no IndexedDB. |
| Every options tab has the same template: two columns of panels, each with its title inside the box. | `SettingsTabs` in `components/settings-kit.tsx` owns the tab bar and the columns, and `Panel` owns the box and its title; `test/settings-kit.test.ts`, which CI runs, fails when a file under `entrypoints/options/` imports `Card`, `Grid`, `Heading`, or `Tabs` (also renamed, or through a whole-library import) or writes an `<h1>` to `<h6>`. |
| Page checks stay off until the user turns them on in options. While off, nothing runs on a page: no site is automatic, the popup shows no page controls, and no content script request runs. | `createRequestHandlers` runs each request in `CONTENT_SCRIPT_REQUESTS` only while `pageChecksOn()` holds (test in `test/requests.test.ts`); `registerAutomaticSites` turns off every automatic site while off; nothing for the popup. |

## Architecture

Built with **WXT** (Vite-based extension framework), **React 19**, **Radix Themes**, and **ky** (HTTP client).

### Entry Points (`entrypoints/`)

- **`background.ts`** — Service worker. Registers context menus on install, handles menu clicks by calling the qui API, manages a 15-minute alarm-based cache refresh, and registers the handlers of `lib/requests.ts` for the background requests of the pages.
- **`popup/`** — Toolbar popup. Shows connection status and the favorites (starred instance/category pairs) in one card that starts collapsed while page checks are on. `PageSection.tsx`, shown only while page checks are on, holds "Check this page", the "Check this site automatically" switch, and "Badges missing?", which starts a release name pick. On an automatic site it shows one card in their place: the click targets of the site as rows (`components/ClickTargetPicker.tsx`, also in options) over a line with the name pick; the user turns the site off in options.
- **`options/`** — Options page, four tabs built with `components/settings-kit.tsx`: Server (URL, API key, host permissions, beside the instances that qui reports and what each of qui's two key templates for the extension covers), Menu (favorites, instances, menu positions, save paths, torrent settings), Page checks (the switch beside the sites), and Support (the author's bio beside the donation links). A new tab is one entry in the `tabs` list of `SettingsTabs`, with an `aside` and a `main` made of `Panel`s. It opens on Server until the connection is ready, then on Menu; the popup picks another tab by writing `wantedOptionsTab` before it opens the page (`popup/open-options.ts`). `PageChecks.tsx` holds the two panels of the Page checks tab: the switch, and the sites with their name selectors and click targets, listed while it is on. The switch is disabled, with the reason under it, while `page-checks-blocked` holds.
- **`page-check.content.ts`** — The page check, a content script with `registration: 'runtime'`. The popup injects it into one tab with `activeTab`, and the background registers it for each automatic site with `scripting.registerContentScripts`. Its return value is the summary that the popup shows. It gets its settings and click targets with `start-page-check`, gets new click targets from the background in a `page-check-targets` message, and sends a release name pick with `save-pick`.
- **`other-path/`** — Window opened by the "Other path…" menu. Its URL carries the pending id, and it loads that payload with `read-one-time-path`. The user types a full path (with folder suggestions when qui reports `supportsPathAutocomplete`) and picks a category, and the window sends `apply-one-time-path` to the background. It gets the folder suggestions through the background, with `supports-path-autocomplete` and `list-directories`.
- **`cross-seed/`** — Picker window opened by the "Cross-seed in qui" menu. Its URL carries the pending id, and it loads that payload with `read-cross-seed`. It lets the user pick the target torrent (ranked proposals, or a name search over the instance that pins any torrent through `pin-cross-seed-target`), category, and tags, then sends `apply-cross-seed` to the background. For a season pack on an instance that can link files, the picker selects several episode torrents; `check-cross-seed-assemble` previews the coverage and the apply goes through qui's assemble endpoint.

### Shared Libraries (`lib/`)

- **`api.ts`** — ky-based HTTP client wrapping qui endpoints (`GET /api/instances`, `GET /api/instances/{id}/categories`, `POST /api/instances/{id}/torrents`, `POST /api/cross-seed/manual/proposals`, `POST /api/cross-seed/manual/apply`, `POST /api/cross-seed/manual/assemble/check`, `POST /api/cross-seed/manual/assemble`, `POST /api/cross-seed/webhook/preview`, `GET /api/instances/{id}/capabilities`, `GET /api/instances/{id}/getDirectoryContent`). It gets the address and the credentials from `connection.ts`. A 401, a 403, a network failure, and a timeout get one clear text, chosen by error type; other error responses surface qui's `error` text.
- **`connection.ts`** — Owns the connection, and is the only module that reads or writes its four settings. The address and the Basic Auth user name are in `storage.local`; the two secrets are in the secret store, which only the background holds (`holdSecrets`). Where the browser gives no IndexedDB, they stay in `storage.local`, and `secretsInReachOfPages` says so (ADR 0005). Pages call `loadConnection` and `connectionState` (`not-configured`, `no-access`, `ready`; no qui call) directly, and those get the secrets from the background with `read-secrets`, because a page in a Firefox private window has no IndexedDB. `saveConnection` runs in the background for `save-connection` and clears the cache before it writes a changed address. The options page asks for server access before it sends that request. The first read or save in the background moves the secrets that 0.6.0 and older kept in `storage.local`: it writes them to the secret store, then removes them, so a move that stops halfway runs again.
- **`secret-store.ts`** — The secret store: one record in IndexedDB of the extension's origin, with the API key and the Basic Auth password. `usable` tells whether the browser gives the extension an IndexedDB. The IndexedDB factory is injected, so tests run it on `fake-indexeddb`.
- **`cache.ts`** — Refreshes the cached instances + categories from qui. An instance failure throws and leaves the cache as it was. A category failure keeps that instance's previous categories and names it in the result. Storage and qui calls are injected, so tests load it without wxt.
- **`menu-id.ts`** — Pure menu id helpers (`makeMenuId`, `makePathMenuId`, `makeCrossSeedMenuId`, `parseMenuId`). No wxt imports so tests can load it.
- **`menus.ts`** — Builds nested context menu structure from cached data (favorites appear first, save paths last). "Cross-seed in qui" and "Other path…" list every enabled instance and ignore `favoritesOnly`. When both are at the same end, cross-seed comes first.
- **`requests.ts`** — Owns every background request (a message from a page that asks the background to do one job). Each handler is the only source of the parameters and the result type of its request. An error keeps its kind (`stale` or `other`) when it goes to the page, and the pending slots throw `stale`. Pages reach qui only through these requests (`docs/adr/0001-pages-reach-qui-through-the-background.md`). `check-sources` finds the torrents whose comment names the torrent sources of one page pass, in one request per instance and site: an `expr` filter on `Comment` built only from a checked host and digit ids, with `prefer=cached` so qui answers from its own copy of the torrent list. qui syncs that copy only when a request reads without `prefer=cached`, so a recheck (`fresh`) leaves it out. It confirms each comment with `commentSources`. qui, the pending slots, and the notices are injected, so tests load it without wxt.
- **`messaging.ts`** — The browser side of the background requests: `sendToBackground` for a page, which gets its result type from the request name, and `listenForRequests` for the background.
- **`storage.ts`** — Typed chrome.storage definitions: local (favorites, savePaths, cachedData) and session (crossSeedPending, the torrent payload plus proposals for the open picker; oneTimePathPending, the torrent for the open "Other path…" window; pageMatches, the answers that `answer-cache.ts` keeps; wantedOptionsTab, the tab the popup asked the options page to show).
- **`click-targets.ts`** — Pure click target helpers: labels (the category alone with one enabled instance), which targets are gone, the list a picker offers, `clickChoices`, the chooser's entries of a site (none unless it is checked automatically; per instance, the targets with "Cross-seed in qui" and "Other path…" where the menu settings put them), and `sameChoice`, which the background uses to match the choice a page sends. No wxt imports so tests can load it.
- **`answer-cache.ts`** — Keeps qui's answers to page checks in memory, mirrored to session storage so they live through a service worker restart. Entries expire and the oldest go first past a limit. `requests.ts` keeps page badges for 10 minutes, but never one of a torrent still downloading, and clears them after each add, cross-seed, new connection, or instance change; a recheck skips them with `fresh`.
- **`pending-cross-seed.ts`** — Owns the one pending cross-seed slot (`prepare`, `read`, `pin`, `check`, `apply`). The newest right-click claims it at once, and late replies for an older request never overwrite or remove it. Only this module touches `crossSeedPending`. Storage and qui calls are injected, so tests load it without wxt.
- **`pending-one-time-path.ts`** — Owns the one pending slot of the "Other path…" window (`prepare`, `read`, `apply`), with the same rules as `pending-cross-seed.ts`. A failed apply keeps the slot, so the window can retry.
- **`one-time-path.ts`** — Pure path helpers: `isFullPath` and `suggestStep`.
- **`cross-seed-targets.ts`** — Pure picker helpers: `canAssemble`, `targetRows`, `defaultTargets`, and the reason-code labels copied from qui. No wxt imports so tests can load it.
- **`permissions.ts`** — URL-to-origin conversion for host permission requests.
- **`page-check.ts`** — The page check module: finds the torrent rows through `page-layouts.ts`, checks the rows near the screen by magnet hash (`check-hashes`), else by torrent source (`check-sources`), and names only the rows still without a badge (`check-release`), and draws page badges in shadow roots. On an automatic site with click targets, it catches a plain click on a row's download link or magnet: it waits for the row's check, does the badge's action, or sends `click-choice` with the picked choice, after a chooser at the link when the site has several targets. Its document, background requests, file-list fetch, and timers are injected, so tests run it on saved pages in `test/fixtures/pages/` with happy-dom. It never downloads a `.torrent` file (`docs/adr/0002-a-page-check-never-downloads-a-torrent-file.md`). Before you change what a page can learn from its badges, read `docs/adr/0004-a-checked-page-sees-which-rows-get-a-badge.md`.
- **`page-badge.ts`** — The one translation point from qui's answers to a page badge. An answer it does not know gives no badge.
- **`page-layouts.ts`** — Owns every fact about how a tracker page shows torrents: the shapes of download and details links (a link has a shape only on the page's own host; a shape can let a details link alone make a row; `known` marks a link with a shape, and a magnet has none), the torrent source of a download link, where a row and its badge anchor sit, how a row gives its release name and its size (`rowName` alone orders the name sources: picked, stated on the row, the magnet, the file list, then guessed unless its shape has no names to guess, or the heading of a page with one download link; a picked or guessed name can be built from a format line), and the file lists of album pages. A new page layout is one shape there. It names page shapes, never trackers.
- **`torrent-links.ts`** — Pure helpers: magnet parsing, sizes, and release-name scoring.
- **`page-check-sites.ts`** — Per-site storage (automatic switch, name selector, click targets), the page checks switch (`pageChecks`, off by default), and the last pick. Only the background writes them, one change at a time; pages send `set-page-checks`, `set-automatic-site`, `set-name-selector`, `remove-site`, or `save-pick`. Turning page checks off turns off every automatic site and forgets qui's page answers. The switch turns on only after the browser grants access to the site, and a site that loses access turns off.

### Data Flow

1. Options page asks for server access, then sends `save-connection`; the background saves the connection
2. Background service worker caches instances/categories (refreshed every 15 min via alarm)
3. Cached data builds nested context menus: top-level per instance, sub-items per category
4. Menu click → `addTorrent(instanceId, url, category, { savePath })` → success/error notification

### Key Patterns

- **MV3 service worker**: No persistent state; all persistence via chrome.storage.local, and the secret store for the two secrets
- **Context menus registered in `onInstalled`**: Menus persist across service worker restarts
- **Menu item ID format**: `add|{instanceId}|{category}`, `path|{instanceId}|{savePath}`, or `cross-seed|{instanceId}|`, or `other-path|{instanceId}|` (parsed on click, split on the first two `|` only)
- **Path alias**: `@/*` maps to project root in imports
- **CSS**: one plain stylesheet, `assets/app.css`, that imports Radix Themes and sets the color tokens as `:root` custom properties

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `s0up4200/qui-extension`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical labels, unchanged: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. Plus `needs-grilling`, for a refactor whose design needs a grilling session. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Field test

Before you say that a change to a page check, a click to qui, the popup, the options page, or a background request works, read `docs/agents/field-test.md`: how to run the rig, where a new check goes, what it cannot reach, and its browser traps.

### Release

Highlights, version bump, tag, store upload with `bun run submit`, publishing the draft release, the `.env.submit` layout, and store error meanings: see `docs/agents/release.md`.
