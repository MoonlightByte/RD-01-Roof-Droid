# RD-01 software

This is the code our droid runs, copied on December 28, 2026.

**It is not a one-click install.** We set up one droid with it and have not repeated the setup on a second one. You need to be comfortable with a Linux command line.

![the app's main screen](../guides/pictures/app/bridge.jpg)

## What runs where

| Where | What it does | Folder |
| --- | --- | --- |
| Pico, in the base | turns the motor, reads the home sensor, switches the lamps, stops on a fault | `V2-pico-update-09` |
| Pi Zero 2 W, in the head | talks to the Pico, runs the camera, serves the tablet | `V2-tablet-ui-00/host`, `V2-simulator-00/pi`, `V2-firmware-01`, `V2-camera-01` |
| Android tablet | RD01 Co-pilot, the app | `V2-tablet-app-00`, screens in `V2-tablet-ui-00/public` |
| Android phone, optional | sends its GPS position to a tablet that has none | `V2-phone-gps-00` |
| Any computer, optional | simulates the droid, so you can try things without hardware | `V2-simulator-00` |
| Bench, once | calibrates the head | `V2-commission-home-04-owner` |

The folder names are odd because they are the names we work with. Keep them, and keep the folders next to each other: the code finds its neighbors by name.

## Tested or not

- **Running on our droid:** head motion and homing, camera with object boxes, the app with voice, maps and the vehicle screens.
- **Not tried on hardware yet:** the Sentry knock sensor, the automatic restart after a fault (it is off), and holding a look while the turn signal is on.
- **Pico release:** our Pico has had several updates since the ready-made file here. We have not checked that this source matches its latest release exactly.
- **Car data is a guess.** The app reads the car's Bluetooth plug, but we have not confirmed what each value means. It cannot turn the real head by itself from car data.
- **Heat:** the Pico refuses to turn the head when its chip is above 40 °C. Ours passed that on a sunny December morning. We are working on it.

## Tablet

1. Android 9 or newer. Get `RD01-Copilot.apk` from the [releases page](https://github.com/MoonlightByte/RD-01-Roof-Droid/releases) if it is listed there, or build it (see `V2-tablet-app-00/README.md`).
2. Join the droid's Wi-Fi, open the app, and enter the droid's address and the pairing token from the Pi.

The app needs no internet and no account. Speech is understood on the tablet itself. The offline maps cover Southern California only.

## Pi Zero 2 W

1. Raspberry Pi OS Lite, 64-bit. Turn on the serial port (`/dev/serial0`) and turn off the login console on it.
2. Unpack Node 20.13 or newer into `~/node`.
3. Copy the folders `V2-firmware-01`, `V2-simulator-00`, `V2-tablet-ui-00` and `V2-camera-01` into `~/rd01/`.
4. Install the AI Camera software (`sudo apt install imx500-all`), then build our camera program: `V2-camera-01/README.md`.
5. Build the video encoder in `~/rd01/V2-simulator-00/pi`:
   `g++ -std=c++17 -O2 -Wall -Wextra -Werror continuous.cpp -o rd01-encoder`
6. Make a pairing token in `~/rd01/V2-simulator-00`:
   `mkdir -p state && (umask 077; openssl rand -hex 24 > state/token)`
   This is the only password the tablet needs. Do not share it or put it on GitHub.
7. Copy `rd01.service` and `rd01-camera.service` from `V2-simulator-00/pi` to `~/.config/systemd/user/`. In `rd01.service`, replace `PI_ADDRESS` with the Pi's address.
8. Add these settings files next to them:

   | File | Goes to |
   | --- | --- |
   | `V2-tablet-ui-00/host/monitor.conf` | `rd01.service.d/monitor.conf` |
   | `V2-tablet-ui-00/host/companion.conf` | `rd01.service.d/zz-companion.conf`, only when the head may move |
   | `V2-simulator-00/pi/live-camera.conf` | `rd01-camera.service.d/live-camera.conf` |

   Both services also need `RD01_AVC_TRIAL=1` and `RD01_AVC_ENCODER=` with the full path of `rd01-encoder`.
9. `loginctl enable-linger`, then `systemctl --user enable --now rd01 rd01-camera`.
10. Let the Pi open its own Wi-Fi network with NetworkManager. Its usual address is then `10.42.0.1`, which is what the app expects.

Without `zz-companion.conf` the droid shows everything and moves nothing. Start that way.

**With it, the head turns on its own to find its home position every time the power comes on.** Keep fingers, wires and tools clear.

## Pico

See [V2-pico-update-09/README.md](V2-pico-update-09/README.md). Read the warning about the power order first.

A new Pico does not know where the front is and will not turn on its own. `V2-commission-home-04-owner` is the bench tool we calibrated ours with. The numbers in it belong to our droid; do not load them into yours.

## Try it without a droid

On any computer with Node 20.13 or newer, in `V2-simulator-00`:

```
npm install
npm start
```

Then open http://localhost:8760/sim/. It shows the tablet screens next to a simulated droid.

Tests, in `V2-tablet-ui-00`: `node --test test/*.test.mjs`

## What we left out

Our build diaries, measurements, drive recordings and signing keys. Some comments in the code mention them.

## Made by others

| What | From | License |
| --- | --- | --- |
| Map data (`socal-*.bin`, `riverside.mjs`) | [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via Geofabrik | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| Terrain (`socal-height.bin`, `relief.webp`) | [Mapzen terrain tiles and their sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) | see link |
| Speech recognition, downloaded when you build | [Vosk](https://alphacephei.com/vosk/) and its small English model | Apache 2.0 |
| JNA, downloaded when you build | [java-native-access](https://github.com/java-native-access/jna) | Apache 2.0 or LGPL 2.1 |
| Signature code | [Monocypher](https://monocypher.org/) | BSD-2-Clause or CC0 |
| BME280 driver | Bosch Sensortec | BSD-3-Clause |
| RP2040 boot ROM | Raspberry Pi | BSD-3-Clause |
| Car picture (`vehicle.webp`) | our render of [BMW i3 by designstation97](https://cults3d.com/en/3d-model/various/bmw-i3) | GPL-3.0, as listed by the seller |

Everything else here has the same license as the rest of the project: [LICENSE.md](../LICENSE.md).
