# Octavo plan

One app that opens almost any file on a phone or tablet. Android in Material 3 Expressive, iPhone and iPad in Liquid Glass. Works offline, no accounts, no ads, no telemetry, no AI. The Android app goes online only for its own updates.

This file is the working state. Read it first when picking the work up again.

## Milestones

- [x] 1. Plan, design, repo, CI building both apps
- [x] 2. Shell on both: home, recents, open, viewer frame, files from other apps
- [x] 3. PDF, images, text
- [x] 4. Office through the shared renderers
- [x] 5. Archives, e-books, media
- [x] 6. Search, contents, sharing, printing, polish from screenshots
- [x] 7. Light editing, tested on both
- [x] 8. README, formats list, pre-release with APK

## Now

- Android: all 15 device tests pass. The published APK was checked: signature, permissions, opens ten kinds of file on an emulator.
- iPhone: all 8 UI tests pass, in the simulator. They open every file, and edit, search, share, save, print, unlock, and look at dark mode and large text. The unsigned app for real iPhones builds.
- iPad: home, search, sound, drawing and dark mode are checked. Opening every file and saving edits runs on the iPhone simulator only.
- 0.1.5 holds up when the system ends pages or the app, and when a save fails.
- 0.1.4 has clearer words, a way out when Android offers "Always" only for another app, safe repeated saving of PDFs, unsaved changes that survive the app being ended, fast long Word files, and a build for app stores. What is left before launch: [docs/launch.md](docs/launch.md).
- 0.1.3 has native motion on both platforms and "Open files with Octavo".
- 0.1.2 has the new home page, links that work in every format, and editing for Word, Excel, CSV and PowerPoint.
- About 1,500 real files from the test sets of Apache POI, python-docx and docx4j were opened. Most that don't open are broken on purpose or locked. About 500 of them were also edited by script and compared with openpyxl, python-docx and python-pptx: only the edited parts differed. The files are not in this repo.

## Motion and loading, for 0.1.3

Every wait, transition, gesture and touch response was compared with Material 3 Expressive (developer.android.com, material-components-android) and Apple's HIG and SwiftUI documentation. What was wrong, all fixed in 0.1.3 and checked frame by frame in recordings (`android/ci/motion.py`, `testMotion`):

Both
- [x] The web view is white until the page knows the theme, so Office files flash white in the dark.
- [x] Nothing shows while a file is being fetched after a tap at home, and a second tap opens a second file.
- [x] Opening a file reorders home while it is still on screen.
- [x] Covers are read from storage each time, so home flashes plain sheets on the way back.
- [x] A slow file is an empty screen with an indicator, although its first page is known from last time.

Android
- [x] Home and document only fade. The cover should grow into the document, and predictive back should draw it back, following the finger.
- [x] A document is closed the moment Back is pressed, so it leaves blank.
- [x] When another app sends a file, home shows for a moment before it.
- [x] A PDF counts as open before its first page is drawn: white boxes.
- [x] Dock, search, editing tools and selected text replace each other without a transition. The side panel comes and goes with the controls and moves the page.
- [x] Reading progress on home is a wave that never stops moving.
- [x] No stretch at the ends of PDFs, photos and web pages.
- [x] Buttons don't change shape when pressed, switches and saving give no haptic.
- [x] Coming back to home forgets the search and the scroll position.

iPhone and iPad
- [x] A plain push instead of the zoom from the cover.
- [x] Search, tools and options appear without the glass changing shape.
- [x] Hand-set durations instead of the system's springs. Movement in the list is not dropped with Reduce Motion.
- [x] No feedback for choosing a kind or for saving.
- [x] Sheets in the web view don't bounce at their ends.

## 0.1.5

- [x] A web page ended by the system comes back at the same place, with unsaved changes. Before, it said "too big for this phone's memory".
- [x] iPhone: "Replace the original" is offered only when Octavo has the original and not a copy that another app handed over.
- [x] Every save gets an answer within a minute, and a failed one says what became of the file.
- [x] If Android ends the app while the save screen is open, no empty file stays behind.
- [x] An edit in Word draws one paragraph again, not the whole document. The pages are laid out anew when editing ends.
- [x] A new file from another app closes the ones without changes, and Back leads out of Octavo.
- [x] Bold and italic for Hindi, Arabic and others in Word. Protection against changes is read from the settings part, and only counts when it is switched on.
- [x] "Clear list".

After launch: undo in Word, Excel and PowerPoint, showing long Word files sooner, right-to-left sheets, ZIPs with a password.

## Next, in rough order

1. Try it on real phones, with real documents. Everything so far is emulators and generated files.
2. TalkBack and VoiceOver by hand.
3. Passwords for older Office files (doc, xls, ppt) and OpenDocument.
4. Subtitles in files of their own, icon sets in Excel, comments in Word.
5. Some older Windows pictures (EMF) are drawn only in part. Shapes without words are missing in Word.

## How it is tested

- `renderers`: `bun test src` (formulas, Word and CSV edits, links), `bun scripts/check.ts` (every format in a phone-sized Chromium, with screenshots, prints and edits in `screens/renderers`), then `uv run scripts/check_edits.py` (opens the edited files with python-docx, openpyxl and python-pptx). `bun scripts/sweep.ts FOLDER OUT` opens a folder of real files and lists what fails.
- `android`: device tests on an API 36 emulator in GitHub Actions. They open every fixture, edit, save, share and print through the screen. Two emulators run side by side (files, changes), and a third (`android/ci/update.py`) installs a signed older app that has to find, download and install a newer one, and refuse a tampered, foreign or older one. Each has an `android-screens-…` artifact.
- `ios`: UI tests on iPhone 17 Pro and iPad Pro simulators with iOS 26.5. Four jobs run side by side (files, everyday, looks, iPad), each with an `ios-screens-…` artifact. When no Apple-silicon Mac is free, `gh workflow run ios.yml -f intel=true` uses Intel ones with iOS 26.2.
- Nothing has run on a real phone yet.

## Decisions

- **Name.** Octavo stays as the working name. There is an "Octavo Reader" plugin for Obsidian (a book reader), but no store app found with the name. The display name lives in one place per platform: `android/app/src/main/res/values/strings.xml` and `ios/Config/Info.plist`.
- **Two apps.** Native UI on each side, no cross-platform UI layer.
- **Android PDF engine: MuPDF** (AGPL). It does rendering, search, outlines, annotations, forms, page changes and incremental saving, which `androidx.pdf` can't yet. So the repo is AGPL-3.0-or-later, like Quire.
- **A PDF is never saved from the document on screen.** Once MuPDF has written an open document, its next incremental save can lose earlier edits. So changes go onto a fresh copy of the original, and only that copy is written (`reader/PdfCopy.kt`). `PdfEditTest` edits, undoes, saves and shares in random order and compares each file with its own list.
- **iOS PDF engine: PDFKit.** Native and good. The iOS app therefore has no AGPL third-party code in it, which matters because the App Store's terms conflict with other people's (A)GPL code.
- **Shared renderers in a web view** for Office, text, code, Markdown, e-books, email and the rest. One implementation that can be tested on a Linux server. Text and code are viewed there (virtualised) and edited in a native text field.
- **Internet on Android only for updates** (since 0.1.2, asked for by Krish). Until 0.1.1 the app had no internet permission, so the system itself kept it offline. Now three things do that for documents: the page's content policy, `blockNetworkLoads`, and request interception that answers only for the app's own files. The player gets a data source without a network, and MuPDF has no network code. `StaysOfflineTest` opens files that ask for remote things while listening for connections. On iOS the web view blocks every load that isn't the app's own scheme.
- **How updates are found.** `android.json` on the `updates` branch, read through raw.githubusercontent.com. GitHub's "latest release" address skips pre-releases, and its API allows 60 questions an hour per address, which phones on one mobile network share. The Release workflow writes the file last, after downloading the published APKs and comparing them.
- **Two Android builds.** `github` updates itself. `store` has no updater, no internet and no permission to install apps, since Google Play forbids apps that update themselves. Same id and key, so people can move between them if Play gets the same key.
- **Android asks before each update.** `UPDATE_PACKAGES_WITHOUT_USER_ACTION` would skip the question, but the app would then vanish without a word, so it isn't used. Installing starts only from the home page, where no document is open, so unsaved changes can't be lost.
- **No self-update on iPhone.** Apple allows it only through the App Store or TestFlight.
- **A document grows out of its cover as one layer** on Android (`ui/Screens.kt`), moved, scaled and clipped. Compose's shared bounds drew the clip one frame behind the content, which showed as a black flash and doubled text.
- **Default app.** Neither system lets an app make itself the default. On Android, Octavo opens a small sample file so Android asks its own question, and reads back what was chosen. Once an app was picked, Android offers "Always" only for that one. Up to Android 12 the app picked last takes its place, so Octavo asks a second time. Since Android 13 the first one stays (the system removes it from a copy of its list), so people choose "Always" for it, clear that, and are asked afresh. `getPreferredActivities` with no package tells which app is in the way. There is no settings page for this per type of file. Choices are kept per type, so Word is two questions. When another app is chosen, only its settings page can undo that. On iPhone the choice is made in the Files app and no app is told about it, so there are only instructions. Phone makers' own choosers may look different and haven't been tried.
- **Unsaved changes are put aside** as a private copy whenever the app leaves the screen, and come back as "name (unsaved changes)" if the system ended it.
- **Files are copied before opening** (except audio and video), so a provider going away can't break a document in use and the original is never touched by accident. Edits save a copy by default.

- **PDF saving differs.** Android adds changes after the original bytes (MuPDF). PDFKit rewrites the whole file, so on iPhone a changed PDF can only be saved as a copy, and signed or encrypted ones can't be changed.
- **No dark PDF pages on iPhone.** PDFKit has no supported way to recolour pages.
- **Formulas are worked out only when needed**: when a file has no saved result, or after an edit. Otherwise the saved result is shown, because Excel's own answer beats ours. An unknown function never counts as zero.
- **Conditional colours in Excel** are worked out only for cells on screen. A rule with a function Octavo doesn't know is left out, never guessed.
- **Older .doc and .ppt** show words only on Android. Doing better needs a layout engine the size of LibreOffice. iOS draws them itself.
- **RAR is left out.** The only decoders have a licence that doesn't fit, or need native code of doubtful safety.
- **Printing** goes through the page: it lays out the whole sheet or every slide first, since the screen only holds what is visible.
- **Office files with a password** open for reading only. Saving would write them without their password. MuPDF's `needsPassword` must be called once only: it tries an empty password and so forgets the right key.
- **Macs are scarce** on GitHub at times. The release therefore publishes the APK first and adds the iPhone file when it is ready.
- **Icon buttons on iPhone** use `IconArea`. A plain button only reacts on the lines of its icon, so a tap in the middle of an arrow did nothing.
- **Signing key** for Android is kept outside the repo and reaches the release workflow as two secrets, `OCTAVO_KEYSTORE_BASE64` and `OCTAVO_KEYSTORE_PASSWORD`.

## Releasing

Raise `versionCode` and `versionName` in `android/app/build.gradle.kts` and the version in the Xcode project, update `docs/release.md` and the one line in `docs/whats-new.txt` that installed apps show, then push a tag such as `v0.1.0`. The Release workflow signs the APK, tries it on an emulator, publishes a pre-release, tells installed apps about it, and lets an older app update itself to it. Losing the signing key would end updates for everyone: Android accepts them only with the same key.

## Building here

This server is Arm64 Linux without root. `java` comes from mise. The Android SDK is in `~/.local/share/android-sdk`; Google's x86-64 `aapt2` runs through a user-mode QEMU in `~/.local/opt/x64`, wired up in `~/.gradle/gradle.properties` (`android.aapt2FromMavenOverride`). Gradle is in `~/.local/opt/gradle`. The emulator and everything iOS run only in GitHub Actions.
