# What Octavo opens

An honest list. "Good" means the file looks as its maker meant in our test files. "Simplified" means the content is there but some of the look is not. "Words only" means text without layout.

Every kind here has a generated test file in [`fixtures`](../fixtures/make.py), unless it says *not tested*. The files are small and tidy. Real ones are messier, so expect surprises, and please report them.

## Documents

| Format | Android | iPhone and iPad | Can be changed |
|---|---|---|---|
| PDF | Good. Dark pages, search, contents, passwords | Good. Search, contents, passwords | Highlight, draw, notes, sign, fill in forms, turn, move and delete pages |
| Word: docx, docm, dotx | Good for text, tables, pictures, charts, headers and lists. Pages break in slightly different places than in Word. Text boxes sit just before the text they belong to. SmartArt, shapes without words and some equations are missing | Same | Words, bold, italic, underline, paragraph styles, adding and removing paragraphs |
| Excel: xlsx, xlsm, xltx | Good for values, number formats, colours, borders, merged cells, frozen panes, pictures, common charts and conditional colours, scales and bars. No icons in cells, pivot tables as last saved | Same | Values and formulas in cells, bold, italic, underline |
| Older Excel: xls, xlsb | Simplified: values and column widths, few colours | Same | No |
| PowerPoint: pptx, pptm, ppsx | Good. No animations, video or sound | Same | The words on a slide |
| Older Word and PowerPoint: doc, ppt | **Words only** | Shown by iOS itself. No search | No |
| OpenDocument: odt, odp | Simplified. Text, tables, pictures and basic styles | Same | No |
| OpenDocument sheet: ods | Simplified: values and column widths | Same | No |
| RTF | Simplified | Same | No |
| CSV, TSV | Good. Finds the separator and the alphabet by itself | Same | Cells, up to 2 MB and in UTF-8 or UTF-16 |
| Pages, Numbers, Keynote | Only the preview stored inside, if there is one (*not tested*) | Shown by iOS itself (*not tested*) | No |

Macros are never run. Word, Excel and PowerPoint files from 2007 on open with their password, but can then only be read, not changed. Older ones (doc, xls, ppt) and OpenDocument files with a password don't open yet.

**Formulas.** A sheet shows the results it was saved with. When a file has none, or after you change a cell, Octavo works them out itself. It knows more than 100 everyday functions. Where it meets one it doesn't know, it keeps the last saved result, or leaves the cell empty and says it was saved without a result. Excel works everything out again when it opens the file. You can type formulas too, starting with `=`, with English names and commas. One that Octavo can't work out, or that uses its own result, is not kept, because it could make Excel call the file damaged.

**What can't be changed.** Rows and columns can't be added inside a sheet, because every formula that points past them would have to move. The heading row of an Excel table, cells filled by an array formula, protected sheets and digitally signed files are left alone. On slides, lines with a break in them are shown but can't be changed.

## Text and data

| Format | How it is shown | Can be changed |
|---|---|---|
| Text and logs | Plain, in any common alphabet, also very long files | Yes |
| Code, JSON, XML, YAML and many more | Coloured, with line numbers | Yes |
| Markdown | Formatted | Yes, as text |
| Web pages (html) | Formatted. No scripts, and nothing is loaded from the internet | No |
| SQLite database | Tables, with the first rows of each | No |
| Email (eml), calendar (ics), contacts (vcf) | As a readable card. Pictures from the internet stay out of emails | No |
| Fonts: ttf, otf, woff | A specimen page | No |

## Pictures

| Format | Android | iPhone and iPad |
|---|---|---|
| JPEG, PNG, GIF, WebP, BMP, ICO | Good, very large ones too | Good |
| HEIC | Good on Android 9 or later | Good |
| AVIF | Good. Before Android 12 through the web view (*not tested*) | Good |
| JPEG XL, TIFF, PSD | Good. Photoshop files show the flattened picture | Good |
| SVG | Good. Scripts and outside links don't work | Same |
| Camera RAW: DNG, CR2, NEF, ARW and others | Whatever the phone itself can decode (*not tested*) | Same (*not tested*) |

Pictures can't be changed.

## Books and comics

| Format | How it is shown |
|---|---|
| EPUB | Good. Contents, search, text size, remembers the place |
| MOBI, AZW3, FB2 | Same viewer (*not tested*). Books with copy protection don't open |
| CBZ | Good |
| CBR | No: it needs a decoder with an unsuitable licence |

## Zip files and other archives

| Format | Android | iPhone and iPad |
|---|---|---|
| ZIP, JAR, APK | Look inside and open files | Same |
| TAR, and gz, bz2, xz | Same | Same, up to 300 MB unpacked |
| 7z | Same | Same, for smaller archives |
| RAR | No | No |

Files locked with a password inside an archive can't be opened. Names that try to escape the archive are kept inside, and files that unpack to an unreasonable size are stopped.

## Sound and video

Whatever the system plays. On Android: mp4, m4v, mov, webm, mkv, mp3, m4a, flac, wav, ogg, opus. On iPhone: mp4, m4v, mov, mp3, m4a, flac, wav. Only mp4 and wav have been tested. No separate subtitle files yet.

## Everything else

A file Octavo doesn't know is never a dead end: you see its name and size, and can view it as text, view its bytes, or pass it to another app.

## What saving does to a file

- **Text** files: only the characters you changed are different. Alphabet and line endings stay.
- **Word and Excel** files: only the changed paragraph or cell is rewritten. All other parts of the file are copied byte for byte. Checked by opening the results in other software and comparing.
- **PDF on Android**: changes are added after the original, which stays in the file untouched.
- **PDF on iPhone**: iOS writes the whole file again, which can drop things it doesn't understand. So there, changes can only be saved as a copy.
- Signed Office files, signed PDFs on iPhone, and files inside archives can't be changed. In a signed PDF on Android, changes go after the signed part, so other software can still tell what was signed.
- Saving a copy is always the first choice. Replacing the original is the second.

## Links

Links work the same way in every format that has them. The app never opens anything by itself.

| Link to | What a tap does |
| --- | --- |
| A web page, an email address, a phone number | Shows the address and asks before another app opens it |
| A heading, page, slide, cell or bookmark in the same file | Goes there |
| A footnote in a book or an OpenDocument text | Shows the footnote at the bottom of the screen |
| Another file, or a place that isn't in the file | Says why it can't be followed |

This covers PDF, Word, Excel, PowerPoint, OpenDocument, RTF, Markdown, web pages, books, email, contacts and calendar events. Addresses written out in plain text files work too. Word files from before 2007 lose their links, because only their words are shown.

## Opening from other apps

- **Android:** Octavo is offered under "Open with" and "Share" for every kind of file, also when the other app gives no type or a wrong one. Several files shared at once go into the list on the home page. Shared text opens as a small text file.
- **iPhone and iPad:** "Open in Octavo" in the share sheet, and tapping a file in the Files app.
- Octavo has no web address or `octavo://` links of its own, because it has no accounts and nothing online to point to.

## Open files with Octavo

No app can make itself the default for files, on either system. You choose it, one type at a time, and Octavo shows the way under Settings, Open files with Octavo.

**Android.** The list there says what opens each kind now: PDF, Word, Excel, PowerPoint, pictures, text, e-books, zip files, audio and video. Tap one, tap Continue, and Android asks. There are two ways that can look:

1. **You see a list of apps with "Just once" and "Always" below it.** Tap Octavo, then "Always". Done.
2. **Another app, often Drive, is at the top with "Just once" and "Always", and Octavo is under "Use a different app".** You opened such a file with that app before, and Android now offers "Always" only for that one. Tapping Octavo opens the file this once, however often you do it. Octavo notices this and takes you through the way out:
   1. Tap "Always" for the app at the top, and come straight back to Octavo.
   2. Tap "Clear default preferences" on that app's settings page, which Octavo opens, and come back.
   3. Now Android asks afresh. Tap Octavo, then "Always".

This is how Android 13 and later behave. Up to Android 12, tapping Octavo once brings it to the top, and Octavo makes Android ask again by itself.

If another app already opens a kind of file, Octavo names it and opens that app's page in Android's settings, where "Clear default preferences" (or "Clear defaults") makes Android ask again.

- Android has no settings page for choosing an app by type of file. The one called "Default apps" is for the browser, phone, messages and so on. "Open by default" is about web links, and can only clear a choice.
- Android remembers each type on its own, so docx and doc are two choices, and pictures are five. The list says which are still open.
- To see which app opens these types, Octavo asks Android about them and about nothing else on your phone.
- Android may ask again after you install another app that opens the same files.
- An app that sends a file under the wrong type, or shows files itself, goes its own way. Phone makers also change the question, so it may look different on yours. This was tested on an emulator with Android 16 only.
- On Samsung phones with One UI 8.5, the My Files app shows PDFs itself, whatever was chosen. People report a switch for it in My Files' settings, "Use in-app viewer for supported files". This wasn't tested.

**iPhone and iPad.** In the Files app, touch and hold a file, tap Get Info, and choose Octavo next to Always Open With. iOS doesn't let an app do this for you, or see what you chose. It applies to files opened in the Files app.
