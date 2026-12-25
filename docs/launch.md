# Before launch

What is done, what is left, and what only Krish can do. Rules were read in December 2026; look again before submitting.

## Done

| | Where |
|---|---|
| A build for app stores: no updater, no internet, no permission to install apps. Checked on every change | `store` flavour, `android/ci/store.py` |
| The signed bundle Google Play takes, made with each release | Actions, Release run, artifact `store`, kept for 90 days |
| Android 17 (API 37) as target. Play asks for 36 or later | `android/app/build.gradle.kts` |
| 64-bit libraries fit 16 KB memory pages, which Play asks for | MuPDF 1.28.5 |
| Privacy policy, linked in both apps' settings | [privacy.md](privacy.md) |
| Listing texts, icon, feature graphic, screenshots for both stores in the sizes asked for | `fastlane`, made by `renderers/scripts/store.ts` |
| Apple's privacy manifest and the export question (no encryption of its own) | `ios/Octavo/PrivacyInfo.xcprivacy`, `Info.plist` |
| Licences of all code from others, and a link to the source, in both apps | Settings |
| Edits survive the app being closed by the system, and any order of saves | `PdfEditTest`, `store.py` |
| Broken, empty and 700 MB files, largest text, tablet, names for screen readers | `store.py` |

## Left, and doable without accounts

- Try 0.1.x on several real phones: a cheap one, a Samsung, a Xiaomi, an iPhone. Most faults that are left will show there.
- TalkBack and VoiceOver by hand, from first start to saving a file.
- Screenshots with real documents in them. The ones here show the test files.
- Pictures of a tablet for Google Play, if it should be shown to people with tablets.

## Only Krish

### Choices

1. **The name.** Octavo is free as far as a search shows, but nobody has checked trademarks. The listing says "Octavo: File Opener".
2. **The key on Google Play.** When creating the app, Play offers to make a new signing key. *Choose to upload the existing one instead* ("Provide a copy of your app signing key"). Then someone with the GitHub version can move to the Play version, and back, without losing their list. With a new key, they would have to uninstall first, which deletes the list. This can't be changed freely later. A copy of the key then also lies with Google.
3. **A contact address.** Play and Apple show one publicly. Use an address made for Octavo.
4. **AGPL on the App Store.** Apple's terms and the AGPL don't fit together for other people's code. The iPhone app contains none, and Krish may publish their own code there. Once others contribute, they have to agree to that too, so decide this before accepting code from anyone.
5. **When to drop "pre-release".**

### Android, outside Google Play

Since 30 September 2026, Android phones in Brazil, Indonesia, Singapore and Thailand install apps only from developers who proved who they are to Google. In 2027 this comes to every country. Without it, the GitHub version of Octavo can only be installed through a long route with warnings.

- Free account: up to 20 phones. Full account: 25 US dollars once, with an identity document.
- A Google Play developer account can register the GitHub version as well, so with Play this isn't a second step. Register `io.github.kreatzzz.octavo` with the existing key.
- [Google's page about it](https://developer.android.com/developer-verification/guides)

### Google Play

1. Create a developer account: 25 US dollars once, identity check, and a phone to confirm.
2. A new personal account has to run a **closed test with at least 12 people for 14 days without a break** before it may publish. An organisation's account doesn't. [The rule](https://support.google.com/googleplay/android-developer/answer/14151465)
3. Create the app, choose the signing key (above), upload `octavo-store.aab`, and copy the texts and pictures from `fastlane/metadata/android/en-US`.
4. Answer the forms:

| Question | Answer |
|---|---|
| App or game, category | App, Productivity (or Tools) |
| Free or paid, ads | Free, no ads |
| Privacy policy | https://github.com/kreatzzz/octavo/blob/main/docs/privacy.md |
| App access | All of it, without signing in |
| Data safety: does it collect or share user data? | No. (Opening links and sharing are the user's own action.) |
| Encrypted in transit, account deletion | Doesn't apply: nothing is sent, no accounts |
| Content rating (IARC) | Category "Utility, productivity, communication or other". Every question: No. No violence, sexual content, gambling, user-made content shared, location, purchases or web browser |
| Target age | 13 and over is simplest. Younger groups bring extra rules for families |
| News, health, finance, government, COVID | No |
| Advertising ID | Not used |
| Sensitive permissions | None |

### App Store and TestFlight

1. Join the Apple Developer Program: 99 US dollars a year, identity check.
2. On a Mac with Xcode 26 or later: open `ios/Octavo.xcodeproj`, choose the team, then Product, Archive, Distribute App. Without a Mac, Actions can do it once three secrets exist (an App Store Connect API key, its id, and the issuer id).
3. TestFlight with up to 100 people of your own team needs no review. Up to 10,000 others need a short one.
4. Answer the forms:

| Question | Answer |
|---|---|
| Category | Productivity, then Utilities |
| Texts | `fastlane/metadata/ios/en-US` |
| App privacy | Data not collected |
| Encryption | Only what iOS has, and opening files that already have a password. `Info.plist` says no exempt documents are needed; confirm it |
| Age rating | No to everything |
| Sign-in for review | Not needed |
| EU trader status | For Krish to answer: not a trader, if this earns no money |

### Safety

- Back up `/home/dev/.android-keys` somewhere else. If that key is lost, nobody can ever update.
