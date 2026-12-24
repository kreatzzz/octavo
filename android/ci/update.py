"""Updates a real, signed Octavo from inside the app, by reading and tapping the screen of an emulator.

    python3 android/ci/update.py FOLDER       old.apk, new.apk, foreign.apk (another key), all built to look for updates at 127.0.0.1:8000
    python3 android/ci/update.py --live OLD.apk VERSION CODE       from an older build to the release that is online now
"""
import json, re, shutil, subprocess, sys, threading, time
import xml.etree.ElementTree as xml
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from manifest import manifest

APP = "io.github.kreatzzz.octavo"
DATA = f"/data/data/{APP}"
SHOTS = Path("screens")
SHOTS.mkdir(exist_ok=True)


def adb(*words, check=False):
    return subprocess.run(["adb", *words], capture_output=True, text=True, check=check, timeout=300).stdout


def shell(command):
    return adb("shell", command)


def nodes():
    shell("uiautomator dump /sdcard/screen.xml")
    text = shell("cat /sdcard/screen.xml; rm -f /sdcard/screen.xml")
    try:
        return list(xml.fromstring(text[text.index("<?xml"):]).iter("node"))
    except (ValueError, xml.ParseError):
        # Nothing is written while something on the screen is moving.
        return []


def find(words, inside=None, wait=30.0):
    """The first thing on screen that says or is called this, in our app or in the one named."""
    end = time.time() + wait
    while True:
        for node in nodes():
            if (inside is None or inside in node.get("package", "")) and any(re.search(words, node.get(key) or "") for key in ("text", "content-desc")):
                return node
        if time.time() > end:
            return None


def picture(name):
    with open(SHOTS / f"update-{name}.png", "wb") as file:
        subprocess.run(["adb", "exec-out", "screencap", "-p"], stdout=file, timeout=60)


def see(words, **how):
    node = find(words, **how)
    if node is None:
        picture("failed")
        raise SystemExit(f'FAIL "{words}" is not on screen: {[n.get("text") for n in nodes() if n.get("text")]}')
    return node


def middle(node):
    left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    return (left + right) // 2, (top + bottom) // 2


def tap(words, **how):
    x, y = middle(see(words, **how))
    shell(f"input tap {x} {y}")
    time.sleep(1)


def expect(true, what):
    if not true:
        picture("failed")
        raise SystemExit(f"FAIL {what}")
    print(f"ok   {what}", flush=True)


def start(fresh=False):
    """Opens the home page. Fresh forgets the last look for updates, as if a day had gone by."""
    shell(f"am force-stop {APP}")
    if fresh:
        shell(f"rm -f {DATA}/shared_prefs/update.xml")
    shell(f"am start -W -n {APP}/.MainActivity")
    time.sleep(2)


def version():
    return int(re.search(r"versionCode=(\d+)", shell(f"dumpsys package {APP}")).group(1))


def library():
    return json.loads(shell(f"cat {DATA}/files/library.json"))


def file_link(name):
    adb("push", f"fixtures/out/{name}", "/sdcard/Download/", check=True)
    shell(f"am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/{name}")
    for _ in range(20):
        time.sleep(1)
        found = re.search(r"_id=(\d+)", shell(f"content query --uri content://media/external/file --projection _id --where \"_display_name='{name}'\""))
        if found:
            return f"content://media/external/file/{found.group(1)}"
    raise SystemExit(f"FAIL {name} never arrived")


def view(link):
    # Not as root, which Android doesn't let hand over files.
    said = shell(f"su 2000 am start -W -a android.intent.action.VIEW -d {link} --grant-read-uri-permission -n {APP}/.MainActivity 2>&1")
    if "Error" in said or "Exception" in said:
        raise SystemExit(f"FAIL a file can't be opened: {said}")
    time.sleep(4)


def fill_library():
    """Two files read, one of them kept."""
    for name in ["octavo.pdf", "notes.txt"]:
        view(file_link(name))
        shell("input swipe 500 1500 500 500 200")
        time.sleep(2)
        shell("input keyevent BACK")
        time.sleep(1)
    start()
    x, y = middle(see("^octavo.pdf$", inside=APP))
    shell(f"input swipe {x} {y} {x} {y} 1200")
    tap("^Keep$", inside=APP)
    before = library()
    picture("library")
    expect(len(before) == 2 and any(entry["kept"] for entry in before), "two files are in the list, one of them kept")
    return before


def allow_installs():
    see("Android asks once", inside=APP)
    picture("asks-once")
    tap("^Open settings$", inside=APP)
    tap("Allow from this source", inside="settings")
    time.sleep(1)
    shell("input keyevent BACK")


def agree():
    see("(?i)^(update|install)$", inside="packageinstaller", wait=60)
    picture("prompt")
    tap("(?i)^(update|install)$", inside="packageinstaller")


def wait_for(code):
    end = time.time() + 90
    while version() != code and time.time() < end:
        time.sleep(1)
    expect(version() == code, f"Android now has version {code}")


def survived(before):
    keep = lambda entries: [{key: entry[key] for key in ("id", "name", "kept", "place", "fraction", "uri", "opened")} for entry in entries]
    expect(keep(library()) == keep(before), "the list, places and kept files are as they were")
    see("^Kept$", inside=APP)
    see("^octavo.pdf$", inside=APP)
    expect(find(r"^Octavo [\d.]+ is", inside=APP, wait=2) is None, "no update is offered any more")


def prepare(apk):
    adb("root")
    time.sleep(3)
    adb("wait-for-device")
    # Google's own scan of new apps would put its questions in between.
    shell("settings put global package_verifier_user_consent -1; settings put global verifier_verify_adb_installs 0; settings put secure immersive_mode_confirmations confirmed")
    adb("uninstall", APP)
    adb("install", apk, check=True)


class Shop(BaseHTTPRequestHandler):
    """Stands in for GitHub, with bad days on request."""
    folder = Path()
    mood = "good"
    calls = []

    def log_message(self, *_):
        pass

    def do_GET(self):
        Shop.calls.append((self.path, dict(self.headers)))
        path = Shop.folder / self.path.split("/")[-1]
        if not path.exists():
            return self.send_error(404)
        data = path.read_bytes()
        app = path.suffix == ".apk"
        if app and Shop.mood == "spoiled":
            data = data[:5_000_000] + bytes([data[5_000_000] ^ 1]) + data[5_000_001:]
        asked = re.match(r"bytes=(\d+)-", self.headers.get("Range", ""))
        first = int(asked.group(1)) if asked else 0
        self.send_response(206 if asked else 200)
        self.send_header("Content-Length", str(len(data) - first))
        if asked:
            self.send_header("Content-Range", f"bytes {first}-{len(data) - 1}/{len(data)}")
        self.end_headers()
        end = len(data) * 2 // 5 if app and Shop.mood == "cut" else len(data)
        step = len(data) // 40
        for at in range(first, end, step):
            try:
                self.wfile.write(data[at:min(at + step, end)])
            except OSError:
                return
            if app and Shop.mood == "slow":
                time.sleep(0.5)


def offer(folder, apk):
    """Puts one app on offer under both names, as the newest version."""
    for name in ["octavo.apk", "octavo-universal.apk"]:
        shutil.copy(folder / apk, Shop.folder / name)
    (Shop.folder / "android.json").write_text(manifest("0.9.1", 901, Shop.folder, "What is new, in one line."))


def try_everything(folder):
    Shop.folder = folder / "shop"
    Shop.folder.mkdir(exist_ok=True)
    offer(folder, "new.apk")
    prepare(str(folder / "old.apk"))
    before = fill_library()

    # Nobody is listening yet.
    start(fresh=True)
    expect(find("GitHub|update", inside=APP, wait=3) is None, "with no network the home page says nothing")
    tap("^Settings$", inside=APP)
    tap("^Check for updates$", inside=APP)
    see("GitHub didn't answer", inside=APP)
    picture("no-network")
    print("ok   someone who asks is told", flush=True)

    server = ThreadingHTTPServer(("127.0.0.1", 8000), Shop)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    adb("reverse", "tcp:8000", "tcp:8000", check=True)
    start(fresh=True)
    see("Octavo 0.9.1 is out. What is new, in one line.", inside=APP)
    picture("offered")
    path, headers = Shop.calls[0]
    expect(path == "/android.json" and headers.get("User-Agent") == "Octavo" and set(headers) <= {"User-Agent", "Host", "Connection", "Accept-Encoding"}, f"the quiet check finds it and says nothing about the phone: {headers}")
    count = len(Shop.calls)
    start()
    see("Octavo 0.9.1 is out", inside=APP)
    expect(len(Shop.calls) == count, "a second look the same day stays offline")

    Shop.mood = "spoiled"
    tap("^Update$", inside=APP)
    see("wasn't what it should be", inside=APP, wait=60)
    picture("spoiled")
    expect(version() == 900 and not shell(f"ls {DATA}/cache/update").strip(), "a changed download is thrown away")

    Shop.mood = "cut"
    tap("^Try again$", inside=APP)
    see("The download stopped", inside=APP, wait=60)
    picture("cut-off")
    Shop.mood = "good"
    Shop.calls.clear()
    start()
    tap("^Update$", inside=APP)
    see("Android asks once", inside=APP, wait=60)
    asked = [headers.get("Range") for path, headers in Shop.calls if path.endswith(".apk")]
    expect(asked and re.match(r"bytes=[1-9]\d+-", asked[0] or ""), f"after a restart the download goes on where it was cut off: {asked}")
    expect(all(path in ("/android.json", "/v0.9.1/octavo-universal.apk") for path, _ in Shop.calls), "it takes the large file, like the one installed")

    allow_installs()
    see("(?i)^(update|install)$", inside="packageinstaller", wait=60)
    tap("(?i)^cancel$", inside="packageinstaller")
    see("Octavo 0.9.1 is ready", inside=APP)
    picture("declined")
    expect(version() == 900, "saying no changes nothing, and the offer stays")

    for apk, what in [("foreign.apk", "an app signed with another key"), ("old.apk", "an older app under a new number")]:
        offer(folder, apk)
        start(fresh=True)
        tap("^Update$", inside=APP)
        see("doesn't come from the makers", inside=APP, wait=60)
        picture(apk.replace(".apk", "-refused"))
        expect(version() == 900 and find(".", inside="packageinstaller", wait=1) is None, f"{what} is refused")

    # A document opened during the download is left in peace.
    offer(folder, "new.apk")
    Shop.mood = "slow"
    link = file_link("notes.txt")
    start(fresh=True)
    tap("^Update$", inside=APP)
    view(link)
    time.sleep(25)
    expect(find("^Edit$", inside=APP) is not None and find(".", inside="packageinstaller", wait=1) is None, "no question comes up over an open document")
    picture("over-document")
    before = library()
    start()
    before[0]["place"], before[0]["fraction"] = library()[0]["place"], library()[0]["fraction"]
    tap("^Install$", inside=APP)
    agree()
    wait_for(901)

    start()
    survived(before)
    picture("updated")
    expect(not shell(f"ls {DATA}/cache/update").strip(), "the download is cleared away")
    tap("^Settings$", inside=APP)
    tap("^Check for updates$", inside=APP)
    see("This is the newest version", inside=APP)
    picture("newest")


def try_live(old, name, code):
    prepare(old)
    before = fill_library()
    for _ in range(10):
        start(fresh=True)
        if find(re.escape(f"Octavo {name} is out"), inside=APP, wait=10) is not None:
            break
        # GitHub can keep an older list for a few minutes.
        time.sleep(40)
    see(re.escape(f"Octavo {name} is out"), inside=APP)
    picture("live-offered")
    tap("^Update$", inside=APP)
    see("Android asks once", inside=APP, wait=180)
    allow_installs()
    agree()
    wait_for(code)
    start(fresh=True)
    survived(before)
    tap("^Settings$", inside=APP)
    tap("^Check for updates$", inside=APP)
    see("This is the newest version", inside=APP)
    picture("live-newest")


try:
    if sys.argv[1] == "--live":
        try_live(sys.argv[2], sys.argv[3], int(sys.argv[4]))
    else:
        try_everything(Path(sys.argv[1]))
    print("All good")
finally:
    (SHOTS / "update-logcat.txt").write_text(adb("logcat", "-d"))
