"""Makes Octavo open files by default, the way a person would: through its own list and Android's question.

    python3 android/ci/defaults.py OCTAVO.apk OTHER.apk       the other one opens the same files under the name "Other Reader"
"""
import json, re, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from phone import APP, DATA, SHOTS, adb, expect, file_link, find, picture, see, shell, start, tap, view

# What file managers, mail and chat apps call files when they hand them over.
SENT = """application/pdf application/msword application/vnd.openxmlformats-officedocument.wordprocessingml.document application/vnd.ms-excel
application/vnd.openxmlformats-officedocument.spreadsheetml.sheet application/vnd.ms-powerpoint application/vnd.openxmlformats-officedocument.presentationml.presentation
application/vnd.openxmlformats-officedocument.presentationml.slideshow application/vnd.oasis.opendocument.text application/vnd.oasis.opendocument.spreadsheet
application/vnd.oasis.opendocument.presentation application/rtf text/rtf text/csv text/comma-separated-values text/plain text/markdown text/html text/xml application/json
image/jpeg image/png image/gif image/webp image/heic image/heif image/* image/svg+xml image/tiff application/epub+zip application/x-mobipocket-ebook
application/zip application/x-zip-compressed application/x-zip application/x-7z-compressed application/gzip application/x-tar application/vnd.rar
audio/mpeg audio/mp4 audio/aac audio/ogg audio/x-wav audio/wav audio/flac audio/* video/mp4 video/3gpp video/quicktime video/x-matroska video/webm video/*
message/rfc822 text/calendar text/x-vcard text/vcard application/octet-stream""".split()


def answer(app, how):
    """In Android's own question: this app, once or always."""
    see("(?i)^(just once|always)$", wait=20)
    # The app used last is on top and already picked.
    if find(f"(?i)open with {app}$", wait=1) is None:
        tap(f"^{app}$")
        time.sleep(1)
    picture(f"defaults-android-asks-{app.split()[0].lower()}-{how.split()[-1]}")
    tap(f"(?i)^{how}$")
    time.sleep(3)


def on_top():
    return re.search(r"ResumedActivity.*? (\S+)/", shell("dumpsys activity activities"))[1]


def clear():
    tap("^Open the page$", inside=APP)
    time.sleep(2)
    picture("defaults-app-page")
    if find("(?i)clear default", wait=4) is None:
        shell("input swipe 500 1800 500 500 300")
    tap("(?i)clear default")
    time.sleep(1)
    picture("defaults-cleared")
    # Back to Octavo, however many pages the settings opened.
    for _ in range(4):
        shell("input keyevent BACK")
        time.sleep(1.5)
        if on_top() == APP:
            return


adb("root")
time.sleep(3)
adb("wait-for-device")
for app, apk in zip([APP, "io.github.kreatzzz.other"], sys.argv[1:]):
    adb("uninstall", app)
    adb("install", apk, check=True)
shell("settings put secure immersive_mode_confirmations confirmed")
try:
    for mime in SENT:
        # The command line can't ask about a wildcard type the way apps can, so a made-up subtype stands in.
        said = shell(f"cmd package query-activities --brief -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d content://some.app/1 -t '{mime.replace('*', 'unheard-of')}'")
        expect(f"{APP}/.MainActivity" in said, f"Octavo is offered for {mime}")

    view(file_link("notes.txt"))
    shell("input keyevent BACK")
    start()
    see("open with Octavo straight away", inside=APP)
    picture("defaults-home")
    tap("^Choose$", inside=APP)
    see("^Open files with Octavo$", inside=APP)
    see("^Not chosen: pdf$", inside=APP)
    picture("defaults-list")

    tap("^PDF$", inside=APP)
    see("Pick Octavo, then", inside=APP)
    picture("defaults-before")
    tap("^Go on$", inside=APP)
    answer("Octavo", "just once")
    see("That was for once", inside=APP)
    print("ok   once isn't taken for always", flush=True)
    tap("^Ask again$", inside=APP)
    answer("Octavo", "always")
    see("^Octavo opens pdf files now$", inside=APP)
    picture("defaults-done")
    tap("^Done$", inside=APP)
    see("^Octavo: pdf$", inside=APP)
    names = [entry["name"] for entry in json.loads(shell(f"cat {DATA}/files/library.json"))]
    expect(names == ["notes.txt"], f"the sample isn't in the list: {names}")

    tap("^Word$", inside=APP)
    tap("^Go on$", inside=APP)
    answer("Octavo", "always")
    see("Word files also come as doc", inside=APP)
    picture("defaults-half")
    tap("^Not now$", inside=APP)
    see(r"^Octavo: docx\. Not chosen: doc$", inside=APP)
    print("ok   Word isn't done while doc is still open", flush=True)

    # Someone picks the other app instead.
    tap("^Text$", inside=APP)
    tap("^Go on$", inside=APP)
    answer("Other Reader", "always")
    expect(on_top() == "io.github.kreatzzz.other", "the other app got the file")
    shell("input keyevent BACK")
    time.sleep(2)
    if on_top() != APP:
        shell(f"am start -n {APP}/.MainActivity")
    see("^Other Reader: txt$", inside=APP)
    picture("defaults-taken")
    tap("^Text$", inside=APP)
    see("^Other Reader opens txt files$", inside=APP)
    picture("defaults-taken-how")
    clear()
    see("^Not chosen: txt$", inside=APP)
    print("ok   the other app's choice can be cleared from here", flush=True)

    # A real file, tapped in Android's own Files app.
    link = file_link("octavo.pdf")
    shell("am start -a android.intent.action.VIEW -t vnd.android.document/directory -d content://com.android.externalstorage.documents/document/primary%3ADownload")
    time.sleep(4)
    picture("defaults-files-app")
    tap("^octavo.pdf$", inside="documentsui")
    time.sleep(4)
    picture("defaults-straight-in")
    expect(on_top() == APP and find("^Share$", inside=APP, wait=10) is not None, "a PDF tapped in Files goes straight to Octavo")
    shell("input keyevent BACK")
    time.sleep(1.5)
    expect("documentsui" in on_top(), "Back returns to Files")

    # And the way back.
    start()
    tap("^Settings$", inside=APP)
    tap("^Open files with Octavo$", inside=APP)
    tap("^PDF$", inside=APP)
    see("^Octavo opens pdf files$", inside=APP)
    clear()
    see("^Not chosen: pdf$", inside=APP)
    print("ok   Octavo can be let go of again", flush=True)
    print("All good")
finally:
    picture("defaults-last")
    (SHOTS / "defaults-logcat.txt").write_text(adb("logcat", "-d"))
