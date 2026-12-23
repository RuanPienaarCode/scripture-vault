# Scripture Vault

A complete Bible study vault for [Obsidian](https://obsidian.md) — the whole Bible as
notes, full-text search and reading in a pane, and an enrichment layer built from open
datasets.

**Start:** clone or download this repo → open the folder as a vault in Obsidian → allow
community plugins → press the book icon and follow the setup. No terminal needed.

---

## What's inside

| | |
| --- | --- |
| **The Bible as notes** | Every chapter a note, every verse linkable. Downloaded on first run. |
| **Search and reader** | A self-contained page hosted in an Obsidian view. Desktop and mobile. |
| **Highlights and notes** | Highlight, bookmark and annotate any verse. Stored per verse, so they survive a rebuild or a change of translation. |
| **Timeline and Translations** | Bible and church history on a single timeline, and two dozen English translations compared. |
| **Bible Search plugin** | Ships with the vault. Downloads the Bibles and extras you choose, and makes the page. |
| **Teaching layout** | Drop article folders in `Teaching/` and they join the search index. |
| **Extras** | Dictionary, prayers, On This Day, Church History and maps, fetched on demand. |

## Setup

Press the book icon in the ribbon. Setup asks two things, and nothing is downloaded until you
press Download, with the size on the button.

- **Which translations?** BSB and KJV are ticked, WEB is optional. All public domain
  (the KJV except in the UK), from [bible.helloao.org](https://bible.helloao.org).
- **Which extras?** Dictionary, maps and prayers are ticked. Church history, on this day and
  the period maps can be added now or later, where you use them.

You can start reading when the first Bible is ready. After you change your own notes, run
**Bible Search: Refresh the Bible page** (or press Refresh in Settings → Bible Search).

### Adding it to a vault you already have

Copy `.obsidian/plugins/bible-search/` into your vault's `.obsidian/plugins/`, enable
**Bible Search** in Settings → Community plugins, and press the book icon. Setup fetches the
page file from this repo if your vault doesn't have one.

## Layout

| Path | What it is |
| --- | --- |
| `.obsidian/plugins/bible-search/` | The plugin — view, setup, downloader, page builder |
| `Bible/bible-search-template.html` | The search/reader UI template |
| `Bible/build-bible-search.js` | Node builder — makes the same page as the plugin, for CI |
| `Bible/README.md` | The content contract: folder layout, verse-line format, anchor rules |
| `tools/import-bible.js` | Node importer for any translation on bible.helloao.org |
| `Teaching/` | Article folders — see its README |
| `docs/` | Setup guide and the enrichment layout spec |
| `data/` | The extras, fetched when someone asks for them |

## The enrichment layer (parked)

Generators for per-chapter cross-references, study hubs, public-domain commentary
excerpts and book intros — plus a link validator and its tests — are **not in the
current tree**. They and their ~50 MB of vendored datasets are parked so this repo
stays a plugin-and-search core that needs no Node.js at all.

Everything is preserved at the `v1.1.0` tag:

```sh
git checkout v1.1.0 -- sources tools docs
```

The note shapes those generators write stay frozen in `docs/enrichment-layout.md`,
which remains in the tree.

## Licensing

**Bible text.** Public domain only — **KJV** (except in the UK, where Crown letters
patent still control printing), **BSB** (public domain since 2023), and **WEB**. Modern copyrighted translations (ESV, NLT, AMP…) licence *passage* quotation,
not whole-Bible storage, so they aren't offered and their text isn't in this repo. Hold
the rights to one? `Bible/README.md` shows the exact file format to feed it in.

> **Note: check before you share a vault or its `Bible Search.html`** when it holds copyrighted
> translations or articles. Each person can set up their own in a few minutes.

**Datasets.** The parked enrichment kit vendors open data under `sources/` at the
`v1.1.0` tag — attribution details are in `sources/README.md` there.

**Code.** [AGPL-3.0](LICENSE) — use it, change it, share it, personally or
commercially; anything you distribute or run as a network service on top of it
has to be AGPL-3.0 with its source available too.

## Support

Free, and staying that way. If you would like to say thanks:
[PayPal](https://www.paypal.com/paypalme/ruanpienaar86)

## Credits

- Bible text: [bible.helloao.org](https://bible.helloao.org) (Free Use Bible API)
- Cross-references: [openbible.info](https://www.openbible.info/labs/cross-references/) (CC-BY) · Commentary: [CCEL](https://www.ccel.org/) · Dictionary: Strong's Hebrew and Greek dictionaries (public domain), digital text from [Open Scriptures](https://github.com/openscriptures/strongs)
- Place coordinates: [openbible.info Bible Geocoding Data](https://github.com/openbibleinfo/Bible-Geocoding-Data) (CC-BY 4.0) · Coastlines, lakes and rivers: [Natural Earth](https://www.naturalearthdata.com/) (public domain)
