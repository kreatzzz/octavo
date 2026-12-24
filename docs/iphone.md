# Putting Octavo on an iPhone or iPad

Apple only lets an app run on a real device when it is signed by an Apple account. Octavo's builds are not signed, so this step needs you. You need iOS or iPadOS 26 or later.

New versions have to be installed the same way. Apple lets an app update itself only through the App Store or TestFlight, so Octavo can't do on an iPhone what it does on Android.

## With a Mac (free Apple account)

1. Install Xcode 26 or later from the App Store, and [Bun](https://bun.sh).
2. Get the code and build the shared viewers:
   ```sh
   git clone https://github.com/kreatzzz/octavo && cd octavo/renderers
   bun install && bun run build
   ```
3. Open `ios/Octavo.xcodeproj` in Xcode.
4. In Xcode's settings, under Accounts, sign in with your Apple account.
5. Select the Octavo project, then the Octavo target, then Signing & Capabilities. Choose your team. If Xcode says the bundle identifier is taken, change it to something of your own.
6. Connect the iPhone, choose it at the top of the window and press Run.
7. The first time, the iPhone asks you to turn on Developer Mode (Settings, Privacy & Security) and to trust your account (Settings, General, VPN & Device Management).

With a free account the app stops opening after 7 days, until you press Run again. A paid Apple Developer account (99 US dollars a year) makes that a year, and is also what TestFlight and the App Store need.

## Without a Mac

Each release has `octavo-unsigned.ipa`. Tools such as AltStore, SideStore or Sideloadly can sign it with your own Apple account and install it from Windows or Linux. They come from other people, and the same 7 days apply. Octavo has not been tested with them.
