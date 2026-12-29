# RD-01 Roof Droid

A 3D-printed camera droid that rides on the roof of a BMW i3. Its head turns all the way around, and a camera behind its eye sends a live picture to a tablet inside the car.

![the finished droid on the bench](guides/pictures/real-droid.jpg)

| | |
|---|---|
| **Size** | about 280 mm (11 in) across and 115 mm (4.5 in) tall, plus the roof mount |
| **Plastic** | ASA, printed on a Bambu Lab P1S |
| **Brains** | Raspberry Pi Pico in the base, Raspberry Pi Zero 2 W and AI Camera in the head |
| **Turning** | stepper motor and gears; a slip ring lets the head spin without twisting its wires |
| **Power** | one USB-C cable, 20 V |
| **Mount** | four magnets on steel discs taped to the roof |

## Status

**This is the droid that was printed, built and mounted on a car in December 2026.** Everything in this repository belongs to that one version, called **Mark 1**.

- Checked on the bench and on a parked car.
- **Not tested:** driving, heavy rain, and how hard the roof mount can be pulled.
- **Known fault:** our motor driver drops out now and then. The cause has not been found.
- **Software:** it is all here, but setting it up takes Linux command-line work. We have only done it on our own droid. See [`software`](software).
- **Heat:** the head stops turning when the controller in the base passes 40 °C. Ours reached that on a sunny December morning.

**Mark 2 is in development.** It is a new set of printed parts with more room between them, better drainage and a twist lock for the roof. It has not been built or tested, so it is not in this repository.

## Drawing and real thing

![left: 3D render, right: the real droid](guides/pictures/render-and-real.jpg)

![left: 3D render on the car, right: the real droid on the car](guides/pictures/film-car-and-real-roof.jpg)

The black ring under the droid in the first drawing is film decoration. It is not part of this build.

## The app

RD01 Co-pilot runs on an Android tablet in the car. It needs no internet and no account: maps, speech and camera all work on the droid's own Wi-Fi.

| | |
|---|---|
| ![main screen](guides/pictures/app/bridge.jpg) **Bridge:** camera, what the droid sees, talk to it | ![map of Southern California](guides/pictures/app/maps.jpg) **Maps:** offline, Southern California only |
| ![head screen](guides/pictures/app/head.jpg) **Head:** turn it left, front, right or rear | ![vision screen](guides/pictures/app/vision.jpg) **Vision:** objects found by the camera |
| ![vehicle screen](guides/pictures/app/vehicle.jpg) **Vehicle:** battery, range and doors | ![telemetry screen](guides/pictures/app/live.jpg) **Telemetry:** speed and steering |
| ![power screen](guides/pictures/app/power.jpg) **Power:** the car's batteries | ![sightline screen](guides/pictures/app/sight.jpg) **Sightline:** where the camera would look in a turn |
| ![health screen](guides/pictures/app/health.jpg) **Health:** temperatures and faults | ![circuit check screen](guides/pictures/app/circuit.jpg) **Circuit check:** shows where a fault sits |

*These are the real app screens with made-up data. The camera picture in them is a 3D render.*

## What is here

| Folder | What is in it |
|---|---|
| [`software`](software) | the code for the Pico, the Pi and the Android app |
| [`print`](print) | 57 files to print, sorted by where they go |
| [`circuit-board`](circuit-board) | order files, parts list, circuit diagram, KiCad design |
| [`guides/SHOPPING.md`](guides/SHOPPING.md) | everything to buy, with every screw |
| [`guides/ASSEMBLY.md`](guides/ASSEMBLY.md) | how it goes together, step by step |
| [`guides/WIRING.md`](guides/WIRING.md) | soldering the board and wiring the droid |

## How to build one

1. Read both guides once, so you know what is coming.
2. Order the circuit board and the parts.
3. Print the parts. Start with the small ones, to see how your printer's holes and fits come out.
4. Solder and test the circuit board on the bench.
5. Load the software, build the base and the head, then test everything **with the shell still open**.
6. Close the shell and fit the dome.
7. Check the roof mount on your car before you glue or tape anything.

You need to be comfortable with small soldering: the finest part has legs 0.5 mm apart.

## What to print

One of each file. **ASA for everything except `M_WIPER_TPU_P3`, which is TPU.** The files already lie the way they should be printed.

### Settings

| Setting | Value |
|---|---|
| Nozzle | 0.4 mm |
| Layers | 0.12 mm for the outside parts and gears, 0.2 mm for the rest |
| Walls | 6 |
| Top and bottom | 1.6 mm thick |
| Infill | gyroid, 40 % for the two shell halves, the deck, the core, the hub and the dome; 100 % for all other droid parts |
| Brim | 8 mm on the large parts |

### 1. Outside

| File | What it is | Support |
|---|---|---|
| `29_Dome_shell_r14` | the dome | inside only; none on the eye glass seat or in the screw wells |
| `M_BASE_HALF_Q1Q2_ASA_r11_SEAT` | rear shell half. 280 mm long: turn it 45 degrees to fit a 256 mm bed | yes |
| `M_BASE_HALF_Q3Q4_ASA_r11` | front shell half, same size | yes |
| `BASE_DOWEL_DOME_PLUG_TREE_P2` | dowels, keys and dome plugs on one tree | no |
| `GLASS_KEEPER_RING_P1` | ring behind the eye glass | no |
| `M_CAP_1` to `M_CAP_4` | caps for the round holes under the shell | no |
| `USB_BOARD_SCREW_SET_P1` | spacers and buttons for the USB-C power board | no |

### 2. Roof mount, BMW i3 only

| File | What it is | Support |
|---|---|---|
| `ROOF_SEAT_I3_FRONT_LEFT_r7`, `_FRONT_RIGHT_r7`, `_REAR_LEFT_r7`, `_REAR_RIGHT_r7` | four pieces, glued into one ring | no |

### 3. Inside the base

| File | What it is | Support |
|---|---|---|
| `C2_DECK05_P9` | the deck that carries everything | under the outer band |
| `C2_CARRIER14_P2` | holds the center tube | tree |
| `C2_MOTOR_CRADLE_P2` | motor holder | tree |
| `C2_PINION18_D` | motor gear | no |
| `TUBE_COLLAR_PRINTED`, `C2_COLLAR_SHIM_0p2`, `C2_WEIGHT_SUPPORT6p5` | rings on the center tube | no |
| `C2_HALL_STALK_P2` | post for the home sensor. We had to bend ours closer to the magnet, see the wiring guide | no |
| `C2_CLAMP_FRONT_P2`, `C2_CLAMP_REAR_P2` | keep the head from lifting off | no |
| `C2_CABLE_LID_P2`, `C2_BOTTOM_COVER_M3` | covers | no |
| `MOTION_SENSOR_MOUNT_P1` | glued to the deck | no |
| `J1_EDGE_SHOE_P2`, `J1_PRESS_BAR_P2` | grip for the board's power wires | no |

### 4. Head

| File | What it is | Support |
|---|---|---|
| `C2_H_FULL` | the hub | under the flange |
| `C2_CORE_FLAT_P2` | the core, holds the bearings | only the ring inside the bore |
| `C2_INNER_SPACER7` | between the two bearings | no |
| `C2_GEAR121_P4` | ring gear | only under the one flat pocket, none on the teeth |
| `C2_GEAR_KEY_x3` | three keys for the gear | no |
| `A01_SLEEVE15_P4`, `A01_CAP16_P9` | center sleeve and its cap | no |
| `A01_STATOR_CAGE_TUBE42_P2`, `A01_ROTOR_DOG_P1` | hold the slip ring | no |
| `C2_SP_BAR_P1` | carries the two wire joints | no |
| `SP0_RECEIVER_P1`, `SP0_CAP_MINUS`, `SP0_CAP_PLUS` | ground joint | no |
| `SP12_RECEIVER_P1`, `SP12_CAP_MINUS`, `SP12_CAP_PLUS` | 12 V joint | a little |
| `HEAD_REG_BRACKET_TSR3` | holds the head's regulator | no |
| `24_Inclined_Pi_mount_P5` | holds the Pi Zero 2 W with its flat cooler | no |
| `25_Camera_mount` | holds the camera | yes |
| `CAMERA_SHROUD_P5` | light shield round the camera | no |
| `M_LEDGE_RING_P3`, `M_KEEPER_ASA` | rings between head and base | no |
| `M_WIPER_TPU_P3` | soft seal ring, **TPU** | no |

### 5. Build tools

Helpers for the build, not parts of the droid: `TUBE_CUT_DRILL_GUIDE`, `SHAFT_CUT_GUIDE`, `BEARING_DRIVER_INNER`, `BEARING_DRIVER_OUTER`, `BASE_LIP_FORMER`.

### 6. Tools to take the droid off the roof

Print these before you mount the droid. ASA, flat side down as saved, 0.2 mm layers, no support.

| File | What it is | Settings |
|---|---|---|
| `ROOF_WEDGE_SINGLE` | one wedge, used at one magnet after the other | 6 walls, 40 % infill, 3 mm brim |
| `ROOF_SPACERS_4` | four spacers that keep a lifted corner up | same |
| `ROOF_SLIP_SHEETS_2` | two thin sheets that protect the paint, one is a spare | 0.4 mm thick, no brim |

How to use them: [assembly guide, chapter 11](guides/ASSEMBLY.md#11-roof-mount-for-the-bmw-i3-only).

## What we learned

- **The roof magnets hold very well.** We could not twist the droid off by hand. The wedge and spacers above took it off, one magnet at a time.
- **Screw the magnets in while the glue is still wet.** One of our four magnets came out of its pocket when the droid came off. The other three stayed in.

- **Large ASA parts warp a little, and this version has tight fits.** The two shell halves did not meet exactly on center.
- **The dome touched the shell.** We trimmed some plastic and put washers under the dome.
- **Test the bearing fit first.** A 58.2 mm hole was snug on our printer.
- **One home magnet, not two.** Two stacked magnets hit the gear.
- **Test with the shell open.** The two halves are sealed with silicone, so opening it again is work.

## Safety

This is a hobby project, not a certified car part. A droid that comes off at speed can hurt someone. Check that roof equipment like this is legal where you live, test the mount yourself, and take the droid off if you are not sure. You build it and use it at your own risk.

## License

**Free to build, change and share, with credit. Not for sale.** [CC BY-NC-SA 4.0](LICENSE.md)

BMW and i3 are trademarks of BMW AG. This project has no connection to BMW.
