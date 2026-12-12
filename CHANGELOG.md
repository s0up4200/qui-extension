# Changelog

## Unreleased

### Changed
- The extension now lives at [autobrr/qui-extension](https://github.com/autobrr/qui-extension).
- CI checks the release notes and reports Firefox package warnings on pull requests.

## 0.7.0 - 2026-12-12

### Highlights
- **See what you already have.** Turn on Page checks in options, then choose “Check this page” in the popup to mark torrents you have in qui. A manual check needs no new permission and downloads no .torrent files.
- **Match by release name.** With qui 1.38.0 or newer and a cross-seed API key, qui can match .torrent links by name and count episodes you have in a season pack. Blue badges for .torrent links use torrent comments and need qBittorrent 5.0 or newer.
- **Add torrents with one click.** Grant site access for automatic checks, then choose where to send downloads and magnets. Pick one destination to add immediately or several to choose from when you click.
- **Firefox privacy.** Page checks can’t read your API key or Basic Auth password. If you use “Never remember history”, your connection still works but page checks stay off.
- **Fixes and polish.** Settings now have four tabs, you can collapse Favorites in the popup, and connection errors are clearer.

### Added
- Page checks: one "Page checks" switch in options turns on page badges and clicks to qui. It is off until you turn it on. While it is off, the popup shows no page controls, and the extension checks no page. Turning it off turns off every automatic site, gives back the browser's access to it, and forgets qui's answers about pages. A page that is open at that moment stops its check and loses its badges, and so does an open page of one site that you turn off or remove.
- Clicks to qui: on a site checked automatically, a plain click on a torrent's download link or magnet adds it to qui, instead of a right-click and the menu (#63). Pick where clicks go with "Send to qui…" in the popup on that site, or under "Page checks" in options. The list shows your favorites first, then the categories of each instance, and each picked target gets its own row, with a button that removes it. With one target, the click adds at once. With several, such as movies and tv on a tracker that carries both, a small chooser opens at the link, and a click or its number key picks one. The chooser groups the targets by instance, and lists "Cross-seed in qui" and "Other path…" for each instance where your menu settings put them in the context menu; a menu item you turned off stays out. A magnet gets no "Cross-seed in qui". A row with a badge does what its badge does, such as opening the cross-seed picker, so qui never downloads a release it could cross-seed. A click before the row is checked waits for that check. Ctrl, Cmd, Shift, Alt, and middle clicks go to the browser as before, and so does every link the page check does not know, a link that is hidden, and a link that covers most of the screen. The "Torrent Added" notice names the torrent, here and for the menu, and after a click it names the site the click came from. The chooser closes when the page removes or restyles it, and number keys typed into a field on the page pick nothing. "Remove" under "Page checks" also removes the click targets of a site. A target whose category or instance is gone refuses the click with a notice. Clicks are off until you pick a target. A magnet click goes to qui only in a torrent row, one with a download or details link of the site, so a magnet that another member posts in a comment goes to the browser.
- Page badges: a "Check this page" button in the popup marks torrent links on the open tracker page that your enabled qui instances already hold (#62). A manual check needs no new permission. Page checks never download a .torrent file, so browsing never shows up in a tracker's download log. Matching magnets get a "You have this torrent" badge that opens the torrent in qui, with the torrent list filtered to its name, so its row and its cross-seeds are in view. A magnet that matches a held torrent by its other hash, v1 or v2, opens that torrent too. Matching .torrent links get "qui has this release" (green when finished, grey while downloading) or a season-pack badge like "8/10 episodes in qui". Release and season-pack badges open the "Cross-seed in qui" picker. A grey release badge, whose match in qui is still downloading, opens that torrent in qui instead, because qui cannot cross-seed onto it until it finishes. When you hold some episodes of a season pack, but fewer than qui's season pack threshold, the badge still shows the count, such as "qui 5/8", outlined instead of filled. Its tooltip says that a click opens the picker, where you can assemble it anyway. Hover a release badge for the instance and torrent name. Visible rows check first, the rest as you scroll, and badges update after you add or cross-seed. A row whose link or name changes in place is checked again, and loses a badge that no longer fits. A page that swaps its whole body, or moves to another title without a reload, is checked too, with names built from the new title. Stopping a page check also ends a release name pick, so the next click on the page goes through. A release name pick takes only your own click, not one that a script of the page makes. Turn on "Check this site automatically" or choose "Badges missing?" in the popup, and manage sites under "Page checks" in options. Turning a site on also checks the page that is open on it. On an automatic site, the popup shows one card in their place: where clicks go, and under it "Checked automatically" with the name pick beside it. On a tracker whose list rows show only a format line, such as "H.265 / MKV / WEB-DL / 2160p / AMZN / GROUP", the check builds the name from the page title, the format line, and a REPACK or PROPER tag in the link address. The row size keeps a near match, such as the same release without DV, from getting a badge. A size with grouped thousands, such as "1,012.34 MB", is read in full. A held torrent whose size differs from the row's by more than the page's rounding, such as the same release with a smaller audio track, gets no badge either. When the row states its size in bytes, a difference of a few bytes, too small to be an extra file, also gets no badge: the files differ, so qui has nothing to cross-seed. When a row states its release name and its size in bytes, the check uses them as they are, and fetches no file list. On an album page that already holds the file lists, the check reads the folder names from the page and fetches nothing. When a row of such a page has a magnet link, the check names the torrent from the magnet and fetches no file list. Other file lists come one at a time, with a pause between them, and at most 20 per page. The check stops fetching them at the first answer that is not a file list, such as an error or a login page, and fetches none when qui refuses name checks, when no instance is enabled, or after the check stops. Only a plain download link on the page's own site, with a torrent number, makes a row of such a page, so a link that spends a token never becomes a badge's link. A badge ignores more clicks while its first click runs, so a double click opens one picker. The page check no longer posts a message to the page when it starts. A name you pick with "Badges missing?" wins over the name in a magnet or a file list. Lists that link each torrent only to its page, such as a list of your active torrents, get badges too. A badge there opens the torrent in qui. On the page of one torrent, the check takes the release name from the heading, also after the page rebuilds its download button, and the size from the "Size" field, and puts the badge after the Download button. A badge is a small chip, such as "qui ✓", that fits in the row; hover it for the full text. The tracker page's own scripts cannot read a badge's text, tell its kind, or click it. The page check can send the background only the requests it needs. It cannot read the API key or the Basic Auth password, and in Chrome it cannot read the extension's other settings either. A release name over 300 characters is not checked. When the qBittorrent comment of a torrent in qui links to this row's torrent on this site, the badge is blue, like a magnet's, and opens the torrent in qui. A comment can link to the torrent's page, its download link, or its request link. Only the torrent's own number in that link counts, so a year or a codec in the link never marks another row. That check runs first, so a blue row needs no name check. Lists that show no release names, such as the torrents of a series, get badges this way too, with one request per instance for the rows in view and no name checks. qui answers it from its own copy of the torrent list. On rows whose download links sit in a bracketed group, the badge now goes after the row's name, not before the group. When a site lays out a release name as a box, the badge goes inside it, after the text, so it stays on the name's line. A site's own styles can no longer float the badge away from its row, and on lists that show a torrent's details link, the badge follows that link. The background remembers qui's answers for 10 minutes, in memory only, so a page you open again asks qui nothing. It does not remember a torrent that is still downloading, so a reload of the page asks qui about that torrent again. Each add or cross-seed clears them. An answer from qui that arrives after one of those clears, after the page check stops, or after its row leaves the page is dropped, and so is an error for such a row. After a new connection, an answer from the old server draws no badge. An answer that a check gets while a new connection is being saved, or with no instance to ask, is not remembered. A page check that stops, or that qui refuses name checks, sends qui no more name checks, also none that were waiting their turn. A row that leaves the page gets no name check either, so checks for rows that a site swaps in take their place at once. Right after you add a torrent from the page, its row checks again a few seconds later, and shows a grey badge while the torrent downloads, then blue within about 30 seconds of the download finishing, also when qui is not open anywhere. This holds when qui refuses name checks too. Options lists what needs qBittorrent 5.0 or newer: folder suggestions in "Other path…" and blue badges for .torrent links. Badges for .torrent links need a cross-seed API key and a qui with the webhook check preview. A name check is one request to qui per row, and it saves no season pack run in qui. The plain extension key still badges magnets. When qui refuses a name check, the popup says so after "Check this page" on that page only. On a page with no torrent links the extension knows, "Badges missing?" says there is nothing to pick. Only a link to the page's own host is a torrent link: a page check asks qui about no other site's torrents, and a click on a download link to another host goes to the browser.
- Refactor: one module, `lib/page-layouts.ts`, holds every fact about how a tracker page shows torrents, so a new page layout is one entry there. One function there decides which source names a row. Code, tests, and docs name page shapes, never trackers. A test fails when a tracked file names a tracker or tracker software. It keeps the names only as hashes.
- Docs: AGENTS.md lists each rule of the codebase with what enforces it, now also that a torrent link points to the page's own host.
- Docs: ADR 0004 records that a checked page can see which of its rows get a badge, and why the check asks only about links to the page's own host.
- Tests: `bun run field-test` runs the built extension in headless Chrome and headless Firefox against a fake qui and a fake tracker page, and checks page badges, clicks to qui, and each switch. `docs/agents/field-test.md` says how to add a check.
- Docs: GLOSSARY.md adds page check, page badge, automatic site, and name selector, alongside ADR 0002 ("A page check never downloads a torrent file") (#62).

### Changed
- Security: the API key and the Basic Auth password moved to a store of the extension that the script of a page check cannot open, in Firefox as in Chrome (#68). An update moves your saved key and password by itself, so there is nothing to set up again. Firefox with "Never remember history" on has no such store, so there the key stays where it was and page checks cannot be turned on, and the Page checks tab in options says why.
- Docs: ADR 0005 records where the API key and the Basic Auth password live, and why page checks stay off where the browser has no store for them.
- Docs: the privacy policy covers page checks and clicks to qui: they are off until you turn them on, what a check reads, and that it goes only to your qui server. It also lists the Active Tab and Scripting permissions, and says that an add sends the magnet link or the .torrent file, not its address. It also says that a checked site can see which of its torrent links get a badge. It now says that saved data is in the browser's storage for the extension, since the API key and the Basic Auth password no longer sit in local storage.
- Refactor: one module, `components/settings-kit.tsx`, owns the tab bar, the two columns, and the titled box of the settings page, so a new tab is one entry in a list. A test, which CI runs on every pull request, fails when the settings page builds a box, a column, a tab bar, or a heading without it, also through a renamed or whole-library import.
- Options: the settings page has four tabs, Server, Menu, Page checks, and Support, in place of one long page. It opens on Server until a server is connected, then on Menu. Every tab has the same layout, a narrow and a wide column of boxes, each with its title inside. Each tab uses the full width: Server lists the instances that qui reports beside the connection form, and says what each of qui's two API key templates for the extension covers, with the page badges of each while page checks are on, Page checks shows its switch and what a check reads beside the sites, and Support shows a short bio beside the donation links, which now include Ko-fi. The heart in the popup opens Support. The result of Refresh shows under the Favorites heading.
- Popup: the support and settings buttons sit in the top row, beside "qui", above the page controls. Favorites are one card with a "Favorites" line that opens and closes it and counts the starred categories. The card starts closed while page checks are on, so the page controls come first, and open while they are off. "Only show favorites in menu" sits inside it. The hover text of "Badges missing?" says what to do: click one release name on the page, so the extension knows where this site puts them.
- Release: each release opens with a few Highlights. They lead the GitHub release, which stays a draft until the stores have the new version, and they are the Firefox release notes, so those stay short.
- Errors: a notice, the cross-seed window, and the "Other path…" window now show the same clear text as the options page (#57). For example, a wrong API key shows "Unauthorized (401). Check the API key and Basic Auth credentials." in place of "HTTP 401: …". A 403, a server that does not answer, and a timeout also get a clear text. Other errors keep the text of qui.
- Popup: on a fresh install, the popup says "Set up your qui server in settings." When a server is set but has no instances, it still says "No instances found". When the extension has no access to the server and no instances are cached, it shows the Grant access message.
- Refactor: one module owns the connection to qui (#57). The options page saves it with one background request, and the rule that clears the menus of an old server now has tests.
- Refactor: one module owns every background request (#56). A page gets the result type from the request name, so a wrong type fails the typecheck. The "Other path…" window now gets its folder suggestions through the background, as the other pages do. A stale window error keeps its kind on the way to the page, and the background no longer finds it by its text. The handlers have tests now.
- Docs: record the first ADR. Each page sends its qui calls through the background.
- Docs: add the `needs-grilling` triage label. An architecture review applies it to a refactor whose design needs a grilling session before work starts.
- Docs: the release steps bump the version in a PR, and resend only a store that failed.

### Fixed
- Tests: the browser field test waits for “Check this page” to appear before clicking it, so it no longer stops while the popup is still loading.
- Add: a magnet link with a comma in it now reaches qui as one torrent, and a link with a line break in it is refused with a "Failed to Add Torrent" notice. Before, qui split such a link, so one link could add more torrents than the one you picked, or make qBittorrent fetch another address.

## 0.6.0 - 2026-10-31

### Added
- Menu: an "Other path…" item in each instance submenu adds one torrent to a folder that is not in your saved paths (#43). The item opens a small window. Type a full path, pick a category, and click Add. The extension does not keep the path. On qBittorrent 5.0 or later, the field suggests folders from the disk of the instance. "Add paused" and "Skip recheck" apply as for every other item. If the add fails, the window stays open with the error, and you can fix the path and click Add again. The item is off by default. Turn it on at the top or the bottom of the menu with "Other path… in menu" in options.
- Cross-seed: each target row in the picker shows the save path and the tracker host of its torrent (#42). These values show which row is the original torrent and which row is an earlier cross-seed. The picker gets them for all rows in one request to qui. The tracker shows as a host name only, because the announce URL often contains a passkey. If the request fails, the rows show without these values, and you can still apply the cross-seed. Name search results show the same values.

### Fixed
- Options: report qui failures after Save and Refresh (#41). Before, a failed instance request, for example with a wrong API key, still showed "Settings saved. Connected to qui." Now the page shows the qui error, and the cache keeps its last good data. If the categories of one instance fail to load, that instance keeps its previous categories and the page names it. When Save changes the server address, the extension empties the cache first, so the menus never list the instances of the old server. The scheduled refresh and the refresh at install keep the last good data and show no message.
- Cross-seed: a late reply for an older picker no longer replaces or deletes a newer one (#40). Before, a pin that finished after a new right-click wrote the old torrent back, and an apply that finished late deleted the new picker's torrent. Each picker window now keeps the id of the right-click that opened it, and an old picker shows "This picker is stale" in place of the new torrent. An apply that qui accepted still reports success.

### Changed
- Dev: `bun run typecheck` runs `wxt prepare` first, so a new entrypoint gets its generated types before `tsc` runs.
- Docs: record rejected feature requests in `.out-of-scope/`, starting with modifier-key actions in the context menu (#37).
- CSS: drop Tailwind. No page used a utility class, so Tailwind only supplied the color tokens and a reset. One plain `assets/app.css` now holds the tokens, a short reset, and the popup and options rules, and every page imports it. The built extension ships one stylesheet instead of three copies of Radix Themes.
- Cleanup: remove the unused `clsx`, `tailwind-merge`, and `lucide-react` dependencies, the dead `get-instances`, `get-categories`, `add-torrent`, and `get-cached-data` messages, `lib/url.ts`, `assets/main.css`, and API fields nothing reads. The favorite and enabled-instance rules live in `lib/storage.ts` once instead of three times. The popup renders its header from one component.

## 0.5.0 - 2026-09-20

### Added
- Cross-seed: assemble a season pack from several episode torrents, as qui's own dialog does since qui 1.29.0. The picker preselects the episodes qui suggests, shows coverage and missing bytes for the selection, and applies through `POST /api/cross-seed/manual/assemble`. Instances without hardlink or reflink mode still pick one target.

### Changed
- Dependencies: update React to 19.3, lucide-react, tailwind-merge, and the Bun and React types (#36).

## 0.4.3 - 2026-09-12

### Added
- Menu: choose Top, Bottom, or Disabled for the cross-seed action. Top remains the default. Hide empty instance menus and show a settings hint when no actions remain.

### Fixed
- Menu: skip the instance submenu when only one enabled instance has visible actions.
- Tests: use typed cached data and fix typechecking for menu order expectations.

### Changed
- Dependencies: update lucide-react and the Bun and React DOM types.

## 0.4.2 - 2026-09-08

### Changed
- Menu: group cross-seed, categories, and saved paths under one "qui" menu (#31). One enabled instance needs no instance submenu. Favorites only filters categories.

## 0.4.1 — 2026-09-04

### Changed
- Release: `bun run submit` builds the zips and uploads them to the Chrome Web Store and Firefox Add-ons through `wxt submit`. Store credentials live in `.env.submit`, which git ignores. `docs/agents/release.md` has the layout. The Firefox version gets the CHANGELOG section of the release as its release notes.

### Docs
- Add `docs/agents/release.md` with the release steps, the `.env.submit` layout, and store error meanings.

### Fixed
- Firefox: adding a `.torrent` link failed with "Fetch failed" since 0.4.0. The in-tab download succeeded, but Firefox blocks typed-array methods on the response bytes across its realm boundary, and the error text was lost. The encode now uses `FileReader`, and the notification shows the real Firefox error when a fetch fails.
- CI: the release job downloads the build artifact into `extensions/` again, so tagged builds attach the zips to the GitHub release.

## 0.4.0 — 2026-09-03

### Added
- Menu: send a torrent to a configured save path (#13). Set the paths in options, one per line. Each instance submenu lists them after the categories. Path items show in favorites-only mode too.
- Cross-seed: a **Cross-seed in qui** context-menu item for `.torrent` links (#11). It lists every enabled instance and opens a picker window with the torrents qui ranks by file overlap. Pick a target from the ranked list or search the instance by name for any other torrent, set category and tags, and qui adds the torrent pinned to that target with a full recheck. Needs qui 1.28.0 or newer. Magnet links are rejected because they carry no file list.

### Changed
- Dependencies: ky 2, TypeScript 7, wxt 0.21, lucide-react 1, and the rest of the dependabot group (#21). The ky client uses the new `prefix` option and hook state objects. `tsconfig.json` drops `baseUrl`, which TypeScript 7 rejects.
- CI: a `bun run typecheck` step runs `tsc --noEmit` after the tests, so a dependency bump that breaks types fails the build. The test files get `@types/bun`.
- CI: the Claude review job reviews the whole PR when it opens and only the new commits on later pushes.
- CI: the Claude review workflow uses Opus 5 with a 100-turn limit and runs only on PRs from the repository owner.
- CI: the Claude review workflow can post its review comment. It ran on every PR but was denied write access and the `gh pr comment` tool, so it never posted.
- CI runs `bun test` before the build. Dependabot checks GitHub Actions and bun dependencies weekly.
- Errors: notifications and the options page now show the error text qui returns instead of only the HTTP status.
- Permissions: drop the required `<all_urls>` host permission and the always-on content script (#3). Installation no longer warns about reading data on all websites.
- Torrent files: fetch `.torrent` links inside the clicked tab with `activeTab` and `scripting`. The context-menu click grants both.
- Server access: the qui server origin is now an optional host permission. Save in options requests it. Existing users see a **Grant access** button in options until they grant it. The popup and error notifications point to that button while it is missing.

### Removed
- Toolbar action enable/disable based on torrent links found on the page. The action is always enabled.

### Docs
- Add `docs/agents/` configuration for the engineering skills: GitHub issue tracker, default triage labels, and single-context domain docs.

## 0.3.1 — 2026-08-01

### Fixed
- Options: always show `(No category)` in the favorites list so it can be starred even when an instance has categories (#8).
- Torrent files: transfer fetched `.torrent` payloads as base64 again — Chrome JSON-serializes extension messages, so raw `ArrayBuffer`s arrived as empty objects and every file-based add failed with HTTP 500. The encode is chunked to avoid the Firefox lockups that prompted the raw-bytes change.
- Torrent files: stop converting fetched `.torrent` payloads to base64 before messaging; transfer raw bytes instead to reduce Firefox lockups on add.
- Torrent files: show a clear reload message when the content-script receiver is missing on the current tab.
- Options: keep save success separate from connection success, and show clearer setup errors for network, timeout, and auth failures.

## 0.3.0 — 2026-01-29

### Added
- Menu: allow selecting which instances appear in the context menu.
- Menu: skip instance selection when only one instance is enabled.
- Popup: hide instances that are disabled in menu settings.

### Changed
- Menu: show an empty-state when no instances are selected.
- Release: bump extension version to 0.3.0.

### Docs
- Add changelog.
- Require changelog updates in AGENTS.

## 0.2.1 — 2026-01-27

### Added
- Context menu: improved torrent link detection.
