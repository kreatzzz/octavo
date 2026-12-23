#!/bin/bash
# Installs the real, shrunk and signed app and opens a few files with it, since shrinking can break what debug builds don't show.
set -u
app=io.github.kreatzzz.octavo
adb wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done; sleep 15'
adb install out/octavo-universal.apk || exit 1
mkdir -p screens
adb shell am start -W -n $app/.MainActivity && sleep 3 && adb exec-out screencap -p > screens/release-home.png
failed=0
for name in octavo.pdf history.docx budget.xlsx slides.pptx photo.heic book.epub bundle.7z notes.txt clip.mp4 library.sqlite; do
  adb push "fixtures/out/$name" /sdcard/Download/ > /dev/null
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file:///sdcard/Download/$name" > /dev/null
  sleep 2
  id=$(adb shell "content query --uri content://media/external/file --projection _id --where \"_display_name='$name'\"" | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1)
  adb shell am start -W -a android.intent.action.VIEW -d "content://media/external/file/$id" --grant-read-uri-permission -n $app/.MainActivity
  sleep 4
  [ $name = slides.pptx ] && sleep 6
  adb exec-out screencap -p > "screens/release-$name.png"
  adb shell pidof $app > /dev/null || { echo "$name closed the app"; failed=1; }
done
adb logcat -d > screens/release-logcat.txt
grep -A12 "FATAL EXCEPTION" screens/release-logcat.txt && failed=1
exit $failed
