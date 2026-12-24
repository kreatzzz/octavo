"""Records how Octavo moves on an emulator, once at normal speed with frame times and once five times slower to look at each frame.

    python3 android/ci/motion.py APK       clips and frame times end up in ./screens
"""
import re, subprocess, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from phone import APP, SHOTS, adb, expect, file_link, find, middle, picture, see, shell, start, tap, view

times = []


def record(name, act, seconds, speeds=(1, 5)):
    """`act` gets the speed, so gestures can keep pace. `before` puts the app where the clip begins."""
    before, run = act
    for speed in speeds:
        shell(f"settings put global animator_duration_scale {speed}")
        go = before()
        shell(f"dumpsys gfxinfo {APP} reset")
        clip = subprocess.Popen(["adb", "shell", f"screenrecord --bit-rate 12M --time-limit {int(seconds * (1 if speed == 1 else 2.5)) + 2} /sdcard/clip.mp4"])
        time.sleep(1.2)
        run(go, speed)
        clip.wait(timeout=120)
        adb("pull", "/sdcard/clip.mp4", str(SHOTS / f"{name}{'' if speed == 1 else '-slow'}.mp4"), check=True)
        if speed == 1:
            stats = shell(f"dumpsys gfxinfo {APP}")
            pick = lambda words: (re.search(words + r": (.*)", stats) or [0, "?"])[1]
            times.append(f"{name}: {pick('Total frames rendered')} frames, janky {pick('Janky frames')}, half within {pick('50th percentile')}, 90% within {pick('90th percentile')}, 99% within {pick('99th percentile')}")
            print(times[-1], flush=True)
    shell("settings put global animator_duration_scale 1")


def at_home(name):
    def place():
        start()
        return middle(see(f"^{re.escape(name)}$", inside=APP))
    return place


def touch(spot):
    shell(f"input tap {spot[0]} {spot[1]}")


def back_swipe(cancel=False):
    """From the edge inwards, at a pace the eye can follow, and held for a moment."""
    steps = [f"input motionevent MOVE {x} 800" for x in range(20, 520, 40)]
    if cancel:
        steps += ["sleep 0.4"] + [f"input motionevent MOVE {x} 800" for x in range(480, 0, -60)]
    shell("; ".join(["input motionevent DOWN 2 800", *steps, "sleep 0.5", f"input motionevent UP {2 if cancel else 500} 800"]))


def inside(name):
    home = at_home(name)

    def place():
        touch(home())
        time.sleep(5)
    return place


def open_and_back(spot, speed):
    touch(spot)
    time.sleep(2.2 * (1 if speed == 1 else 2))
    shell("input keyevent BACK")


def controls(_, speed):
    pause = 1 if speed == 1 else 2.5
    for x, y in [(360, 700), (360, 700)]:
        shell(f"input tap {x} {y}")
        time.sleep(pause)


def dock(label):
    def place(go):
        def prepare():
            go()
            return middle(see(f"^{label}$", inside=APP))
        return prepare
    return place


adb("root")
time.sleep(3)
adb("wait-for-device")
# A smaller picture, because this machine draws without a graphics chip. The layout is that of a Pixel 7.
shell("wm size 720x1600; wm density 280; settings put secure immersive_mode_confirmations confirmed; cmd overlay enable com.android.internal.systemui.navbar.gestural")
adb("uninstall", APP)
adb("install", sys.argv[1], check=True)
try:
    files = ["history.docx", "photo.jpg", "long.docx", "budget.xlsx", "octavo.pdf"]
    links = {name: file_link(name) for name in files}
    shell("cmd uimode night yes")
    for name in ["history.docx"]:
        # From another app, the first time, in the dark. Nothing may flash white or show home.
        def cold():
            shell(f"am force-stop {APP}; input keyevent HOME")
            time.sleep(2)
        record("dark-word-from-app", (cold, lambda _, speed: shell(f"su 2000 am start -a android.intent.action.VIEW -d {links[name]} --grant-read-uri-permission -n {APP}/.MainActivity")), 6, (1,))
    shell("cmd uimode night no")
    for name in files:
        view(links[name])
        time.sleep(14 if name == "long.docx" else 2)
        shell(f"am force-stop {APP}")
    start()
    picture("motion-home")

    record("open-pdf", (at_home("octavo.pdf"), open_and_back), 5)
    record("open-word", (at_home("history.docx"), open_and_back), 5)
    record("open-photo", (at_home("photo.jpg"), open_and_back), 5, (5,))
    record("back-swipe", (inside("octavo.pdf"), lambda _, speed: back_swipe()), 4)
    record("back-cancelled", (inside("history.docx"), lambda _, speed: back_swipe(cancel=True)), 5, (1,))
    record("large", (at_home("long.docx"), lambda spot, speed: touch(spot)), 16, (1,))
    record("controls", (inside("octavo.pdf"), controls), 5)
    for label in ["Search", "Edit"]:
        record(label.lower(), (dock(label)(inside("octavo.pdf")), lambda spot, speed: touch(spot)), 3)
    record("stretch", (inside("octavo.pdf"), lambda _, speed: shell("input swipe 360 500 360 1300 500; sleep 0.8; input swipe 360 1300 360 300 90")), 5, (1,))
    shell("cmd uimode night yes")
    record("dark-word", (at_home("history.docx"), open_and_back), 5)
    shell("cmd uimode night no")

    # Interrupted: back while the document is still on its way in, then in again while it is on its way out.
    def restless(spot, speed):
        shell(f"input tap {spot[0]} {spot[1]}; sleep 0.5; input keyevent BACK; sleep 0.5; input tap {spot[0]} {spot[1]}")
    record("interrupted", (at_home("octavo.pdf"), restless), 5, (5,))
    see("^Share$", inside=APP)
    print("ok   after changing one's mind twice the document is open", flush=True)

    # Animations removed in Android's settings: the same places, without the way between.
    shell("settings put global animator_duration_scale 0; settings put global transition_animation_scale 0; settings put global window_animation_scale 0")
    spot = at_home("octavo.pdf")()
    touch(spot)
    see("^Share$", inside=APP)
    back_swipe()
    see("^Open a file$", inside=APP)
    print("ok   everything works with animations removed", flush=True)
finally:
    (SHOTS / "frame-times.txt").write_text("\n".join(times) + "\n")
    (SHOTS / "motion-logcat.txt").write_text(adb("logcat", "-d"))
