# TidyReader

A Firefox extension that turns any web page into a clean, readable copy: strip it down, delete what
you don't want, lay it out in columns, style every kind of element, then print it or save it as a
PDF, save it as a Markdown note, or read it one word at a time (RSVP). Written from scratch (not derived
from any other print extension).

**Not built yet:** a one-click PDF export (printing and choosing *Save to PDF* works today).

## Install

Get it from [addons.mozilla.org](https://addons.mozilla.org/firefox/search/?q=TidyReader) (search for
*TidyReader*) and click **Add to Firefox**. Firefox keeps it up to date.

**Try the code in this folder (lasts until Firefox restarts):** open `about:debugging#/runtime/this-firefox` →
*Load Temporary Add-on…* → pick `manifest.json`.

**Keep an unreleased build:** release Firefox only runs signed add-ons, so use Firefox Developer Edition / Nightly,
set `xpinstall.signatures.required` to `false` in `about:config`, and install the zip made by `npm run build` from
*Add-ons → ⚙ → Install Add-on From File*.

Needs Firefox 140 or newer.

## Using it

Click the toolbar button (or **Alt+Shift+P**, or right-click → *Open in TidyReader* / *Open selection in TidyReader*).
A new tab opens with the cleaned page. Everything is undoable (**Ctrl+Z**, **Ctrl+Shift+Z**).

| Tool | What a click does | Shortcut while on another tool |
|------|-------------------|-------------------------------|
| **Delete** (its own group, far left) | deletes the highlighted element. The small arrow on its right switches it to **Section** (a heading and everything under it, up to the next heading of the same or higher level) or **To end** (the element and everything after it: comments, footers…) | hold **Alt** for section, **Ctrl** for to end |
| **Select** (the default) | adds the block to a selection; **Shift**-click selects a range. Then use **Actions** (next to the tools, top left) to delete the selection, wrap it in a quote or edit its HTML | hold **Shift** |
| **Edit** | puts a text cursor where you click, so you can type (see *Editing text and HTML*) | |
| **Span** | makes an element span all columns (tables, wide images) | |
| **Break** | forces a page break before it; click again for a column break, again to clear | |
| **Browse** | turns editing off so links work | |

**Actions** (enabled once something is selected; **Esc** clears the selection):

- **Delete** removes the selected blocks (the **Delete** / **Backspace** key does the same).
- **Wrap in quote** puts the selected blocks inside a block quote. Blocks that are next to each other share
  one quote, so select the first and last block with Shift-click to quote everything between them. Blocks
  that are apart each get their own quote, and nothing is moved. Selecting a list item quotes the whole
  list, and a table cell the whole table. Style it with the **Quote** row in *Element styles*.
- **Remove quote** takes the selected blocks out of the quote around them.
- **Edit HTML…** opens the HTML of the selected block (see below).

The mouse pointer becomes an arrow with a small trash can whenever a click will delete (Delete, Section,
To end, including when Alt or Ctrl switches to them). While hovering, **↑ / ↓** widen or narrow what is highlighted. **Remove all…** deletes every image,
table, list, nav/sidebar/footer…, or unwraps all links. The selector box removes anything matching a CSS
selector. **Source** switches between the recipe card (on recipe pages), the reader-view article, the whole
page, and your selection.

### Editing text and HTML

**Edit** makes the article, title block included, editable. A dashed line shows what you can type in.

- **Ctrl+Z** and **Ctrl+Shift+Z** undo and redo your typing while the cursor is in the text. The **Undo** and
  **Redo** buttons work in bigger steps: a step is recorded after about a second without typing, and when you
  leave the text or the tool.
- Keys only edit text here. Delete, Backspace and the Shift / Alt / Ctrl tool shortcuts do not remove blocks,
  and clicking a link does not open it. **Esc** goes back to Select.
- Pasting inserts plain text, so the formatting and markup of where you copied from stay behind. Dragging
  text or pictures in is switched off.
- A title you type over is also used for the PDF and Markdown file names, the Markdown heading and the RSVP
  reader. Other changes to the title block (author, site name, date) change the page and the PDF only.

**Actions → Edit HTML…** is for markup. Pick a block with **Select** (**↑** while pointing at it picks the
element around it) and the box shows its HTML; **Apply** (or **Ctrl+Enter**) puts yours in its place, and
**Esc** cancels. Several blocks can be edited together if they are next to each other. An empty box deletes
the block. You can use `style` and `class` attributes; scripts, event handlers, frames, forms, `<style>` and
`id` attributes are removed, and you are told what was taken out. Use Custom CSS for styles that should apply
to every page.

Both kinds of change go into the undo history, print, and are saved by Save as Markdown (Markdown keeps the
text and structure, not `style` or `class`). They belong to this tab only: closing it loses them, and
TidyReader never changes the web page itself.

### Recipes

On a page that publishes a recipe, TidyReader opens the **Recipe card** first: a photo, the description, the
times and yield, the ingredients, the equipment, numbered instructions, the notes and the nutrition facts, and
none of the story, menus and ads around them. The plantyou.com chia berry jam page prints as 16 pages in
reader view and 2 as a recipe card (1 with the Two columns preset). The recipe is read from the page's
schema.org `Recipe` data (JSON-LD), which almost every recipe site includes; the photo, the **Notes** and
**Equipment** sections and the ingredient group names ("For the sauce") are read from the recipe card on the page
when there is one. Ingredient groups are only recognised on WP Recipe Maker pages. Pick **Article** or **Whole
page** in **Source** to see the rest of the page. A page with several different recipes (a round-up) gets no
recipe card, since there is no telling which one you want.

### Links at the end

*Header, images & links* → **List the addresses at the end** (off by default, and saved with the preset) keeps
web addresses out of the middle of the text. Each link in the article gets a small bracketed number, like
**[3]**, and a **Links** section at the very end of the page (below the article and below any footnotes, in
smaller type, across the full width even with several columns) lists each address once:

```
[1]  Why we still love maps — https://example.com/maps
[2]  https://example.org/report?id=7
```

- A number is in brackets and on the line, not raised, so it cannot be mistaken for a footnote number.
- The same address is one entry, and every link to it shows the same number. The entry is named after the first
  link text that says something (not "here" or "read more"); if the link's text is the address itself, only the
  address is shown. The list is numbered in the order the links first appear.
- Tracking parameters (`utm_…`, `fbclid`, `gclid`, `mc_cid` …) are left out of the printed address only; the
  link still opens the original address, in the list as well as in the text.
- Left out: links to another part of the same page, footnote numbers and their "back" links, `mailto:` /
  `tel:` / `javascript:` links, picture links (no text to name them by), and any link inside a **Notes**,
  **References**, **Footnotes**, **Endnotes** or **Bibliography** section, which is already a list. Links under
  any other heading, such as "Further reading" or "Sources", are listed like all the others.
- Tick **Number the links in the text** off for a list with no numbers in the text, if you want the
  addresses available but the article untouched.
- The list is rebuilt after every edit, undo and redo, so deleting a section removes its links from the list
  and renumbers the rest. It is not part of the article you edit: the Delete tools do not touch it, and Save as
  Markdown and the RSVP reader leave it out. (In Markdown the links stay where they were, as `[text](address)`.)
- With the list on, a listed link does not also print its address in the text (the older **Print the address
  after each link** option); a link that is left out of the list still does.
- To restyle the list use Custom CSS: `#pf-links`, `.pf-links-title`, `#pf-links li`, `.pf-ref-n`, `.pf-ref-text`,
  `.pf-ref-url`, and `a[data-pf-ref]::after` for the number in the text.

### Save as Markdown and the RSVP reader

The small arrow next to **Print / Save as PDF** opens a menu with **Save as Markdown**, **RSVP reader**
and **Export settings…** (which jumps to the *Export & reading* section of the right-hand panel). Both
use the article as it is on screen, so anything you deleted or quoted is deleted or quoted there too.

**Save as Markdown** writes a `.md` note: a properties block (title, source, author, site, description,
published and created dates, tags), the title as a heading, then the text with headings, lists, quotes,
code, tables, links, images (as links) and footnotes (`[^1]`). Every part can be switched off.

*Where does it save?* A Firefox extension may not write to an arbitrary folder, so there are three choices
under **Save to**:

| Save to | What happens |
|---------|--------------|
| **Downloads folder** | saved without asking, straight into Firefox's Downloads folder. To move that folder, change it in Firefox *Settings → General → Downloads*. |
| **A different folder** (default, `TidyReader`) | saved without asking, into a folder *inside* Downloads that you name (`Notes/Archive` works too; it is created if missing). |
| **Ask me each time** | Firefox's own Save dialog opens, so you can pick any folder on the computer; it opens in the folder you used last. |

A name that already exists gets `(1)` added instead of being overwritten.

The *File name* box takes `{title}`, `{site}`, `{author}` and `{date}` (published date, else today), and
the line under the settings always shows where the next note will go.

**RSVP reader** shows the text one word at a time with one letter of each word highlighted and held in the
middle of the window, so your eyes do not move. It reads the article (the title first if the title block is
on), not the footnotes. **Space** plays and pauses (so does a click on the word), **← / →** jump a sentence
back or forward (**Shift** + arrow: one word), **↑ / ↓** change the speed by 25 words per minute, and the
slider seeks. **Esc** closes it. Commas and full stops get a longer pause (switch that off in the settings),
long words are shown a little longer, and the time left is shown. The speed you set is remembered.
Words joined by an em dash are shown one at a time: “lot—except” is “lot—”, with a short pause, then “except”.

### Settings (right-hand panel)

- **Page & columns**: 1–8 columns, gap, divider line, balanced or sequential fill, title across all
  columns, paper size, orientation, margins (CSS order: top right bottom left; the default is
  `0.5in 0.75in 0.5in 0.75in`). The first block of the article never has space above it.
- **Text defaults**: font, size, line height, colour, alignment, hyphenation, paragraph spacing.
- **Element styles**: font, size, weight, style, line height, colour and extra CSS for the title, byline,
  h1–h6, paragraphs, list items, quotes, code, links, captions and table cells. **Anything left blank
  falls back to the text defaults**, and headings fall back to a sensible relative scale.
- **Header, images & links**: choose what the title block shows, hide/greyscale/limit images, print link addresses or list them at the end.
  The title block is the title and subtitle, a rule, then the site icon and web address, then the site name, then the author
  on the left with the date on the right. The date comes from the page's metadata, its JSON-LD, or a
  `<time>` element, in that order. The spacing inside the title block is set by the five values in
  `HEADER_SPACING` near the top of `lib/css.js` (reload the add-on after editing), or per page with
  Custom CSS such as `.pf-by { margin-top: .4em }`.
- **Custom CSS**: anything you like, applied last (it always beats the generated rules). `@page` rules
  work; `@media print` works. The panel lists the selectors and variables you can use.
- **Export & reading**: where Markdown is saved, the file name, what goes in the note, and the RSVP speed,
  text size, highlight colour and punctuation pauses. These are global and are **not** part of a preset.

### Presets

Five built-in presets (including *Two columns* with `h2` at 16px Arial, and a landscape *Newspaper*).
**Save** keeps your tweaks under a name, **Export / Import** moves them between machines (JSON), and
**Use this preset on *site***  opens that preset automatically whenever you print a page from the site.
Your last-used settings are remembered between pages. Only import preset files you trust: they can
contain custom CSS.

## Privacy and permissions

Nothing leaves your computer: the extension makes no requests of its own (the viewer shows the page's
images and its site icon by loading them from the site they came from, as the page did, without a
referrer; turn the icon off in *Header shows*), there is no analytics, and
page content is kept in `storage.session` (gone when Firefox closes). Permissions:

- `activeTab` + `scripting`: read the page you click the button on, only when you click.
- `storage`: save presets and settings.
- `downloads`: save the Markdown note (nothing else is ever downloaded).
- `contextMenus`: the two right-click entries.

Page content is run through DOMPurify before it is shown (no scripts, forms, frames, inline styles).

## Known limitations

- Firefox does not honour `break-after: avoid` between columns, so a heading can end up at the bottom of
  a column. Use the **Break** tool (column break) on that heading.
- Images load from their original site; ones that need your login or block hotlinking won't show.
- Some sites list an image only in a `srcset` (several sizes) and give it no plain address. TidyReader uses the
  size the page itself showed, or else one about 1200 pixels wide, so it prints well without a huge download.
  An image that finished loading always gets the exact file the page loaded, never a different size from its
  `src` attribute, and an empty placeholder (a 1-pixel GIF, an empty SVG) is never used as the picture.
- On a long article the text extractor (Readability) can keep only the body and drop the picture in the
  article's header. TidyReader puts that lead picture back when it is inside the story (the `<article>`, or
  `<main>` on a page without one), comes before the first paragraph, is at least 300 x 120 pixels, and is in a
  `<figure>`, a `<header>`, or a wrapper whose class names it as the lead, hero or featured picture. A credit line
  is only kept when the picture is in a `<figure>`. A lead picture placed any other way is not restored; switch
  Source to Whole page for those.
- Substack footnotes are kept and shown after the text, each with its number at the start of its line, and
  the numbers in the text become superscripts (the links between the two are dropped: there is no page to
  jump around in). A note that starts with an image gets its number on a line of its own above it. Footnote
  markup on other sites is whatever Readability keeps.
- The link list leaves out links inside a section whose heading is exactly Notes, References, Footnotes,
  Endnotes, Bibliography, Works cited or Citations (or that has the matching ARIA role). A references list
  under some other heading is listed like any other links. Tracking parameters are only recognised by name
  (the common `utm_*`, `fbclid`, `gclid` family), so other referral codes stay in the printed address.
- The recipe card needs the page's JSON-LD recipe data with ingredients and steps. Pages that only mark their
  recipe up some other way (old microdata, plain text) are shown as articles.
- Whole-page mode keeps what is visible but can't recreate a site's own layout; article mode needs an
  article-shaped page (Readability decides). Switch **Source** if one gives a poor result.
- Restricted pages (`about:*`, addons.mozilla.org, Firefox's PDF viewer) cannot be read by any extension;
  the toolbar badge shows `!` and its tooltip says why.
- The two right-click menu entries and Alt+Shift+P were not exercised by the automated tests.
- Markdown is saved only inside the Downloads folder or through Firefox's Save dialog. An extension cannot
  be given an arbitrary path such as another drive. For a folder elsewhere (an Obsidian vault, say) use
  *Ask me each time*, or move or link the Downloads sub-folder to it yourself.
- The Save dialog ("Ask me each time") is a native window and is not covered by the automated tests. The
  two Downloads routes are tested against real files in Firefox.
- Markdown conversion covers what article pages contain. Things with no Markdown form (colours, columns,
  fonts, page breaks) are not kept; images stay as links to the original site.

## Development

```
npm test              # unit tests (Node 22+): settings, CSS generator, presets, history, content, export, RSVP timing
npm run dev           # dev server on :5173, then open tests/harness/index.html
npm run lint          # web-ext lint
npm run build         # dist/tidyreader-<version>.zip
python tests/firefox/e2e.py   # real headless Firefox: installs the add-on, presses the button, prints PDFs
                              # (needs: pip install selenium pypdf, and the dev server running)
```

`tests/harness/*.html` run the DOM, picker, extraction, sanitiser, Markdown and RSVP text tests in any browser (the e2e script
runs them in Firefox). The viewer can be developed without installing the extension: the dev server
injects `tests/shim.js`, a fake `browser.*` API.

Layout: `background.js` (button → extract → open viewer), `content/recipe.js` and `content/extract.js` (run in the page),
`lib/` (settings model, CSS generator, DOM operations, picker, presets, storage, Markdown and export, RSVP engine, link list, text and HTML editing), `viewer/` (the UI),
`vendor/` (see `vendor/README.md`: Mozilla Readability, Apache-2.0; DOMPurify, Apache-2.0 / MPL-2.0).

The article is rendered inside a shadow root so custom CSS can never break the toolbar. All generated CSS
is wrapped in `:where()` (zero specificity), which is why your own selectors always win.

## Releasing a new version

`.github/workflows/release.yml` sends a tagged version to Mozilla as a public (listed) version of the add-on and
creates a GitHub Release for it.

One-time setup: create an API key at <https://addons.mozilla.org/developers/addon/api/key/> and save its
*JWT issuer* and *JWT secret* as repository secrets named `WEB_EXT_API_KEY` (the issuer) and
`WEB_EXT_API_SECRET` (the secret), the names `web-ext` itself uses
(GitHub: *Settings → Secrets and variables → Actions → Secrets*; `AMO_JWT_ISSUER` / `AMO_JWT_SECRET` also work).
Never commit them. If a run says the key is zero-length, a secret is missing, empty or spelled differently.
If a run fails at the signing step with *Unauthorized* / *Error decoding signature*, Mozilla did not accept the key
and secret: the secret was copied wrongly, belongs to a different key, or the key was regenerated on Mozilla's
page (which invalidates the old secret). Copy both values from that page again and save them over the old
ones. The workflow strips spaces and line breaks around them, and its log says how long each value is and
whether they look swapped (the issuer starts with `user:`), without printing them.

Each release: raise `version` in `manifest.json` and `package.json` (Mozilla refuses a version number it has already
seen), commit, then

```
git tag v0.1.8
git push origin v0.1.8
```

The workflow runs the tests and lint, checks that the tag matches both version numbers, submits the version, and
creates the release. It does not wait for Mozilla's review, so the release has no `.xpi`. When the version is
approved, the store offers it and installed copies update by themselves. Check its status, and add release notes,
in the [Developer Hub](https://addons.mozilla.org/developers/addons). The license carries over from the previous
listed version.

A run always uses the workflow file as it was at the tagged commit. After fixing the workflow or the secrets
because a run failed *before* Mozilla accepted the upload, move the tag to the new commit: `git tag -d v0.1.8`,
`git push origin :refs/tags/v0.1.8`, `git tag v0.1.8`, `git push origin v0.1.8`. If Mozilla did accept the upload,
raise the version instead; if only the GitHub Release is missing, create it on GitHub by hand.

Submitting by hand works too: run `npm run build`, then upload the zip from `dist/` as a new version in the
Developer Hub.

## License

TidyReader is released under the [MIT License](LICENSE). It bundles Mozilla Readability (Apache-2.0) and
DOMPurify (Apache-2.0 / MPL-2.0) in `vendor/`, each under its own license; the license texts are kept next
to the code. TidyReader is an independent, from-scratch extension and contains no code from PrintFriendly.
