"""Works an emulator from outside, by reading and tapping its screen."""
import re, subprocess, time
import xml.etree.ElementTree as xml
from pathlib import Path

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
    with open(SHOTS / f"{name}.png", "wb") as file:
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


def file_link(name, push=True):
    if push:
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
