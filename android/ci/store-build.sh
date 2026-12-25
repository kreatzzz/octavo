#!/bin/bash
# store-build.sh OUT: makes the bundle that app stores take, and one APK out of it to try on an emulator.
# Signs with OCTAVO_KEYSTORE. Without one it makes a key for this run only.
set -eu
mkdir -p "$1" && out=$(cd "$1" && pwd)
if [ -z "${OCTAVO_KEYSTORE:-}" ]; then
  export OCTAVO_KEYSTORE=$out/test.jks OCTAVO_KEYSTORE_PASSWORD=only-for-this-test
  keytool -genkeypair -keystore "$OCTAVO_KEYSTORE" -storepass $OCTAVO_KEYSTORE_PASSWORD -alias octavo -keyalg RSA -keysize 2048 -validity 30 -dname "CN=Octavo test" 2> /dev/null
fi
(cd android && ./gradlew bundleStoreRelease)
cp android/app/build/outputs/bundle/storeRelease/app-store-release.aab "$out/octavo-store.aab"
tool=$(mktemp -d)/bundletool.jar
curl -fsSL --retry 5 -o "$tool" https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar
echo "a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29  $tool" | sha256sum -c -
java -jar "$tool" build-apks --bundle "$out/octavo-store.aab" --output "$out/store.apks" --mode universal --ks "$OCTAVO_KEYSTORE" --ks-key-alias octavo --ks-pass "file:"<(printf %s "$OCTAVO_KEYSTORE_PASSWORD")
unzip -p "$out/store.apks" universal.apk > "$out/store.apk"
rm "$out/store.apks"
# The part that updates itself may not even be in there.
if unzip -p "$out/store.apk" 'classes*.dex' | grep -aqE 'PackageInstaller|raw\.githubusercontent'; then echo "The store build still holds the updater"; exit 1; fi
ls -la "$out"
