"""Tries the build for app stores the way a first-time user, a careless one and a hostile file would.

    python3 android/ci/store.py STORE.apk part      part is "people", "trouble" or "files"
"""
import re, subprocess, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from phone import APP, DATA, SHOTS, adb, expect, file_link, find, nodes, picture, see, shell, start, tap, view

SMALL = 48  # dp, the smallest thing a finger should have to hit


def unlabelled(screen):
    """Every control needs a name for TalkBack and room for a finger. What is inside a document is the document's own."""
    density = int(re.findall(r"\d+", shell("wm density"))[-1]) / 160
    wrong = []

    def names(node):
        return node.get("text") or node.get("content-desc") or any(names(child) for child in node)

    def walk(node):
        if "WebView" in node.get("class", ""):
            return
        if node.get("clickable") == "true" and APP in node.get("package", ""):
            left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
            if not names(node):
                wrong.append(f"no name at {node.get('bounds')}")
            # What is half scrolled away looks smaller than it is.
            elif min(right - left, bottom - top) / density < SMALL - 1 and top > 200 and bottom < 2100:
                wrong.append(f"{names_of(node)!r} is {(right - left) / density:.0f} by {(bottom - top) / density:.0f} dp")
        for child in node:
            walk(child)

    def names_of(node):
        return node.get("text") or node.get("content-desc") or next(filter(None, map(names_of, node)), "")

    found = nodes()
    if found:
        walk(found[0])
    for line in wrong:
        print(f"BAD  {screen}: {line}", flush=True)
    return len(wrong)


def crashed():
    return re.findall(r"FATAL EXCEPTION.*|Fatal signal.*", adb("logcat", "-d"))


def people():
    shell("pm clear " + APP)
    start()
    see("^Open almost any file", inside=APP)
    see("Octavo never goes online", inside=APP)
    picture("store-first-run")
    bad = unlabelled("first run")
    tap("^Settings$", inside=APP)
    see("^Dark pages$", inside=APP)
    see("^Privacy$", inside=APP)
    expect(find("(?i)update", inside=APP, wait=1) is None, "the store build says nothing about updates")
    picture("store-settings")
    bad += unlabelled("settings")
    shell("input keyevent BACK")

    for name in ["notes.txt", "budget.xlsx", "history.docx", "octavo.pdf"]:
        view(file_link(name))
        see("^Share$", inside=APP)
        time.sleep(3)
        bad += unlabelled(name)
        tap("^More$", inside=APP)
        bad += unlabelled(f"{name}, more")
        shell("input keyevent BACK")
        time.sleep(1)
        shell("input keyevent BACK")
        time.sleep(1)

    # Android ends the app while a change isn't saved.
    view(file_link("notes.txt"))
    tap("^Edit$", inside=APP)
    time.sleep(2)
    shell("input tap 500 900")
    time.sleep(1)
    shell("input text Zebra")
    time.sleep(2)
    shell("input keyevent HOME")
    time.sleep(6)
    before = shell(f"pidof {APP}").strip()
    shell(f"am kill {APP}")
    time.sleep(2)
    expect(before and not shell(f"pidof {APP}").strip(), "Android ended the app while it was out of sight")
    shell(f"am start -W -n {APP}/.MainActivity")
    see("Octavo was closed before you saved", inside=APP)
    picture("store-recovered")
    tap(r"^notes \(unsaved changes\).txt$", inside=APP)
    see("^Share$", inside=APP)
    expect(find("Zebra", inside=APP) is not None, "the change that wasn't saved is still there")
    picture("store-recovered-file")
    shell("input keyevent BACK")

    # The largest text and the largest display size together.
    shell("settings put system font_scale 2.0; wm density 520")
    time.sleep(2)
    start()
    picture("store-large-home")
    bad += unlabelled("home, large")
    tap("^Settings$", inside=APP)
    time.sleep(1)
    picture("store-large-settings")
    shell("input swipe 500 1900 500 600 300")
    time.sleep(1)
    picture("store-large-settings-end")
    tap("^Open files with Octavo$", inside=APP)
    time.sleep(1)
    picture("store-large-defaults")
    tap("^PDF$", inside=APP)
    see("^Continue$", inside=APP)
    picture("store-large-question")
    shell("input keyevent BACK; settings put system font_scale 1.0; wm density reset")

    # On its side, and on a tablet.
    shell("settings put system accelerometer_rotation 0; settings put system user_rotation 1")
    time.sleep(2)
    start()
    picture("store-side-home")
    view(file_link("octavo.pdf"))
    picture("store-side-pdf")
    shell("settings put system user_rotation 0; wm size 1600x2560; wm density 320")
    time.sleep(3)
    start()
    picture("store-tablet-home")
    for name in ["octavo.pdf", "budget.xlsx"]:
        view(file_link(name))
        picture(f"store-tablet-{name}")
    shell("wm size reset; wm density reset")
    expect(bad == 0, "every control has a name and room for a finger")


def change(name):
    """Opens a file and types something into it, without saving."""
    view(file_link(name))
    tap("^Edit$", inside=APP)
    time.sleep(2)
    shell("input tap 500 900")
    time.sleep(1)
    shell("input text Zebra")
    time.sleep(2)


def end_page():
    """Leaves Octavo and ends the process that draws its web pages, as Android does when memory is short."""
    shell("input keyevent HOME")
    time.sleep(6)
    page = shell("pgrep -f sandboxed_process").split()
    expect(page, "the page has a process of its own")
    shell(f"kill -9 {' '.join(page)}")
    time.sleep(3)
    shell(f"am start -W -n {APP}/.MainActivity")
    time.sleep(4)


def on_top():
    return re.search(r"ResumedActivity.*? (\S+)/", shell("dumpsys activity activities"))[1]


def slow_start():
    """A phone so busy that the page takes longer to start than Octavo waits."""
    link = file_link("history.docx")
    shell(f"am force-stop {APP}")
    # Other apps have such pages too, so only a new one counts.
    others = " ".join(shell("pgrep -f sandboxed_proces[s]").split())
    freeze = subprocess.Popen(["adb", "shell", f"""for i in $(seq 1500); do
        for page in $(pgrep -f sandboxed_proces[s]); do
            case " {others} " in *" $page "*) continue;; esac
            sleep 0.05; kill -STOP $page; echo $page; exit
        done
        sleep 0.02
    done"""], stdout=subprocess.PIPE, text=True)
    view(link)
    page = " ".join(freeze.communicate(timeout=60)[0].split())
    expect(page, "the page is held up while it starts")
    expect(find("taking too long to open", inside=APP, wait=45) is not None, "Octavo says that it takes long")
    picture("store-slow-start")
    shell(f"kill -CONT {page}")
    expect(find("^Share$", inside=APP) is not None and find(r"^\d+ of \d+$", inside=APP) is not None, "and the file opens once the page is there")
    picture("store-slow-start-open")


def trouble():
    """What Android does to an app that isn't in front."""
    slow_start()
    view(file_link("history.docx"))
    see("^Share$", inside=APP)
    for _ in range(4):
        shell("input swipe 500 1500 500 500 150")
    time.sleep(2)
    before = see(r"^\d+ of \d+$", inside=APP).get("text")
    end_page()
    see("^Share$", inside=APP)
    expect(find("too big|went wrong", inside=APP, wait=2) is None, "a page ended in the background comes back")
    after = see(r"^\d+ of \d+$", inside=APP).get("text")
    expect(before == after and not before.startswith("1 "), f"at the place it was: {before}, {after}")
    picture("store-page-back")

    change("notes.txt")
    end_page()
    expect(find("Zebra", inside=APP) is not None, "with the change that wasn't saved")
    picture("store-page-back-changed")

    # And again, after going on with the changed one.
    end_page()
    expect(find("Zebra", inside=APP) is not None, "a second time as well")
    if find("^Done$", inside=APP, wait=2) is not None:
        tap("^Done$", inside=APP)
    else:
        shell("input keyevent BACK")
        time.sleep(1)
    see("^Save your changes\\?$", inside=APP)
    tap("^Save a copy$", inside=APP)
    see("(?i)^save$")
    # Android ends the app while its own save screen is open.
    shell(f"am kill {APP}")
    time.sleep(2)
    expect(not shell(f"pidof {APP}").strip(), "Android ended the app behind the save screen")
    tap("(?i)^save$")
    see("wasn't saved", inside=APP)
    see("Your changes are in the list", inside=APP)
    picture("store-save-interrupted")
    left = shell("find /sdcard -name 'notes*' -size 0 2>/dev/null").strip()
    expect(not left, f"no empty file stays behind: {left}")
    tap(r"^notes \(unsaved changes\).txt$", inside=APP)
    expect(find("Zebra", inside=APP) is not None, "the changes are still there")

    # Files from other apps don't pile up, and Back leads out of Octavo.
    start()
    view(file_link("notes.txt"))
    view(file_link("budget.xlsx"))
    see("^budget.xlsx$", inside=APP)
    shell("input keyevent BACK")
    time.sleep(2)
    expect(on_top() != APP, f"Back leads to the other app: {on_top()}")

    start()
    tap("^Settings$", inside=APP)
    tap("^Clear list$", inside=APP)
    picture("store-clear")
    tap("^Clear$", inside=APP)
    shell("input keyevent BACK")
    see("^Open almost any file", inside=APP)
    expect(not shell(f"find {DATA}/files/docs -type f").strip(), "nothing stays of files taken off the list")


def files():
    """Broken, empty, enormous and dishonest files. Octavo has to say something useful and stay up."""
    shell("""cd /sdcard/Download && head -c 300000 /dev/urandom > noise.pdf && head -c 300000 /dev/urandom > noise.docx && head -c 300000 /dev/urandom > noise.jpg
        head -c 300000 /dev/urandom > noise.mp4 && head -c 3000 /dev/urandom > noise.epub && : > nothing.pdf && : > nothing.docx && : > nothing.mp3
        head -c 200 /dev/urandom > 'a name with a % & # ? and an emoji 🙂.txt' && truncate -s 700M enormous.txt && truncate -s 700M enormous.xlsx && truncate -s 700M enormous.pdf && truncate -s 700M enormous.zip""")
    made = ["noise.pdf", "noise.docx", "noise.jpg", "noise.mp4", "noise.epub", "nothing.pdf", "nothing.docx", "nothing.mp3", "enormous.txt", "enormous.xlsx", "enormous.pdf", "enormous.zip"]
    ours = ["damaged.pdf", "damaged.docx", "damaged.zip", "bomb.zip", "empty.txt", "mystery.qqq"]
    bad = 0
    for name in ours + made:
        link = file_link(name, push=name in ours)
        view(link)
        end = time.time() + 60
        said = None
        while time.time() < end:
            shown = [node.get("text") for node in nodes() if node.get("text") and APP in node.get("package", "")]
            if any(text in ("View raw data", "Share") for text in shown) or find("^(Share|More)$", inside=APP, wait=0) is not None:
                said = [text for text in shown if len(text) > 12][:2]
                break
            if find("Your files|can't|too big|No longer|stay on this phone", inside=APP, wait=0) is not None:
                said = shown[:3]
                break
            time.sleep(1)
        time.sleep(2)
        picture(f"store-odd-{name}")
        fine = said is not None and shell(f"pidof {APP}").strip() and not crashed()
        bad += not fine
        print(f"{'ok  ' if fine else 'BAD '} {name}: {said}", flush=True)
        shell(f"rm -f /sdcard/Download/{name}; am force-stop {APP}; logcat -c")
        # Nothing of the enormous ones may stay behind for good.
        shell(f"pm clear {APP}") if name.startswith("enormous") else None
    expect(bad == 0, "no file closed Octavo or left it without a word")


adb("root")
time.sleep(3)
adb("wait-for-device")
adb("uninstall", APP)
adb("install", sys.argv[1], check=True)
shell("settings put secure immersive_mode_confirmations confirmed; settings put global verifier_verify_adb_installs 0")
asked = re.findall(r"android\.permission\.(\w+)", shell(f"dumpsys package {APP}").split("requested permissions:")[-1].split("install permissions:")[0])
expect(not {"INTERNET", "REQUEST_INSTALL_PACKAGES"} & set(asked), f"the store build asks for no internet and installs nothing: {asked}")
try:
    {"people": people, "trouble": trouble, "files": files}[sys.argv[2]]()
    print("All good")
finally:
    picture("store-last")
    (SHOTS / "store-logcat.txt").write_text(adb("logcat", "-d"))
