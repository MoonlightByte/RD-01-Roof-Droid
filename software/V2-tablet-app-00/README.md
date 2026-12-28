# RD01 Co-pilot, the Android app

The app shows the screens from `../V2-tablet-ui-00/public` and adds what a web page cannot do: fast video, speech, GPS and the phone link.

Build it on Linux or WSL with the Android SDK (build-tools 36.1.0, platform 34) and Java:

```
export ANDROID_SDK_ROOT=/path/to/Android/Sdk
bash build.sh
```

The script expects the Windows build tools under WSL. It downloads three libraries (about 55 MB) and checks them. The result is `out/copilot.apk`, signed with your own Android debug key.

Android only updates an app when the key matches. If you already have a copy from somewhere else, remove it first.
