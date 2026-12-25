#!/bin/bash
# Builds what update.py needs: an older and a newer app signed with a key made for this run, and the newer one signed with another key.
# With "new" it builds only the newer one.
set -eu
out=$PWD/updates && mkdir -p "$out"
export OCTAVO_KEYSTORE=$out/one.jks OCTAVO_KEYSTORE_PASSWORD=only-for-this-test
for key in one two; do
  keytool -genkeypair -keystore "$out/$key.jks" -storepass $OCTAVO_KEYSTORE_PASSWORD -alias octavo -keyalg RSA -keysize 2048 -validity 30 -dname "CN=Octavo test $key" 2> /dev/null
done
cd android
for build in "old 900 0.9.0" "new 901 0.9.1"; do
  read -r name code version <<< "$build"
  [ $# = 0 ] || [ "$1" = "$name" ] || continue
  ./gradlew assembleGithubRelease -Poctavo.code=$code -Poctavo.version=$version -Poctavo.updates=http://127.0.0.1:8000
  cp app/build/outputs/apk/github/release/app-github-universal-release.apk "$out/$name.apk"
done
[ $# = 0 ] || exit 0
# defaults.py needs a second app that opens the same files.
./gradlew assembleGithubRelease -Poctavo.other
cp app/build/outputs/apk/github/release/app-github-universal-release.apk "$out/other.apk"
sign=$(ls -d "$ANDROID_HOME"/build-tools/* | tail -1)/apksigner
"$sign" sign --ks "$out/two.jks" --ks-pass env:OCTAVO_KEYSTORE_PASSWORD --out "$out/foreign.apk" "$out/new.apk"
ls -la "$out"
