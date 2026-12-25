#!/bin/bash
# screens.sh CLASSES: runs these on-device tests and pulls the screenshots they take into ./screens.
set -u
# A phone that has just started is busy for a while. Give it a moment, and install before the clock starts.
adb wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done; sleep 15'
adb shell settings put secure immersive_mode_confirmations confirmed
(cd android && ./gradlew connectedGithubDebugAndroidTest "-Pandroid.testInstrumentationRunnerArguments.class=$1")
result=$?
mkdir -p screens
adb pull /sdcard/Pictures/octavo screens || true
cp -r android/app/build/reports/androidTests screens/report || true
adb logcat -d > screens/logcat.txt || true
exit $result
