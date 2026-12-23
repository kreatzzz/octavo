#!/bin/bash
# Runs the on-device tests and pulls the screenshots they take into ./screens.
set -u
(cd android && ./gradlew connectedDebugAndroidTest)
result=$?
mkdir -p screens
adb pull /sdcard/Pictures/octavo screens || true
adb logcat -d > screens/logcat.txt || true
exit $result
