# Wiring and soldering

## Three rules that protect the parts

1. **Main power before USB.** Once the motor driver is on the board: main power on first, then the Pico's USB cable. USB out before main power goes off.
2. **The lights' negative wire never touches ground.** It goes back through the slip ring to the board, which switches it.
3. **Pin 1 of socket J6 stays empty.** It carries 5 V and nothing uses it.

And always: **unplug the charger before you plug or unplug anything on the board.**

## What does what

| Part | Where | Job |
|---|---|---|
| USB-C power board (Adafruit 5807) | under the rear shell half | asks the charger for 20 V |
| Circuit board (carrier-06a) | on the deck, front half | fuse, 12 V and 5 V, Pico, motor driver, light switch |
| Motor | center of the deck | turns the head |
| Home sensor and magnet | post on the deck, magnet on the head | finds the home position once per turn |
| Motion sensor (Adafruit 2809) | on the deck, rear half | wired in, not used by the software yet |
| Slip ring (Adafruit 1195) | top of the tube | carries power and data into the turning head |
| Head regulator (Traco TSR 3-2450N) | in the head | 12 V to 5 V for the Pi |
| Pi Zero 2 W and AI Camera | in the head | camera picture and control |

The charger must offer **20 V, 60 W or more**. With a weaker one the board stays off by design.

---

## Part A. Tools

Soldering iron with a fine tip, flux, thin solder (0.5 mm), tweezers, solder wick, magnifier, multimeter, side cutters. A crimp tool only if you do not buy ready-crimped wires.

## Part B. Solder the circuit board

Every part's name is printed on the board. Keep [`assembly.pdf`](../circuit-board/assembly.pdf) open: it shows each part's place and direction. Work from the lowest parts to the tallest.

### B1. Small parts

| Order | Name | Part | Direction |
|---:|---|---|---|
| 1 | U6 | TPS3760, 14 legs | see picture. The hardest joint on the board, so do it first |
| 2 | R1, R10, R14, R15 | 1 k | any |
| 2 | R2, R6, R9 | 10 k | any |
| 2 | R5 | 100 ohm | any |
| 2 | R7, R8 | 4.7 k | any |
| 2 | R11 | 100 k, 0.1 % | any |
| 2 | R12 | 4.99 k, 0.1 % | any |
| 2 | R13 | **732 ohm**, not 732 k | any. It sets the 12 V, so measure it after soldering |
| 3 | C3, C6 | 10 nF | any |
| 3 | C4, C5 | 100 nF | any |
| 3 | C9 | 4.7 uF | any |
| 4 | D1 | SMBJ20A | band to pad 1, the fuse side |
| 4 | D2, D3 | ESD321 | **the mark goes to ground, pad 1.** This is the opposite of the usual habit. A reversed D3 shorts the 3.3 V |
| 4 | D4 | PMEG2010ER | band to pad 1, toward the Pico |
| 4 | Q1 | SI2300DS | fits one way only |
| 5 | J7 | GH 3-pin socket | |

There is no R3, R4 or C10.

![U6 direction](pictures/u6-direction.png)

### B2. Can capacitors

C7 and C8 (100 uF), C11 (47 uF), C_VM (100 uF hybrid, beside the driver). The board has a + at each positive pad. The black bar on the can is the negative side.

### B3. Parts with legs

| Name | Part | Note |
|---|---|---|
| F1 | fuse holder, 5 A mini blade fuse | |
| J2, J5 | XH sockets, 4 pins | as printed on the board |
| J6 | XH socket, 8 pins | as printed on the board |
| C1, C2 | 470 uF, 35 V | stripe to the ground pad; at most 18 mm tall |
| J1 | power input | on our droid the two wires are soldered straight into the holes, with a printed grip. Leave it for part C |

Trim all legs under the board to **1 mm or less**.

### B4. Check, nothing powered

1. R13 reads 732 ohm.
2. No short between: J1 pins 1 and 2; J6 pins 2 and 3; J6 pins 1 and 3; J7 pins 1 and 2. A reading that climbs is only the capacitors filling.
3. No solder bridges at U6. Clean off the flux.

### B5. Pico (U1), then the regulators

**Load the Pico's software before you solder U3.** With U3 in place an ordinary USB plug does not go into the Pico.

1. Lay Kapton tape on the board under the whole Pico, clear of the 40 holes.
2. The Pico lies flat on the board without sockets. Take the plastic spacer off two rows of 20 pins, pass the bare pins through Pico and board, solder top and bottom, trim.
3. U2, TI PTN78060WAH: pin 1 at the marked corner. Leave 0.5 mm of air under it.
4. U3, Recom R-78K5.0-1.0: pin 1 at the mark.

### B6. First power

Fuse in. **Motor driver not fitted yet.** 20 V on J1 from the power board (part C). Expect:

| Measure | Expect |
|---|---|
| J6 pin 2 to pin 3 | 12.0 V |
| J6 pin 1 to pin 3 | about 5 V |
| J7 pin 1 to pin 2 | 3.3 V |

### B7. Motor driver (U4)

Charger and USB unplugged. Wait until the 12 V is gone.

![motor driver](pictures/motor-driver.png)

1. **Close one solder jumper on the board before the driver goes on:** JP_B for the Trinamic SilentStepStick. (JP_A is for a BigTreeTech V1.3.) Never both.
2. On the SilentStepStick bridge its own jumper: middle pad to the pad on the EN side.
3. The driver goes on **chip side down**, printed names up. Keep the black plastic spacer of the pin strips under it. No sockets, no heatsink. Trim the pins to 1 mm.
4. Pin EN goes into the hole at the triangle.
5. Check with the meter before any power:

| Driver pin | Other probe | Result |
|---|---|---|
| EN | R2, right pad | beep |
| MS1, MS2 | D1, right pad | beep |
| 4th pin from EN | R1, right pad | no beep |
| 5th pin from EN | R1, right pad | beep |
| STEP | Pico, left row, 4th pin from the USB end | beep |
| DIR | Pico, left row, 5th pin from the USB end | beep |
| VM | C7, positive tab | beep |
| both GND | D1, right pad | beep |
| M2B, M2A, M1A, M1B | J2, pins 2, 1, 3, 4 from the left | beep |
| VIO | J7, left pin | beep |

No beep between: C7 positive and D1 right pad; J7 left and D1 right pad; C7 positive and J7 left; any two neighboring driver pins except MS1 and MS2.

**Take your time with these joints.** Our droid has a motor-driver fault that comes and goes. We have not found the cause; a weak joint or a loose plug contact is the first suspect.

### B8. Coating

After testing, conformal coating on both sides. Keep it out of the sockets, the fuse holder, the Pico's USB socket and button, and the driver's adjuster.

---

## Part C. USB-C power board

![jumpers](pictures/usb-c-jumpers.png)

1. **5V jumper:** cut. The other voltage jumpers stay open. The board now asks for 20 V.
2. **1A jumper:** cut. **2A jumper:** soldered closed. Never leave both open.
3. Solder two 22 AWG wires to its output. On our droid they pass through the shell first ([ASSEMBLY.md, step 8](ASSEMBLY.md#8-power-board-into-the-rear-shell-half)).
4. A plug pair in these wires lets the shell come off. The half with the hidden (female) contacts belongs on the power board's side, because it is live whenever the charger is on.
5. Check: 20 V at the plug, plus and minus the right way round.
6. Solder the wires on the circuit board side into J1: pin 1 is +20 V, pin 2 is ground. The printed grip holds them.

![grip for the power wires](pictures/power-wire-grip.png)

Slide `J1_EDGE_SHOE_P2` onto the board's edge beside the pads, lay a wire in each groove, put `J1_PRESS_BAR_P2` on top with two M2 x 6. Do not crush the wires.

---

## Part D. Wires in the base

The wires run in the deck's cable channel, through the tunnel and under the board, then out past the board's **outer** edge and back over the top to their plugs. The tunnel is 3.5 mm high, so **thread the wires first and fit the plugs afterward.** Put the wires in a sleeve and tape over the J6 joints under the board. Keep everything clear of the motor gear and the turning neck.

| Plug | Pin | Goes to |
|---|---:|---|
| **J2**, XH 4 | 1, 2 | motor coil A: black, green |
| | 3, 4 | motor coil B: red, blue |
| **J7**, GH 3 | 1 | home sensor, 3.3 V |
| | 2 | home sensor, ground |
| | 3 | home sensor, signal |
| **J5**, XH 4 | 1 to 4 | motion sensor Vin, GND, SDA, SCL; about 250 mm long |
| **J6**, XH 8 | | slip ring, see below |

**J2 and J5 are the same socket. Mark both plugs and both sockets with color.** The motion sensor's plug in J2 would get motor voltage.

Check the motor's coils with the meter: two wires that show about 3 ohms between them are one coil.

### Slip ring

![slip-ring wires](pictures/slip-ring-wires.png)

One MF-R160 fuse goes in each of the two 12 V wires, beside J6, not under the board. Put heat shrink on its legs only, not round its body. SP12 and SP0 are the names of the two wire joints in the head.

### Home sensor

![soldering the home sensor](pictures/home-sensor-solder.png)

![sensor on its post](pictures/home-sensor-seat.png)

Its printed face looks at the magnet on the head. **The gap has to be very small.** On our droid the sensor did not see the magnet until we warmed the printed post and bent it closer. Set it as close as it goes without touching, tighten, and turn the head one full turn by hand to check. Use one magnet only.

---

## Part E. Wires in the head

Small plugs between the slip ring and the parts let you take the Pi, the regulator and the dome out again. This is how ours is wired:

![head wiring](pictures/head-plugs.png)

- **Two wire joints:** 12 V and ground. Each is soldered, covered with heat shrink and held in its printed holder on the bar.
- **Head regulator:** 47 uF across pins 1 and 2 with plus to pin 1, and 10 uF across pins 2 and 3. Tape over the two bracket screws underneath. A cable tie holds it.

![head regulator](pictures/head-regulator.png)

- **Pi Zero 2 W:** no pin header. Four wires go straight into the outer row of holes. It is powered through these holes, not through USB. The Pi in this picture is fed by single wires; with a plug, use the plug's own colors.

![Pi wiring](pictures/pi-wiring.png)

- **Lights:** both plus wires to the 12 V joint, both minus wires to the slip ring's blue wire. Check with the meter whether the metal body is connected to either wire. If it is, insulate it.
- **Unused slip-ring wires:** cut to 40 mm, cap each end, tie them down.
- No wire may pull on the slip ring or reach the motor, the gears or the fixed tube.

Coat the Pi after testing, but not the card slot, the sockets or anything on the camera.

---

## Part F. Before every power-up

Charger unplugged. Turn the head slowly through a full turn with the meter on beep. It must stay silent between:

- 12 V (J6 pin 2) and ground
- 12 V and the metal tube, and ground and the metal tube
- the lights' return wire (J6 pin 6) and ground

## Part G. First test

With the shell off:

1. Voltages as in B6.
2. Camera picture.
3. Home position found, then the head turning both ways.
4. Lights on and off.
5. Let it run for a while and feel the 12 V regulator, the motor driver and the head regulator. Switch off if anything smells hot or the head loses power.

The slip-ring fuses hold 1.6 A and trip at 3.2 A. A short in the head can push more than the ring's 2 A through one wire before a fuse trips, so do not leave a new build running alone.
