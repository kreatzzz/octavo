A first test version. It opens most everyday files, but it is young: keep your originals.

It has been tested on an Android emulator and iPhone and iPad simulators, not on real phones yet.

**New in 0.1.4**

- **Saving a PDF twice no longer loses changes.** After sharing, printing or saving a changed PDF, the next save could write a damaged file without the earlier changes. That is fixed, and tested with changes, undo and saves in any order.
- **Unsaved changes survive.** If your phone closes Octavo in the background, your changes come back as a file of their own in the list. On Android and iPhone.
- **Opening files with Octavo by default now works when "Always" is missing.** Once another app, such as Drive, has opened a kind of file, Android offers "Always" only for that app. Octavo now notices, and takes you through the three steps that change it.
- **Clearer words.** "Dark pages in the dark" is now "Dark pages", and every other option and message was read again and rewritten where it wasn't clear.
- **Long Word documents** open faster and are split into pages to the end.

**Android 9 or later**

- `octavo.apk` is the one for almost every phone and tablet.
- `octavo-universal.apk` runs on everything else: older 32-bit phones, and Chromebooks and emulators with Intel or AMD chips. It is larger. If Android says `octavo.apk` isn't compatible with your phone, take this one.

Open the file on your phone and allow the install. Android will say the app comes from an unknown source, because it isn't from a store.

**iPhone and iPad, iOS 26 or later**

`octavo-unsigned.ipa` can't be installed as it is. Apple requires it to be signed with your own account first. An iPhone app can't update itself this way, so new versions are installed like the first. [How to do that](https://github.com/kreatzzz/octavo/blob/main/docs/iphone.md).

What opens, and how well: [the list of formats](https://github.com/kreatzzz/octavo/blob/main/docs/formats.md).
