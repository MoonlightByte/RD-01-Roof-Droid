#!/bin/bash
# Builds the RD01 Co-pilot tablet app without Gradle, from WSL, using the Windows Android SDK.
#   ./build.sh            -> out/copilot.apk, signed with the local Android debug key
#   RD01_BENCH_DRIVE=/private/drive.txt ./build.sh  -> out/bench/copilot.apk (private)
# The debug key is fine for a tablet you load yourself; it is not a release signature.
#
# Voice uses three downloads, fetched once into vendor/ and checked against the hashes below:
#   Vosk for Android 0.3.75 (Apache-2.0), JNA 5.18.1 (Apache-2.0 / LGPL-2.1),
#   vosk-model-small-en-us-0.15 (Apache-2.0). None of them is kept in git.
set -euo pipefail   # any failed step stops the build
here=$(cd "$(dirname "$0")" && pwd)
SDK=${ANDROID_SDK_ROOT:?set ANDROID_SDK_ROOT to the Android SDK folder (the Windows SDK under /mnt/c works)}
# build-tools 34 cannot compile JNA 5.18, so 36.1 is the default.
TOOLS=$SDK/build-tools/${BUILD_TOOLS:-36.1.0}; LIB=$SDK/platforms/android-34/android.jar
KEY=${RD01_KEYSTORE:-$HOME/.android/debug.keystore}
out=$here/out
# Keep personal telemetry out of the ordinary distribution and its work directory.
if [[ -n "${RD01_BENCH_DRIVE:-}" ]]; then out=$out/bench; fi
work=$out/work; vendor=$here/vendor
rm -rf "$work"; mkdir -p "$work/gen" "$work/classes" "$work/dex" "$work/assets" "$work/native" "$vendor"
w() { wslpath -w "$1"; }

fetch() {   # fetch URL SHA256 -> vendor/<file name>, verified
  local file=$vendor/$(basename "$1")
  if [ ! -f "$file" ]; then curl -fsSL --retry 3 -o "$file.part" "$1"; mv "$file.part" "$file"; fi
  echo "$2  $file" | sha256sum -c --quiet - || { rm -f "$file"; echo "Hash mismatch for $file" >&2; exit 1; }
}
fetch https://repo1.maven.org/maven2/com/alphacephei/vosk-android/0.3.75/vosk-android-0.3.75.aar ab2f8b91ac8051561aa325546b35fed9a68b36b8121bac5c6fb927525c4adfad
fetch https://repo1.maven.org/maven2/net/java/dev/jna/jna/5.18.1/jna-5.18.1.aar 7f053e3ec99e14dd71259c82c1c8a02738d64a13c31226b2acc170f3060951e0
fetch https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip 30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498

# Library code and native parts (32-bit for the Fire HD 8, 64-bit for newer tablets, x86_64 for the emulator).
unzip -q -p "$vendor/vosk-android-0.3.75.aar" classes.jar > "$work/vosk.jar"
unzip -q -p "$vendor/jna-5.18.1.aar" classes.jar > "$work/jna.jar"
for abi in armeabi-v7a arm64-v8a x86_64; do
  mkdir -p "$work/native/lib/$abi"
  unzip -q -j -o "$vendor/vosk-android-0.3.75.aar" "jni/$abi/libvosk.so" -d "$work/native/lib/$abi"
  unzip -q -j -o "$vendor/jna-5.18.1.aar" "jni/$abi/libjnidispatch.so" -d "$work/native/lib/$abi"
done
# The speech model, unpacked by the app on first start. The uuid file tells it when the model changed.
unzip -q "$vendor/vosk-model-small-en-us-0.15.zip" -d "$work/assets"
mv "$work/assets/vosk-model-small-en-us-0.15" "$work/assets/model-en-us"
echo "vosk-model-small-en-us-0.15" > "$work/assets/model-en-us/uuid"

# Keep the station and APK on one source tree. Only the packaged copy has
# the local build marker, so Pi UI revisions cannot reload the installed UI.
public="$here/../V2-tablet-ui-00/public"
mkdir -p "$work/assets/copilot"
cp "$public"/*.mjs "$public"/{style.css,deck.css,vehicle.css,deck-grid.png,portrait.webp,nav-hud.css,nav-instruments.png,rd01.webp,vehicle.webp,relief.webp} "$work/assets/copilot/"
python3 "$here/pack-maps.py" "$public" "$work/assets/copilot"
sed 's/<html lang="en">/<html lang="en" data-copilot="0.39.3" data-map-pack="2">/' "$public/index.html" > "$work/assets/copilot/index.html"
grep -q 'data-copilot=' "$work/assets/copilot/index.html"
# Drive replay is an explicit, local bench option. No data in a standard build.
if [[ -n "${RD01_BENCH_DRIVE:-}" ]]; then
  node "$public/../test/package-drive.mjs" "$RD01_BENCH_DRIVE" "$work/assets/copilot/drive-data.mjs"
  cp "$public/../host/vehicle-feed.mjs" "$work/assets/copilot/bench-feed.mjs"
  sed -i 's/data-copilot="0.39.3"/data-copilot="0.39.3-test"/;s/data-map-pack="2"/data-map-pack="2" data-local-drive="yes"/' "$work/assets/copilot/index.html"
fi

"$TOOLS/aapt2.exe" compile --dir "$(w "$here/res")" -o "$(w "$work/res.zip")"
"$TOOLS/aapt2.exe" link -I "$(w "$LIB")" --manifest "$(w "$here/AndroidManifest.xml")" --java "$(w "$work/gen")" -o "$(w "$work/base.apk")" "$(w "$work/res.zip")"
javac --release 11 -Xlint:all,-deprecation,-options -classpath "$LIB:$work/vosk.jar:$work/jna.jar" -d "$work/classes" "$here/../V2-phone-gps-00/protocol/GpsWire.java" $(find "$here/src" "$work/gen" -name '*.java')
# JNA refers to desktop classes that Android does not have; d8 warns about them and carries on.
java -cp "$TOOLS/lib/d8.jar" com.android.tools.r8.D8 --min-api 28 --lib "$LIB" --output "$work/dex" $(find "$work/classes" -name '*.class') "$work/vosk.jar" "$work/jna.jar" 2> "$work/d8.log" \
  || { cat "$work/d8.log" >&2; exit 1; }
(cd "$work/dex" && jar uf ../base.apk classes*.dex)
(cd "$work/native" && jar uf ../base.apk lib)
# Assets are added here, not by aapt2.exe, which writes Windows backslashes into the paths inside the APK.
(cd "$work" && jar uf base.apk assets)
"$TOOLS/zipalign.exe" -f 4 "$(w "$work/base.apk")" "$(w "$work/aligned.apk")"
java -jar "$TOOLS/lib/apksigner.jar" sign --ks "$KEY" --ks-key-alias androiddebugkey --ks-pass "pass:${RD01_KEY_PASSWORD:-android}" --out "$out/copilot.apk" "$work/aligned.apk"
java -jar "$TOOLS/lib/apksigner.jar" verify "$out/copilot.apk" && sha256sum "$out/copilot.apk"
