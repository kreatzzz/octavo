# Octavo

One quiet app that opens almost any file on your phone: PDF, Word, Excel, PowerPoint, OpenDocument, pictures from HEIC to Photoshop, e-books, archives, code, email, sound and film. The document fills the screen, and the home screen reads like a book's contents page, with each file and the place you stopped.

It works offline. [Nothing is collected](docs/privacy.md). There are no accounts, no ads, no tracking and nothing to buy. Your files never leave the phone. The Android app goes online for one thing only: to look for its own updates. You can turn that off.

**This is an early version.** It is tested on Android emulators and iPhone and iPad simulators, and hardly on real phones yet. Keep your originals.

## Android, in Material 3 Expressive

<p>
<img src="docs/images/android-home.png" width="24%" alt="The list of recent files, each with the place it was left">
<img src="docs/images/android-word.png" width="24%" alt="A Word document">
<img src="docs/images/android-sheet.png" width="24%" alt="A spreadsheet">
<img src="docs/images/android-pdf.png" width="24%" alt="Drawing on a PDF">
</p>

## iPhone and iPad, in Liquid Glass

<p>
<img src="docs/images/ios-home.png" width="24%" alt="The list of recent files">
<img src="docs/images/ios-word.png" width="24%" alt="A Word document">
<img src="docs/images/ios-sheet.png" width="24%" alt="A spreadsheet in dark mode">
<img src="docs/images/ios-pdf.png" width="24%" alt="Drawing on a PDF">
</p>

## Get it

- **Android 9 or later:** download `octavo.apk` from the newest [release](https://github.com/kreatzzz/octavo/releases) and open it on your phone. The app tells you about new versions and installs them when you say so. If Android says it isn't compatible with your phone, take `octavo-universal.apk`.
- **iPhone and iPad, iOS 26 or later:** Apple requires you to sign the app with your own account first. [How to do that](docs/iphone.md).

## What it does

- Opens files from any app, and shares, prints or saves copies.
- Can be the app your files open with. [How to set that](docs/formats.md#open-files-with-octavo).
- Follows links inside documents, and asks before opening web pages, email or phone numbers in another app.
- Search, contents, page numbers, zoom, dark mode, tablet layouts. It returns to where you stopped.
- Small changes: highlight, draw, write notes, sign and fill in forms in a PDF, and turn, move or delete its pages. Write in Word documents, with bold, italic, underline and headings. Change cells and formulas in Excel files, cells in CSV files, the words on PowerPoint slides, and text files.
- Changes only touch what you changed, and are saved as a copy unless you choose otherwise.
- Looks inside zip, tar and 7z archives and opens what's there.
- A file it doesn't know can still be read as text or bytes, or passed to another app.

[What opens, and how well](docs/formats.md) is an honest list with the gaps in it.

## Safety

Files are treated as hostile. Macros and scripts in documents never run. Office files, web pages, books and email are drawn in a locked web view that can't reach the network. Archives can't write outside their folder or unpack without limit.

## What the Android app does online

Once a day, when its home page is showing, Octavo reads [one small file](https://github.com/kreatzzz/octavo/blob/updates/android.json) at GitHub that names the newest version. If you tap Update, it downloads that version from this repository's releases. It sends no identifiers, no phone model and nothing about your files. As with any download, GitHub can see the address your request comes from. The switch is in Settings, under Check for updates automatically.

An update is installed only if its size and checksum are right, it is newer, and it is signed with the same key as the app you have. Android asks you before it installs.

Documents get no network at all. A web page or email that asks for a picture from the internet gets nothing, and a test on every change listens for exactly that. The code that goes online is one file: [Updater.kt](android/app/src/main/kotlin/io/github/kreatzzz/octavo/Updater.kt).

The iPhone app never goes online. Apple lets apps update themselves only through the App Store or TestFlight, so there a new version has to be installed the way the first one was.

## Build it

You need [Bun](https://bun.sh) for the shared viewers, then Android Studio or Xcode 26.

```sh
cd renderers && bun install && bun run build     # first, for both apps
cd ../android && ./gradlew assembleGithubDebug         # Android, needs Java 21
open ../ios/Octavo.xcodeproj                     # iPhone and iPad, on a Mac
```

| Folder | What is in it |
|---|---|
| `android` | Kotlin and Compose |
| `ios` | SwiftUI |
| `renderers` | TypeScript viewers for the formats neither system can draw, shared by both apps |
| `fixtures` | A script that makes every test file |
| `docs` | Formats, privacy, iPhone installation, [what is left before launch](docs/launch.md) |
| `fastlane` | Texts and pictures for app stores |

[PLAN.md](PLAN.md) holds the state of the work and the decisions behind it, [DESIGN.md](DESIGN.md) how it should look.

## Licence

[AGPL-3.0-or-later](LICENSE). The code of others that Octavo includes is listed in the app under Settings, Open source licences, and in [`licences`](licences).
