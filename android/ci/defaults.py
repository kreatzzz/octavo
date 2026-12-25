"""Makes Octavo open files by default, the way a person would: through its own list and Android's question.

    python3 android/ci/defaults.py OCTAVO.apk OTHER.apk       the other one opens the same files under the name "Other Reader"
"""
import json, re, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from phone import APP, DATA, SHOTS, adb, expect, file_link, find, nodes, picture, see, shell, start, tap, view

OTHER = "io.github.kreatzzz.other"

# What file managers, mail and chat apps call files when they hand them over.
SENT = """application/pdf application/msword application/vnd.openxmlformats-officedocument.wordprocessingml.document application/vnd.ms-excel
application/vnd.openxmlformats-officedocument.spreadsheetml.sheet application/vnd.ms-powerpoint application/vnd.openxmlformats-officedocument.presentationml.presentation
application/vnd.openxmlformats-officedocument.presentationml.slideshow application/vnd.oasis.opendocument.text application/vnd.oasis.opendocument.spreadsheet
application/vnd.oasis.opendocument.presentation application/rtf text/rtf text/csv text/comma-separated-values text/plain text/markdown text/html text/xml application/json
image/jpeg image/png image/gif image/webp image/heic image/heif image/* image/svg+xml image/tiff application/epub+zip application/x-mobipocket-ebook
application/zip application/x-zip-compressed application/x-zip application/x-7z-compressed application/gzip application/x-tar application/vnd.rar
audio/mpeg audio/mp4 audio/aac audio/ogg audio/x-wav audio/wav audio/flac audio/* video/mp4 video/3gpp video/quicktime video/x-matroska video/webm video/*
message/rfc822 text/calendar text/x-vcard text/vcard application/octet-stream""".split()


def answer(app, how, name):
    """In Android's own question: this app, once or always."""
    see("(?i)^(just once|always)$", wait=20)
    # The app used last is on top and already picked.
    if find(f"(?i)open with {app}$", wait=1) is None:
        tap(f"^{app}$", inside="android")
        time.sleep(1)
    picture(f"defaults-{name}")
    tap(f"(?i)^{how}$")
    time.sleep(3)


def state(kind, says):
    """What Octavo's list says under a kind of file."""
    for _ in range(10):
        texts = [node.get("text") for node in nodes() if node.get("text") and APP in node.get("package", "")]
        now = texts[texts.index(kind) + 1] if kind in texts[:-1] else None
        if now == says:
            return
        time.sleep(1)
    expect(False, f"{kind} should say {says!r}, not {now!r}")


def on_top():
    return re.search(r"ResumedActivity.*? (\S+)/", shell("dumpsys activity activities"))[1]


def clear():
    tap("^Open settings$", inside=APP)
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
for app, apk in zip([APP, OTHER], sys.argv[1:]):
    adb("uninstall", app)
    adb("install", apk, check=True)
shell("settings put secure immersive_mode_confirmations confirmed")
try:
    for mime in SENT:
        # The command line can't ask about a wildcard type the way apps can, so a made-up subtype stands in.
        said = shell(f"cmd package query-activities --brief -a android.intent.action.VIEW -c android.intent.category.DEFAULT -d content://some.app/1 -t '{mime.replace('*', 'unheard-of')}'")
        expect(f"{APP}/.MainActivity" in said, f"Octavo is offered for {mime}")

    # Another app opened a PDF before, as Drive has on most phones. Android then keeps "Always" to that app.
    link = file_link("octavo.pdf")
    shell(f"su 2000 am start -a android.intent.action.VIEW -t application/pdf -d {link} --grant-read-uri-permission")
    answer("Other Reader", "just once", "used-before")
    expect(on_top() == OTHER, "the other app opened a PDF once")
    shell(f"am force-stop {OTHER}")

    view(file_link("notes.txt"))
    shell("input keyevent BACK")
    start()
    see("open in Octavo by default", inside=APP)
    picture("defaults-home")
    tap("^Set up$", inside=APP)
    see("^Open files with Octavo$", inside=APP)
    state("PDF", "Android asks each time")
    picture("defaults-list")

    tap("^PDF$", inside=APP)
    see("^Open PDF files with Octavo$", inside=APP)
    see("only for Other Reader", inside=APP)
    picture("defaults-before")
    tap("^Continue$", inside=APP)
    see("^Open with Other Reader$", wait=20)
    see("(?i)^use a different app$")
    picture("defaults-first-question")
    # Tapping Octavo there opens it, and changes nothing for the next time.
    tap("^Octavo$", inside="android")
    see("only for Other Reader", inside=APP)
    tap("^Continue$", inside=APP)
    see("^Open with Other Reader$", wait=20)
    tap("(?i)^always$")
    time.sleep(3)
    expect(on_top() == OTHER, "the other app opened the sample")
    shell("input keyevent BACK")
    time.sleep(2)
    if on_top() != APP:
        shell(f"am start -n {APP}/.MainActivity")
    see("^Now clear that choice$", inside=APP)
    picture("defaults-now-clear")
    clear()
    see("^Open PDF files with Octavo$", inside=APP)
    expect(find("only for", inside=APP, wait=1) is None, "nothing is in the way any more")
    picture("defaults-last-step")
    tap("^Continue$", inside=APP)
    answer("Octavo", "always", "asked-afresh")
    print("ok   another app used before is moved out of the way, step by step", flush=True)
    see("^Octavo now opens PDF files$", inside=APP)
    picture("defaults-done")
    tap("^Done$", inside=APP)
    state("PDF", "Opens in Octavo")
    names = [entry["name"] for entry in json.loads(shell(f"cat {DATA}/files/library.json"))]
    expect(names == ["notes.txt"], f"the sample isn't in the list: {names}")

    # Nobody was used before, so "Always" is there at once.
    tap("^Word$", inside=APP)
    tap("^Continue$", inside=APP)
    answer("Octavo", "always", "never-used")
    see("Word files can also end in .doc", inside=APP)
    picture("defaults-half")
    tap("^Not now$", inside=APP)
    state("Word", "Opens in Octavo: docx. Android asks each time: doc")
    print("ok   Word isn't done while doc is still open", flush=True)

    # Once isn't always.
    tap("^Zip files$", inside=APP)
    tap("^Continue$", inside=APP)
    answer("Octavo", "just once", "once")
    answer("Octavo", "just once", "once-more")
    see("^Not set yet$", inside=APP)
    picture("defaults-not-yet")
    tap("^Try again$", inside=APP)
    answer("Octavo", "always", "tried-again")
    see("^Octavo now opens .zip files$", inside=APP)
    tap("^Done$", inside=APP)
    state("Zip files", "Opens in Octavo")

    # Closing the question changes nothing.
    tap("^E-books$", inside=APP)
    tap("^Continue$", inside=APP)
    see("(?i)^always$", wait=20)
    shell("input keyevent BACK")
    see("^Open files with Octavo$", inside=APP)
    state("E-books", "Android asks each time")

    # Someone picks the other app instead.
    tap("^Text$", inside=APP)
    tap("^Continue$", inside=APP)
    answer("Other Reader", "always", "other-app")
    expect(on_top() == OTHER, "the other app got the file")
    shell("input keyevent BACK")
    time.sleep(2)
    if on_top() != APP:
        shell(f"am start -n {APP}/.MainActivity")
    state("Text", "Opens in Other Reader")
    picture("defaults-taken")
    tap("^Text$", inside=APP)
    see("^.txt files open in Other Reader$", inside=APP)
    picture("defaults-taken-how")
    clear()
    see("^Open .txt files with Octavo$", inside=APP)
    print("ok   the other app's choice can be cleared from here, and Octavo goes on with the question", flush=True)
    tap("^Cancel$", inside=APP)
    state("Text", "Android asks each time")

    # A real file, tapped in Android's own Files app.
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
    see("^PDF files open in Octavo$", inside=APP)
    clear()
    state("PDF", "Android asks each time")
    print("ok   Octavo can be let go of again", flush=True)
    print("All good")
finally:
    picture("defaults-last")
    (SHOTS / "defaults-logcat.txt").write_text(adb("logcat", "-d"))
