# Changelog

## 0.4.3

- The Get Passagewise Pro row and the bundle row in More from FormChime now offer the Obsidian Pro Bundle as a clear alternative: six Pro licenses, including Passagewise Pro, US$39 once. Buying Passagewise Pro on its own stays US$12. The README says the same.

## 0.4.2

- Settings adds a More from FormChime section with plain links to Importwise, Binderwise, Sheetwise, Docxwise and Streakwise, plus the US$39 six-plugin bundle (Passagewise, Importwise, Binderwise, Sheetwise, Streakwise and Docxwise; US$39 once instead of US$76).
- The Get Pro row and README describe the bundle as all six Pro licenses.
- The plain-text line under free Pro prompts also mentions Sheetwise (Excel/CSV). Nothing is sent anywhere.

## 0.4.1

- README screenshots of the import picker and a book note after re-import.
- Plugin author is FormChime.
- Free-version Pro prompts for Pro-format files and custom templates each respect Don't show again, show at most once per session, and never appear when Pro is on. One plain-text line under the prompt mentions Importwise and Binderwise. Nothing is sent anywhere.

## 0.4.0

- Import preview: after a file is chosen, Passagewise shows the detected format, each book, and new versus already-imported highlights. Nothing is written until Import. The preview can be turned off in settings.
- On the free version, a Kobo, KOReader or Moon+ Reader file shows the same kind of preview, with each book and its highlight count, before Pro settings. Nothing is written.
- Highlight style: Blockquote (the original layout) or an Obsidian quote callout for new highlights. Existing highlights are not rewritten. A custom Pro highlight template overrides the style.
- Optional tags on new notes. Existing notes are not rewritten.
- After an import that changes several notes, a list opens so any of those notes can be opened. **Open notes from the last import** is in the command palette for the rest of the session.

## 0.3.3

- License activation and validation requests now send the `Polar-Version: 2026-10` header, so they keep using the current Polar API version after Polar switches unversioned requests to 2027-01 on January 11, 2027. No change to license behavior.

## 0.3.2

- Importing a Kobo, KOReader or Moon+ Reader file on the free version: the notice now says how many highlights and books the file holds (counted on your device) before saying that format is part of Pro. Still one notice per session.
- A free Kindle import while custom properties or highlight templates are saved: the import summary adds one line saying the notes use the default layout, with See Passagewise Pro and Don't show again. At most once per session, never when Pro is on, and never again after Don't show again. Nothing is sent anywhere.

## 0.3.1

- After Buy opens checkout, the Get Passagewise Pro row shows where Polar emails the license key and where to paste it. The line lasts only until you leave settings. It is not saved.
- The Get Passagewise Pro description ends with a static line about the four-plugin bundle (US$39, link to the bundle page). Nothing is loaded from the internet. The line is part of that row, so it stays hidden when Pro is already active or the region check does not show Buy.

## 0.3.0

- Custom templates for the note file name, the frontmatter, and each highlight. Settings shows a live preview and Reset to default. The file name applies on every import. Frontmatter and highlight templates apply while Passagewise Pro is active. On the free version the preview still works, and imports keep the default properties and highlight layout.
- The default note is unchanged.
- A highlight always ends with its `^pw-` block id, including when the template leaves it out, so a later import still skips highlights that are already in the note.
- If a file name would belong to a different book, that book is saved under another name. The other note is not overwritten.
- The file name template warns about characters a file name cannot contain, and about a template that could give two books the same name.

## 0.2.1

- Open Pro settings from the command palette and from the import notice.

## 0.2.0

- Moon+ Reader import (`.mrexpt` and shared TXT), labelled in the import list.

## 0.1.0

- First public release. Kindle, Kobo and KOReader import, one note per book, no duplicate highlights and no overwrites of text you wrote.
