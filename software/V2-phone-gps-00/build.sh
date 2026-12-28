#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
sdk=${ANDROID_SDK_ROOT:?set ANDROID_SDK_ROOT to the Android SDK folder}
tools="$sdk/build-tools/36.1.0"
lib="$sdk/platforms/android-36/android.jar"
mkdir -p out
build=$(mktemp -d "$PWD/out/build.XXXXXX")
mkdir -p "$build"/{classes,dex}
win(){ wslpath -w "$1"; }
"$tools/aapt2.exe" compile --dir "$(win "$PWD/res")" -o "$(win "$build/res.zip")"
"$tools/aapt2.exe" link -I "$(win "$lib")" --manifest "$(win "$PWD/AndroidManifest.xml")" --java "$(win "$build/gen")" -o "$(win "$build/base.apk")" "$(win "$build/res.zip")"
javac --release 11 -cp "$lib" -d "$build/classes" protocol/*.java src/*.java $(find "$build/gen" -name '*.java')
java -cp "$tools/lib/d8.jar" com.android.tools.r8.D8 --min-api 31 --lib "$lib" --output "$build/dex" $(find "$build/classes" -name '*.class')
(cd "$build/dex";jar uf ../base.apk classes.dex)
"$tools/zipalign.exe" -f 4 "$(win "$build/base.apk")" "$(win "$build/aligned.apk")"
java -jar "$tools/lib/apksigner.jar" sign --ks "${RD01_KEYSTORE:-$HOME/.android/debug.keystore}" --ks-key-alias androiddebugkey --ks-pass "pass:${RD01_KEY_PASSWORD:-android}" --out out/RD01-GPS.apk "$build/aligned.apk"
java -jar "$tools/lib/apksigner.jar" verify out/RD01-GPS.apk
sha256sum out/RD01-GPS.apk
