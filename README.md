# Passagewise

An Obsidian plugin that imports ebook highlights into one note per book. Re-importing adds only new highlights and never rewrites text that is already in the note, including anything you wrote yourself.

![Passagewise before and after](https://formchime.com/assets/obsidian-gifs/passagewise-before-after.gif)
*Before → after: a long plain-text Kindle My Clippings.txt export becomes one note per book in Obsidian, with each highlight formatted as a quote.*

![Passagewise import picker with Choose a file on this device and Kindle My Clippings.txt](docs/picker.png)

![Pride and Prejudice book note after re-import, with earlier highlights kept and a My summary section left in place](docs/book-note-after-reimport.png)

Compatible with Kindle, Kobo, KOReader, and Moon+ Reader export files. Passagewise is not created or endorsed by Amazon, Rakuten Kobo, the KOReader project, or Moon+ Reader.

Passagewise Pro (Kobo, KOReader, and Moon+ Reader imports) is a one-time purchase of US$12 through Polar. Kindle imports are free. Not sold in Japan. [Terms](https://formchime.com/passagewise/terms) · [Privacy](https://formchime.com/passagewise/privacy)

**[Product page](https://formchime.com/passagewise/)** · **[Buy Passagewise Pro – US$12 once](https://formchime.com/passagewise/#pro)** · Install free: Settings → Community plugins → Browse → "Passagewise"

## Formats

- Free: Kindle `My Clippings.txt` (English, German, French, Spanish, Simplified and Traditional Chinese, Japanese, plus keyword support for Italian and Portuguese) and Kindle notebook HTML.
- Pro: KOReader `metadata.*.lua` sidecars and KOReader JSON exports, a Kobo `KoboReader.sqlite` database, and Moon+ Reader `.mrexpt` and shared `.txt`.

## How to use

1. Click the highlighter icon in the ribbon, or run **Import highlights** from the command palette.
2. Pick **Choose a file on this device…** (for example `My Clippings.txt` on a connected Kindle, or a file from the Files app on a phone), or pick an export file that is already in your vault.
3. A preview shows the detected format, each book, and how many highlights are new versus already in your notes. Nothing is written until you press **Import**. Turn **Preview before writing notes** off in settings to import as soon as a file is chosen.
4. Passagewise creates one note per book in the `Highlights` folder. If one note changed, it opens that note (an existing note opens at the first new highlight). If several notes changed, a list lets you open any of them. **Open notes from the last import** does the same later in the session.

**Upgrade to Pro or enter license key** opens Settings → Passagewise at the Pro section.

Files already in the vault also have **Import highlights** in their right-click menu. Note that Obsidian's file list hides `.txt`, `.html`, `.json`, `.lua`, `.sqlite` and `.mrexpt` files unless "Detect all file extensions" is on; the import picker always lists them.

## What a book note looks like

This is the default layout. It is unchanged when the templates in settings are left as they are, Highlight style is Blockquote, and Tags on new notes is empty.

Settings → Passagewise can switch new highlights to an Obsidian quote callout (`> [!quote]`). Highlights already in a note are not rewritten. A custom highlight template (Pro) overrides the style. **Tags on new notes** adds a `tags` list to a new book note only.

```
---
title: "Pride and Prejudice"
authors: "Jane Austen"
---

## Highlights

> It is a truth universally acknowledged, …

The famous opening: social pressure, not romance.

p. 3 · loc. 41–45 · 2016-03-26 ^pw-b402e2a9d5e45050
```

Each highlight ends with an Obsidian block ID (`^pw-…`). It is hidden in Reading view, and you can link to a single highlight with `[[Pride and Prejudice#^pw-b402e2a9d5e45050]]`. Passagewise uses these IDs to recognise highlights it has already imported.

Re-import rules:

- New highlights are added at the end of the section that holds the last imported highlight, so a later heading of your own (for example `## My summary`) stays below them.
- Existing text is never rewritten. You can edit quotes, add comments between highlights, add properties, or write above the Highlights heading.
- A highlight is skipped if its ID is already in the note, or if its text already appears in the note (for example the same quote from the Kindle HTML export after importing My Clippings).
- If you delete a highlight from the note and it is still in the export file, the next import adds it again. This is established behaviour (2026-11-21): the plugin does not remember deletions.
- If a note has no new highlights, it is not written at all.
- Exact repeats and "adjusted the highlight range" entries in one export are merged, keeping the longer text and any attached note.
- Two books are never written into the same file. If a file name would match a note that already belongs to another book, the second book is saved under a different name (the other note is left as it was).

## Templates

Settings → Passagewise has three templates: the note file name, the frontmatter, and the format of each highlight. Each one has a live preview and **Reset to default**.

The note file name applies on every import. Frontmatter and highlight templates apply while Passagewise Pro is active. On the free version the preview of those two still updates, and imports keep the default properties and highlight layout above.

| Variable | Inserts |
|---|---|
| `{{title}}` | Book title |
| `{{author}}` | Author (`{{authors}}` is the same) |
| `{{highlight}}` | Highlight text (`{{text}}` and `{{quote}}` are the same) |
| `{{note}}` | Note attached in the reading app |
| `{{page}}` | Page number, when the export has one |
| `{{location}}` | Location range, such as `41–45`, when the export has one |
| `{{date}}` | Day the highlight was made, such as `2016-03-26` |
| `{{color}}` | Highlight colour, when the export has one |
| `{{chapter}}` | Chapter title, when the export has one |
| `{{meta}}` | The default metadata line (`p. 3 · loc. 41–45 · 2016-03-26`, plus chapter and Moon+ Reader colour when those are shown today) |
| `{{blockId}}` | The block id for that highlight, `^pw-…` |
| `{{id}}` | The same `^pw-…` token as `{{blockId}}` |

`> {{highlight}}` puts a quote marker on every line of a multi-line highlight. Leading spaces on a template line are kept on every line of a multi-line value, so `  {{note}}` stays indented. Empty variables are left out, so `p. {{page}}` disappears when there is no page.

`{{id}}` and `{{blockId}}` both insert `^pw-…`. A caret already written before either variable is not repeated, so `^{{id}}` is `^pw-…` and not `^^pw-…`.

Every highlight still ends with its `^pw-` block id, even when the template does not mention `{{blockId}}`. Re-import uses that id, so a custom format does not create duplicates. If the highlight ends on a code fence (` ``` ` or `~~~`), the id goes on the next line so the fence still closes.

The default file name is `{{title}}`. A template without `{{title}}` (for example only `{{author}}`) can be the same for two books. Settings warns about that, and about characters a file name cannot contain (`\ / : * ? " < > |`). Those characters are removed. The warning does not stop the import: the second book gets a suffix instead of being written into the first book's note.

Templates are saved in this plugin's settings on the device. They are not sent anywhere.

## Network use

- Importing never uses the network. Passagewise does not talk to Amazon, Kobo, any cloud service, or USB devices; it only reads the file you choose. A file picked with **Choose a file on this device…** is read once in memory and is not copied into the vault.
- Pro license (only after you enter a key and press **Activate**): the key, the FormChime Polar organization ID, an activation ID and a device label such as `Obsidian – macOS – a1b2` are sent to Polar (`api.polar.sh`) to activate and validate the key, then at most once a day. **Remove** sends the key and activation ID to Polar to free the device slot. A key is accepted only if Polar reports the Passagewise Pro license benefit (`benefit_id` check), so keys for other FormChime products do not unlock Pro.
- Opening the settings tab without an active key calls `https://formchime.com/api/region` to decide whether to show Buy Pro (it is not sold in Japan). The server sees only your IP address and stores nothing.
- No telemetry, analytics or ads. Highlights, book titles, note contents, file names and vault names are never sent anywhere.
- The license key is kept in Obsidian Keychain (Obsidian 1.11.4+), otherwise in this plugin's `data.json`.

## Payment disclosure

The Pro settings row offers the bundle as a clear alternative: Or choose the [Obsidian Pro Bundle](https://formchime.com/obsidian-bundle/) (6 plugins, US$39 once), which includes Passagewise Pro. It is plain text with a link to that page. Nothing is loaded from the internet.

On the free version, importing a Kobo, KOReader or Moon+ Reader file shows a preview of the books and highlight counts (counted on your device) and that the format is part of Pro. That preview is a Pro prompt: it appears at most once per session, never when Pro is on, and **Don't show again** turns it off for good. After a free Kindle import with custom templates saved, the summary may add one line, at most once per session, saying the notes used the default layout; **See Passagewise Pro** opens settings and **Don't show again** turns the line off for good. Directly below either prompt, one plain-text line may mention Importwise, Binderwise and Sheetwise. Nothing is sent anywhere.

## Known limits

- No test against a physical Kindle, Kobo, KOReader, or Moon+ Reader device; fixtures are synthetic (see `test/fixtures/SOURCES.md`).
- A copied Kobo database that still has unsynced changes only in a `.sqlite-wal` file may be incomplete until the device is ejected cleanly.
- Mobile was checked only with Obsidian's desktop mobile emulation, not on a real phone.

## Develop

```
npm install
npm test
npm run lint
npm run build
```

`isDesktopOnly` is `false`. Source under `src/` does not use Node or Electron APIs. Kobo import reads SQLite directly in JavaScript (no WASM).

## Support

Email support@formchime.com.

## Other FormChime plugins

Step by step, with screenshots: [How to import Kobo highlights into Obsidian](https://formchime.com/kobo-highlights-to-obsidian/). Kindle steps: [How to import Kindle highlights into Obsidian](https://formchime.com/kindle-highlights-to-obsidian/). KOReader steps: [How to import KOReader highlights into Obsidian](https://formchime.com/koreader-highlights-to-obsidian/). Moon+ Reader steps: [How to import Moon+ Reader highlights into Obsidian](https://formchime.com/moonreader-highlights-to-obsidian/).

Other plugins from FormChime, each with a free version:

- [Importwise](https://formchime.com/importwise/): imports Word `.docx` files (including Google Docs downloads) as clean Markdown notes. [Guide](https://formchime.com/import-word-to-obsidian/)
- [Docxwise](https://formchime.com/docxwise/): exports an Obsidian note, a folder or linked notes to a clean `.docx` file. [Guide](https://formchime.com/obsidian-to-word/)
- [Streakwise](https://formchime.com/streakwise/): turns the habits in your daily notes into a heatmap and streak tracker. [Guide](https://formchime.com/obsidian-writing-streak/)
- [Binderwise](https://formchime.com/binderwise/): imports a Scrivener 3 or 2 zip backup as folders and notes in binder order. [Guide](https://formchime.com/scrivener-to-obsidian/)
- [Sheetwise](https://formchime.com/sheetwise/): imports an Excel or CSV file as a Markdown table and exports a Markdown table to `.xlsx`. [Guide](https://formchime.com/excel-to-obsidian/)
- [Mapwise](https://formchime.com/mapwise/): shows a note as a mind map built from its headings and lists. [Guide](https://formchime.com/obsidian-mind-map/)

Or choose the [Obsidian Pro Bundle](https://formchime.com/obsidian-bundle/) (6 plugins, US$39 once), which includes Passagewise Pro. Bought separately, the six Pro licenses are US$76.

See how all seven plugins fit together in order (01–07): [FormChime Obsidian Workflow](https://formchime.com/obsidian-workflow/).
