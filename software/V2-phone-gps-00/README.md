# RD01 Phone GPS • Android sender and Co-pilot receiver

Use RD01 GPS 1.0.0 on a GPS-capable Android 12 or newer phone and Co-pilot 0.25.0 or newer on the tablet. The phone sends location over paired Bluetooth Classic. The tablet keeps its existing direct droid Wi-Fi connection. The phone does not need a hotspot, cellular data, a Google account or internet permission for this link.

## Starting a trip

1. Pair the phone and tablet once in Android Bluetooth settings. Verify both device names and the same pairing code.
2. Open **RD01 GPS** on the phone. Tap **Choose tablet**, select the paired tablet, then tap **Start sharing**. Grant Nearby devices, precise location while using the app and notifications. Location must be on. A notification shows when sharing is enabled and lets you stop it with the phone screen locked.
3. In **Co-pilot → Maps**, tap **Phone GPS** at the top. Grant Nearby devices and choose the paired phone. This selection is remembered. If the button shows Waiting for GPS, give the phone a clear view of the sky. The green badge shows reported accuracy and age. The map follows an accepted fix inside the Southern California pack. Tap the compass to recenter after panning.
4. Start a route normally. Navigation keeps the phone connection when you go back to Bridge. Leaving Maps without a live route releases the tablet connection to conserve radio time. The phone will show Waiting for tablet and the tablet reconnects when Maps opens again. When you cancel a route from Bridge it also releases the connection.
5. Tap **Stop sharing** on the phone or use the notification to stop the GPS service. Disconnecting on the tablet alone leaves the phone waiting for a connection. To forget the selected source in Co-pilot, tap the Phone GPS badge and choose **Disconnect phone GPS**. Android pairing is preserved.

Only the tablet chosen on the phone is accepted. To switch phones, stop the previous sender, pair the new phone, and choose it in Maps. A manual start on the phone is required after a reboot or stopping the service.

## Scope and privacy

The phone asks Android for a satellite fix every second. Co-pilot requests the newest sample every two seconds while browsing Maps and every second during active guidance. Outside Maps with no active route it sends no requests. The phone continues acquiring its own fixes while sharing is enabled. No positioning data is forwarded to the Pi, the Pico, the car or the internet. Phone fixes are foreground navigation data. They do not enter Atlas travel history, achievements, automatic movement or background trip recording. Existing tablet location settings are separate. The link stores paired device choices, with positions in memory only. The sender has no microphone, storage or internet permission. Diagnostic messages include timing and fix quality state, without coordinates.

The tablet uses the GPS fix age from the phone plus the measured Bluetooth round-trip time. A repeated sample keeps its original expiration. Invalid, stale, mock, inaccurate or out-of-order data cannot create a fresh position. Maximum fix age is eight seconds and maximum reported horizontal uncertainty is 40 m. A connection loss drops the live position immediately on detection and retries with increasing delays. A lost phone does not authorize a substitute position. Reported course is a direction of travel and is suppressed below 2 m/s. The navigation speed readout uses mph. Accuracy is an estimate from the phone.

## Build

```sh
export ANDROID_SDK_ROOT=/path/to/Android/Sdk
bash build.sh
```

Install this app on the phone and Co-pilot on the tablet.
