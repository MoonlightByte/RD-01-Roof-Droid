# Pico firmware

This runs on the Raspberry Pi Pico in the base. After the first installation over USB, the Pi can update the Pico through the slip ring, so the shell stays closed.

| Folder | What is in it |
| --- | --- |
| `controller` | the motion program and its tests |
| `update` | the small loader that checks and starts it |
| `station` | the Pi's half of an update |
| `tools`, `build.sh` | build and sign |
| `artifacts/first-install-1.uf2` | the ready-made first installation we used |

## Power order: read this first

**With the motor driver plugged in, turn the 20 V supply on before you connect USB, and unplug USB before you turn the supply off.** USB alone can damage the driver. The easiest way is to load the Pico before you fit the driver.

## First installation

1. Supply off, USB unplugged. Hold the white BOOTSEL button on the Pico, turn the supply on, let go after three seconds.
2. Connect USB. The Pico appears as a drive. Copy the `.uf2` file onto it.
3. The Pico restarts. Unplug USB while the supply is still on.

Nothing should move. A new Pico reports that it is not calibrated.

## Make your own key

`first-install-1.uf2` only accepts updates signed with our key, which we do not share. It is fine for trying things out. To update your Pico through the slip ring later, build your own first installation with your own key:

```
export RD_OUT="$(mktemp -d)"
export RD_SIGNING_KEY="$HOME/rd01-key.ed25519"
python3 -B tools/key.py init "$RD_SIGNING_KEY" "$RD_OUT"
bash tools/pair.sh
```

Keep the key safe and off the Pi, the tablet and GitHub. If you lose it, the next update needs USB again. Replace `station/public.hex` with your own public key.

You need Linux, CMake, Python 3 with `cryptography` 40 or newer, GCC, Arm GNU Toolchain 14.3 and Pico SDK 2.3.1. Set `PICO_SDK_PATH` and `PICO_TOOLCHAIN_PATH`.

## Update through the slip ring

Head still, car parked, on the Pi, in the folder with `update.py`, `public.hex` and your `.rdu` file:

```
python3 update.py yours.rdu
python3 update.py yours.rdu --install NUMBER --parked
```

The first line only checks the file. `NUMBER` is the release number inside it, and it must be higher than the one on the Pico. If the new program does not run properly, the Pico goes back to the old one.
