# A plain click trusts what the page draws

On an automatic site with a click target, a plain click on a torrent link sends the torrent to qui. The tracker page draws everything around that link, so a hostile page, or a script injected into a tracker page, can dress a magnet of its choice as another button, or slide one under the pointer. From inside the page, the extension cannot know what the user meant to click.

We lower the risk where the page check can see it. It catches only a trusted plain left click on a link of a row that `lib/page-layouts.ts` knows. It skips a link, or a clicked element inside one, that is hidden by opacity or visibility, or that covers more than a quarter of the screen. The chooser closes when the page removes, moves, or restyles it, and it ignores number keys typed into a field. The background runs a choice only when the site's current choices hold it. The "Torrent Added" notice names the torrent, so an add the user did not mean shows at once.

What remains: a link of normal size that the page draws as something else can still send its torrent to qui. We accept this, because clicks stay off until the user picks a target for a site, and the notice shows each add.
