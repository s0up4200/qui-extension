# A checked page sees which rows get a badge

A page badge is an element in the tracker page's own document, next to the torrent link it marks. Its closed shadow root hides the instance and the torrent name, but a script of the page can still see that the element is there. So a site that is checked, or a script injected into it, can list torrent links of its choice and learn which of them the user's qui holds.

We accept this, because a badge in the row is the feature: an answer shown only in the popup would not mark the row. We keep the question narrow instead. Page checks are off until the user turns them on, and a check runs only on a site the user chose. A link gets a row only when it points to the page's own host (`shapeOf` in `lib/page-layouts.ts`), so a page cannot ask about another site's torrents by their numbers. A magnet names its torrent by info hash on any site, so a page can still ask about any hash it already knows.

We set no limit on the rows of one page. A limit low enough to slow a hostile page would also end the badges of a long visit to a page that loads its rows in place, and the page could reset any limit that follows its address.
