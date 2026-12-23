# Octavo plan

One app that opens almost any file on a phone or tablet. Android in Material 3 Expressive, iPhone and iPad in Liquid Glass. Offline, no accounts, no ads, no telemetry, no AI.

This file is the working state. Read it first when picking the work up again.

## Milestones

- [ ] 1. Plan, design, repo, CI building two empty apps
- [ ] 2. Shell on both: home, recents, open, viewer frame, files from other apps
- [ ] 3. PDF, images, text on both
- [ ] 4. Office through the shared renderers
- [ ] 5. Archives, e-books, media
- [ ] 6. Search, contents, sharing, printing, polish from screenshots
- [ ] 7. Light editing
- [ ] 8. README, formats list, pre-release with APK

## Now

Milestone 1.

## Decisions

- **Name.** Octavo stays as the working name. There is an "Octavo Reader" plugin for Obsidian (a book reader), but no store app found with the name. The display name lives in one place per platform: `android/app/src/main/res/values/strings.xml` and `ios/Config/Info.plist`.
- **Two apps.** Native UI on each side, no cross-platform UI layer.
- **Android PDF engine: MuPDF** (AGPL). It does rendering, search, outlines, annotations, forms, page changes and incremental saving, which `androidx.pdf` can't yet. So the repo is AGPL-3.0-or-later, like Quire.
- **iOS PDF engine: PDFKit.** Native and good. The iOS app therefore has no AGPL third-party code in it, which matters because the App Store's terms conflict with other people's (A)GPL code.
- **Shared renderers in a web view** for Office, text, code, Markdown, e-books, email and the rest. One implementation that can be tested on a Linux server. Text and code are viewed there (virtualised) and edited in a native text field.
- **No internet permission on Android.** The system itself guarantees Octavo stays offline. On iOS the web view blocks every load that isn't the app's own scheme.
- **Files are copied before opening** (except audio and video), so a provider going away can't break a document in use and the original is never touched by accident. Edits save a copy by default.

## Building here

This server is Arm64 Linux without root. `java` comes from mise. The Android SDK is in `~/.local/share/android-sdk`; Google's x86-64 `aapt2` runs through a user-mode QEMU in `~/.local/opt/x64`, wired up in `~/.gradle/gradle.properties` (`android.aapt2FromMavenOverride`). Gradle is in `~/.local/opt/gradle`. The emulator and everything iOS run only in GitHub Actions.
