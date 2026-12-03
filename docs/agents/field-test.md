# Field test

`bun run field-test` builds both browsers, then drives the built extension in headless Chrome and headless Firefox against a fake qui and a fake tracker page on `127.0.0.1`. It prints `ok` or `FAIL` for each check and exits 1 on a failure. Nothing shows on the desktop, and the run stops its own browsers and servers.

```bash
bun run field-test                       # build, then both browsers
bun rig/field-test.ts firefox            # one browser, on the builds in .output/
bun rig/field-test.ts --shots <folder>   # also save captures as <browser>-<step>.png
bun rig/field-test.ts --builds <folder>  # another build: a folder with chrome-mv3 and firefox-mv3
RIG_DEBUG=1 bun rig/field-test.ts chrome # print the stack of a run that stopped
```

`CHROME_BIN` and `FIREFOX_BIN` name another browser binary.

## A change is field tested when the rig proves it

A change to a page check, a click to qui, the popup, the options page, or a background request is field tested when a check in `rig/field-test.ts` is red without the change and green with it, in both browsers. Prove the red: break the behaviour, build, and run the rig, or run it with `--builds` on the `.output` of a checkout of the base branch. Report each check that failed, and each behaviour of the change that the rig cannot reach.

## Where a new check goes

- **A step of the user**: the flow in `run` of `rig/field-test.ts`. One `check(name, read, expected)` per observable. `read` runs again until it gives `expected`. A check that nothing happened takes `{ settled: true }`: it waits, then reads.
- **A new kind of row or link**: `rig/pages/list.html`. Name page shapes, never trackers.
- **A qui endpoint or a new answer**: `rig/fakes.ts`. The fake records each call, add, and opened page, so a check counts them.
- **A browser quirk**: `rig/browsers.ts`, behind `ExtensionBrowser`, so the flow stays one flow for both browsers.

## What the rig cannot reach

- The toolbar popup. The rig opens `popup.html` as a tab behind the tracker page, and the copy of the build gets access to `http://127.0.0.1/*` in its manifest. So the `activeTab` grant and the permission prompt never run.
- The context menus, the cross-seed window, and the "Other path…" window. No check covers them yet.
- The text of a notice. The rig reads only the notice id.
- A private window in a normal Firefox. A third run starts Firefox with every window private, where the extension has no IndexedDB, and checks only the connection and the page checks switch.
- An update from the released version. The rig writes the two old storage keys itself, then restarts the browser.

## Traps

- A page check reads only the rows near the screen, so the tracker page must be the front tab while it is checked. Call `front(page)` before each check that waits for badges.
- Chrome closes a page that gets a click while it is a background tab. `click`, `clickText`, and `clickLink` bring the page to the front first.
- The rig starts `/usr/lib/chromium/chromium` first, because `/usr/bin/chromium` is a wrapper that adds the desktop's flags and extensions.
- In Firefox, a script from `evaluateOnNewDocument` does not run on an extension page, `bringToFront` is refused there, and `goto` to it times out although the page loads. `extensionPage` and `front` in `rig/browsers.ts` handle all three.
- In Firefox, a tab match pattern takes no port. Find a tab by its full URL.
- The chooser lists "Cross-seed in qui" first, so its key 2 is the first click target.
- A Firefox restart removes the extension, because the rig installs it as a temporary add-on. Two prefs keep its id and its storage, and `restart` in `rig/browsers.ts` installs it again.
- `stopBackground` stops the Firefox background page from a script with browser privileges, which needs `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS`.
- `puppeteer-core` has an exact version in `package.json`. It drives Firefox over WebDriver BiDi, which changes between versions, so run the rig in both browsers after a bump.
