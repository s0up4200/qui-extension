# The secrets live where no script in a page can read them

A page check puts a script of the extension into a tracker page. In Firefox such a script can read everything in `storage.local`: Firefox has no way to limit that storage to the extension's own pages, as Chrome has with `setAccessLevel`. A tracker page cannot steer that script today. If a bug ever let it, the script could hand over the two secrets, the qui API key and the Basic Auth password. So the secrets live in the secret store, one record in IndexedDB of the extension's origin. A script in a page that opens IndexedDB gets the database of the page, in both browsers.

Only the background opens the secret store. The options page and the popup get the secrets from the background (`read-secrets`), which answers only a page of the extension. A page cannot always open the store itself: in a Firefox private window, a page of the extension has no IndexedDB.

In Firefox with "Never remember history" on, the extension has no IndexedDB at all, also in the background, and `storage.local` still works. There the secrets stay in `storage.local`, as in 0.6.0, and page checks stay off: the switch in options does not turn on and says why, so no script of the extension runs in a page while a script could read the key. Menu adds, "Cross-seed in qui", and "Other path…" work as before.

## Considered options

- **Page checks stay available without the secret store.** Less code, but it leaves the key in reach of the script for exactly the users of that Firefox mode.
- **No fallback to `storage.local`.** Those users could not save a connection, so the extension would do nothing for them.
- **`storage.session`.** It is empty after each browser start, so the user would enter the key at every start.
- **Encrypting the secrets in `storage.local`.** The key that decrypts them needs a place that a script in a page cannot read, which is the same problem.

## Consequences

- An update moves the secrets that 0.6.0 kept in `storage.local`: it writes them to the secret store, then removes them. After a downgrade to 0.6.0, the user enters the key again.
- A user who turns "Never remember history" on after that move enters the key again too, because the secret store is out of reach in that mode. Each start of the background turns page checks off while the secrets are in `storage.local`. When the mode is off again, the secrets move to the secret store at the next start.
- The other settings in `storage.local`, such as favorites and the server address, stay readable by a script of the extension in a page in Firefox.
- Checked on 2026-12-03 in Chrome 158 and Firefox 161: the secret store keeps its record over a restart of the background and of the browser, and a script injected into a web page finds no key in it. Firefox's "Clear cookies and site data" removed the IndexedDB of a web page and kept the extension's. Chrome's extension docs say that clearing browsing data keeps an extension's IndexedDB.
