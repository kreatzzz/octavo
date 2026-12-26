---
version: alpha
name: Octavo
description: One quiet app that opens any file. The document fills the screen; the home screen reads like a book's contents page. Material 3 Expressive on Android, Liquid Glass on iPhone and iPad.
colors:
  primary: "#007AFF"
  light:
    canvas: "#E8E8ED"
    home: "#FFFFFF"
    ink: "#1D1D1F"
    ink-2: "#6E6E73"
    ink-3: "#A1A1A6"
    accent: "#007AFF"
    warn-text: "#B45309"
    bad: "#D70015"
  dark:
    canvas: "#161618"
    home: "#000000"
    ink: "#F5F5F7"
    ink-2: "#A1A1A6"
    ink-3: "#6E6E73"
    accent: "#0A84FF"
    warn-text: "#FFB340"
    bad: "#FF453A"
typography:
  android:
    display:
      fontFamily: Google Sans Flex
      fontSize: 45px
      fontWeight: 400
      lineHeight: 1.1
      letterSpacing: -0.02em
    title:
      fontFamily: Google Sans Flex
      fontSize: 22px
      fontWeight: 400
      lineHeight: 1.25
    entry:
      fontFamily: Google Sans Flex
      fontSize: 18px
      fontWeight: 400
      lineHeight: 1.35
    secondary:
      fontFamily: Google Sans Flex
      fontSize: 14px
      fontWeight: 400
      lineHeight: 1.4
  ios:
    display:
      fontFamily: SF Pro
      fontSize: 34px
      fontWeight: 600
      lineHeight: 1.15
      letterSpacing: -0.02em
    entry:
      fontFamily: SF Pro
      fontSize: 17px
      fontWeight: 400
      lineHeight: 1.3
    secondary:
      fontFamily: SF Pro
      fontSize: 13px
      fontWeight: 400
      lineHeight: 1.35
rounded:
  control: 12px
  sheet: 28px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 40px
motion:
  # The apps use the platforms' own springs. These are for the shared renderers.
  enter:
    duration: 220ms
    timingFunction: cubic-bezier(0.32, 0.72, 0, 1)
  exit:
    duration: 150ms
    timingFunction: cubic-bezier(0.32, 0.72, 0, 1)
components:
  open-button:
    backgroundColor: "{colors.primary}"
    textColor: "#FFFFFF"
    rounded: "{rounded.full}"
    height: 56px
  dock:
    rounded: "{rounded.full}"
    height: 56px
  sheet:
    rounded: "{rounded.sheet}"
    padding: "{spacing.lg}"
---

## Overview

Octavo is the pocket relative of Quire. Quire is a PDF viewer; Octavo opens whatever you hand it. Both hold to the same idea: the document is the interface, and the app's own parts are few, floating and in plain words.

There are two versions, and neither is a skin of the other. They share features, structure, words and the reading surface. They differ in everything a platform has an opinion about: material, motion, shape, type, menus and sheets.

- **Android** is Material 3 Expressive: tonal colour from the wallpaper, springy shape changes, one large floating toolbar, generous type.
- **iPhone and iPad** are Liquid Glass: clear controls that float over the document and merge when they meet, system type, system menus.

## Colors

- **Canvas** is the grey behind pages, so white paper reads clearly. Documents with no pages of their own (text, e-books, tables) fill the screen and use `home` instead.
- **Ink** has three steps: content, secondary, tertiary. Hierarchy comes from these and from size, not from weight.
- **Accent** is system blue. On Android 12 and later the wallpaper's colours replace it unless that is turned off.
- **Warn** and **bad** colour only words that report a problem. There are no status dots.
- Documents keep their own colours. Dark mode darkens text, code, e-books and the canvas; PDF, Word, slides and images stay as their author made them unless the reader turns on dark pages.

## Typography

Android uses Google Sans Flex and iOS uses SF Pro, both at regular weight for nearly everything. Medium is for the entry being read and for button labels. Nothing is heavier than semibold, and nothing is set in capitals. Page numbers, sizes and counts use tabular figures. All text follows the system's text size; layouts wrap instead of truncating where they can.

## Layout

**Home is a contents page with a bookmark in it.** From the top:

1. **The name**, large, with find and settings beside it.
2. **Kinds.** One row of words, such as All, PDF, Sheets, Books. Only kinds that are there are offered, and the row is left out when there is just one.
3. **The file read last**, large: its first page, name, place, and how far along it is. One tap goes on reading. Two of them on wide screens.
4. **Everything else**, set like the contents of a book: a small first page, the name, a row of leader dots, and the place you stopped. Under the name, one quiet line says what it is. Pinned files come first, the rest is grouped by when it was last open: Today, Yesterday, This week, This month, Earlier.

On Android, a new version of Octavo gets one quiet line under the name, with its button at the end. The same line then carries the progress, the next step or what went wrong. It never covers a document and never opens a dialog of its own.

The covers are the document's own first page, made on the device the first time it is read. A locked file never gets one. Files without a picture get a plain sheet with their ending on it, not an icon.

**The reader is only the document.** Three things float over it:

1. **Back and name**, top left. The name opens the file's details.
2. **The dock**, bottom centre: contents, search, edit, share, more. It shows only what this file can do.
3. **The place**, beside the dock: "12 of 40", "Sheet 2", "38%". Tapping it opens a way to jump.

One tap on the document hides all three; another brings them back. They come back by themselves when you reach the end.

On screens 840 wide or more, contents open as a side panel beside the document instead of a sheet over it, and home sets its entries in two columns, no wider than 1080 together.

## Elevation & Depth

Android separates layers with tone: the toolbar uses the vibrant container colour, sheets the low surface container. Shadows are only under the floating toolbar. iOS uses real glass from the system (`glassEffect`, `GlassEffectContainer`, glass button styles) and never glass on glass. Pages carry one quiet shadow on both.

## Shapes

Floating controls are capsules. Pages have square corners because they are paper. On Android, pressed buttons tighten from a circle towards a rounded square, the Expressive way, and connected lists have large outer corners and small inner ones. On iOS shapes stay concentric with the screen.

## Motion & Micro-interaction

Motion explains where something came from, or answers a finger. Nothing moves to decorate, and nothing keeps moving on a page that is being read. Each platform moves in its own way; none of it is shared.

**The one large movement** is between home and a document. A cover and its document are the same thing in two sizes, so the cover grows into the page and goes back to where it was. The back gesture pulls the document along with the finger and can be let go at any point. Home doesn't change its order until it is out of sight. A file without a cover on screen, such as one from another app, simply appears.

**Android**, Material 3 Expressive:

- Springs come from the theme's motion scheme: spatial for position, size and shape, effects for colour and opacity. No durations of our own. The way between two screens is laid out evenly from 0 to 1, and the default spatial spring, or the finger, runs along it.
- The bar at the bottom is one bar that changes what it holds (dock, search, editing tools, selected text). It settles to its new size while the contents cross-fade.
- Buttons, toggles and icon buttons tighten when pressed or chosen. Kinds and appearance are toggle buttons that change shape.
- Lists, pages, photos and sheets stretch at their ends. Zooming and scrolling inside a document has no bounce of its own.
- Haptics: touch and hold, a switch turned on or off, a file saved.

**iPhone and iPad**, Liquid Glass:

- The system's zoom transition, pushes, sheets, menus and scroll edges, untouched.
- Glass changes shape instead of being replaced: the arrows bud off from the search field, tool options morph from one to the next, and glass that is new materialises.
- `.smooth` for everything the app animates itself. No durations of our own, and no bounce that a finger didn't cause.
- Feedback: choosing a kind, a file saved.

**Waiting**, on both:

1. Nothing for 300 ms, so quick files open without a flash.
2. Then one sign, in the middle, that stays there and never changes into another. Android shows how much has arrived as a wavy circle when that is known, and the loading indicator otherwise. iPhone shows the system's spinner.
3. After five seconds, one line below it says that this is a big file. It moves nothing.

A document with pages shows its first page from last time where the real one will be, and the two cross-fade. What lies behind has the document's own colour from the first frame, so nothing flashes white in the dark. Progress that isn't moving, such as how far a book has been read, is a plain still line, never a wave.

**Less motion.** With animations removed on Android everything is simply there. With Reduce Motion on iPhone the zoom becomes the system's cross-fade and lists change in place. Reduce Transparency is the system's to handle, because all glass is the system's.

In the shared renderers one curve, `cubic-bezier(0.32, 0.72, 0, 1)`, covers the few transitions there are.

## Voice & Content Strategy

Plain verbs, short sentences, sentence case. Say what happened and what can be done about it: "This file is damaged. You can still look at its contents as text." Never "Error", never a code on its own. When a format opens imperfectly, say so once, quietly, in the details. Say "Save a copy", not "Export". Someone who opens Octavo for the first time has to understand every word at once: use the words phones already use (Dark pages, Select, Rotate, Pin to top, Discard changes), and never a clever one.

## Components

- **Contents entry (home).** Name, leader dots, place. The dots are drawn, light, and hidden from screen readers, which hear "Lease agreement, page 12 of 40, PDF". Touch and hold gives Pin to top, Share, Remove from list.
- **Open button.** The one filled button on home: "Open a file". On Android it is an extended floating button; on iOS a prominent glass button.
- **Dock.** `HorizontalFloatingToolbar` on Android, a glass capsule on iOS. Icons only here, each with a spoken label, because there is no room for words.
- **Search.** Replaces the dock while it is open: a field, "3 of 18", previous, next, close.
- **Contents sheet.** Headings, bookmarks, sheets, slides, chapters or files inside an archive, all in the same indented text list. The entry being read is in accent.
- **Details.** Label and value rows, then what Octavo can and can't show for this format, then actions in accent text.
- **Can't open.** Never a dead end: what the file seems to be, its size, then "View as text", "View raw data", "Share".
- **Waiting.** One sign after 300 ms, described under Motion. No words unless it takes over five seconds. After 30 seconds without a page the words say what to try, and opening goes on behind them.

## Do's and Don'ts

- Do let the document reach every edge of the screen.
- Do hide what a file can't do instead of greying it out.
- Do use the platform's own sheet, menu, share and print screens.
- Don't add badges, avatars, status dots, hero circles, file-type icons, or icons beside text that already says it. A document's own first page is the only picture on home.
- Don't make text bold to make it important. Make it larger, or make the rest quieter.
- Don't put a banner, tip or question between someone and their file.
- Don't change the original file. Edits save a copy unless the person chooses to replace it.
