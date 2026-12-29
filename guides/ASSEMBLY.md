# Putting it together

Read this once from start to end before you begin, together with [WIRING.md](WIRING.md). The two go hand in hand. What to buy is in [SHOPPING.md](SHOPPING.md).

**Order of the whole build:** inserts and tube, deck, head on the bench, slip ring, head onto the tube, circuit board, clamp, wiring test, shell, dome, roof mount.

## Rules

- Screws into plastic or inserts: **snug, never tight**.
- Try every step dry first, without glue or silicone.
- Keep silicone out of the drain holes in the deck, the notches in the soft ring and the grooves under the shell. Water has to get out there.
- Test everything with the shell off. Closing it is a lot of work to undo.

## Tools

Soldering iron with tips for heat-set inserts, hex keys 1.5, 2.0, 2.5 (one long) and 3.0 mm, small Phillips driver, fine saw, files, drills 2.5, 3.0 and 4.3 mm, rubber mallet, calipers.

The five files in [`print/5-build-tools`](../print/5-build-tools) are helpers, not parts of the droid: a guide to cut and drill the tube, a guide to cut the motor shaft, two rings to press the bearings in, and a former to bring a warped shell half back into round.

---

## 1. Prepare the parts

1. Remove all brims and supports. Check that every screw hole is open.
2. Press in the heat-set inserts, square and flush.

| Insert | Where | Count |
|---|---|---:|
| M3 | deck rim, from below, for the shell | 12 |
| M3 | deck floor, for the motor holder | 4 |
| M3 | deck, the eight seats of the circuit board | 8 |
| M3 | shell halves, in the roof of each bow-tie pocket under the sole | 2 |
| M3 | hub flange, from above, left 1.0 to 1.5 mm proud; for the dome | 4 |
| M3 | top of the core, for the head brackets | 6 |
| M3 | sleeve | 3 |
| M3 | slip-ring cage | 2 |
| M4 | deck, four square pads | 4 |
| M2.5 | gear 3, home sensor post 2, wire-joint bar 2 | 7 |

3. **Tube:** slide `TUBE_CUT_DRILL_GUIDE` onto the clean end until it stops and tape it. Mark the cut and the notch. Drill the two 4.3 mm holes through the guide, one wall at a time. Take the guide off, cut the tube and file it to **95.0 mm**. File the notch at the cut end, 13 mm wide and 2 mm deep. The end with the two holes is the top.
4. **Motor shaft:** cut it from 21 to **12 mm** in `SHAFT_CUT_GUIDE`. Tape over the front bearing first so no filings get in.
5. Cut one M2 x 40 screw to 35 mm.
6. Run the two M3 x 6 countersunk screws once into their holes in the underside of the deck to cut the thread.

## 2. Deck

![parts on the deck, in order](pictures/base-parts.png)

1. **Collar** `TUBE_COLLAR_PRINTED` on the notched end of the tube, its lower face 2 mm from the end. One M3 x 16 and a nut. Tighten it again after a day.
2. **Tube into the deck** with the shim `C2_COLLAR_SHIM_0p2` under the collar. Turn the tube so its notch lines up with the cable channel.
3. **Tube support** `C2_CARRIER14_P2` over the tube onto the four pads: four M4 x 22 with wide washers. Do not use a longer screw.
4. **Motor** up into its holder `C2_MOTOR_CRADLE_P2` from below, two M3 x 5 thin-head screws from the top. Holder onto the deck with four M3 x 18.
5. **Motor gear** `C2_PINION18_D` on the shaft with the D end up, flat on flat. M3 x 5 set screw with thread locker.
6. **Home sensor post** `C2_HALL_STALK_P2`, with the sensor already glued on ([WIRING.md, part D](WIRING.md#part-d-wires-in-the-base)): two M2.5 x 6.
7. **Bearing support ring** `C2_WEIGHT_SUPPORT6p5` over the tube. The head rests on it.
8. **Motion sensor mount** `MOTION_SENSOR_MOUNT_P1`: glue it to the deck outside the ring wall, on the rear half, half way between the small raised pad and the notch at the car's right. Two M2 x 6 hold the sensor.

![where the motion sensor goes](pictures/motion-sensor-place.png)

![motion sensor on its mount](pictures/motion-sensor-mount.png)

9. The cable lid `C2_CABLE_LID_P2` goes on after the wires lie in the channel, on two dabs of silicone. The bottom cover can wait until the end.

![deck finished](pictures/base-assembled.png)

## 3. Slip ring, on the bench

Parts: `A01_STATOR_CAGE_TUBE42_P2`, `A01_ROTOR_DOG_P1`.

1. Before you solder anything to the slip ring, check that its bare wires pass through the cage and the drive piece.
2. Lower wires down through the cage. Push the ring's body into the collar until its rim sits on the ledge.
3. M2 nut into the slot of one ear, M2 x 16 from the other ear. Tighten by hand until the body cannot turn. Do not force it.
4. Upper wires through the drive piece, then clamp it on the turning end the same way. The ring must still turn freely.

**Do not put the cage into the tube yet.** The head does not pass over it.

## 4. Head, on the bench

1. **Bearings:** check that each driver touches only the metal ring of the bearing. Lower bearing into `C2_CORE_FLAT_P2` from below, spacer `C2_INNER_SPACER7`, upper bearing from above. Stop when the sound turns solid. Printers differ, so print a small 58.2 mm test ring first. If a bearing does not go in, fix the plastic, not the bearing.
2. **Home magnet:** one magnet with a small drop of glue in its pocket. Never stack two: they hit the motor gear.

![home magnet pocket](pictures/home-magnet.png)

3. **Core into the hub** `C2_H_FULL`: thirteen M2 x 40 with small washers from below, the short one at the front, nuts in the slots of the hub's neck. Thread locker on the threads and let it dry first. Run each nut to first contact, then back a tenth of a turn. Do not tighten.
4. **Gear** `C2_GEAR121_P4`: glue in the three keys. Lay the folded camera ribbon in the gear's front slot, then screw the gear on from below with three M2.5 x 8.
5. **Wire-joint bar** `C2_SP_BAR_P1`: inserts first, then glue its two pegs and the whole underside to the core. Let it cure for a day.
6. **Sleeve** `A01_SLEEVE15_P4` with three M3 x 8. Put the three M2 nuts for the cap into their slots first.
7. **Head fittings:**

| Part | Screws |
|---|---|
| Wire-joint holders `SP0_RECEIVER_P1`, `SP12_RECEIVER_P1` on the bar | one M2.5 x 12 each; their caps two M2 x 6 each |
| Camera mount `25_Camera_mount` | two M3 x 8 |
| Regulator bracket `HEAD_REG_BRACKET_TSR3` | two M3 x 8, before the regulator goes in |
| Pi mount `24_Inclined_Pi_mount_P5` | two M3 x 6 button heads, before the Pi goes on. Lay the Pi's wires on the deck first. Hold the mount 6 mm outward and 6 mm up, move it in, then lower it over the wires. It must sit flat without force |
| Pi Zero 2 W with cooler | four M2.5 x 10 through the cooler and the board |
| Camera | four M2 x 6. Set the focus now |

8. **Camera ribbon:** fold it by hand. Nothing may pull on its plugs, and it must not rub when the head turns. We found no printed guide that worked, so there is none here.

## 5. Seal rings on the hub

From the lower end, in this order: `M_KEEPER_ASA`, `M_WIPER_TPU_P3` (the soft one), `M_LEDGE_RING_P3`. Work the last one over the rim by hand like a tire. All three then hang under the top flange.

![seal rings and clamp](pictures/seal-rings.png)

Six M2 x 5 countersunk screws hold the keeper. The picture shows nuts, but they are not needed: the screws hold in the plastic. A small dab of silicone goes under each head, none on the soft ring.

## 6. Head onto the tube

1. Take the sleeve off again.
2. Lower the head onto the tube until the lower bearing rests on its support ring. The motor gear slides into the ring gear.
3. Slip-ring wires down the tube and out through the notch into the cable channel. Cage into the top of the tube, two M3 x 6 button heads through the tube's holes.
4. Sleeve back on, then the cap `A01_CAP16_P9`: lay the slip ring's upper wires in the cap's open pocket, the drive piece goes into the cap's slots. Three M2 x 6.
5. Turn the head by hand through a full turn. It must run freely.

## 7. Circuit board and clamp

1. Set the board down on its eight seats. No wire may lie across a seat. Plug in J6, J2, J5 and J7.
2. Eight M3 x 6 button heads, snug.
3. Lift the seal rings. The rear clamp half `C2_CLAMP_REAR_P2` slides in from the back.
4. The front half `C2_CLAMP_FRONT_P2` does not go straight in over the board. Set it on the deck wall at the side, clear of the tall parts, and turn it round along the wall.
5. Two M3 x 20 with nuts. The clamp is what keeps the head from lifting off: pull up on the head by hand and check that it does not spread.

**Now test everything:** head turning, home position, camera, lights. See [WIRING.md, part G](WIRING.md#part-g-first-test).

## 8. Power board into the rear shell half

The rear half is `M_BASE_HALF_Q1Q2_ASA_r11_SEAT`. It lies upside down on the bench.

![USB-C power board](pictures/usb-board-mount.png)

1. Set and test the power board first ([WIRING.md, part C](WIRING.md#part-c-usb-c-power-board)).
2. Feed the two bare wires through the two small holes, then solder them to the board. A plug does not fit through.
3. Plug the USB-C cable into the board now. It cannot be plugged in later.
4. A 1.4 mm spacer on each post, then the board with its flat side up, then a button and an M2 x 6 countersunk screw on each hole. Spacers and buttons are on `USB_BOARD_SCREW_SET_P1`.
5. Test for 20 V again. Then a bead of neutral silicone round each wire where it passes the shell, and a thin skin over the solder joints and chips. None in the USB socket. Do not fill the pocket, it has to drain.

## 9. Close the shell

**Never join the two halves off the droid. Joined, they no longer pass over the deck.** The four dowels, two bow-tie keys and four dome plugs come on one print, `BASE_DOWEL_DOME_PLUG_TREE_P2`.

1. Dry run of everything below. Glue the dowels into one half only.
2. Four caps `M_CAP_1` to `M_CAP_4` over the round holes, from **inside**, on a line of silicone, straight edge toward the middle. Leave the narrow gap at that edge open.

![caps](pictures/well-caps.png)

3. Silicone on the ledge inside the rear half, all round against the wall. Slide the half on flat, with the edge of the seal ring going into its groove.
4. Join the power plug and lay it flat on the deck, clear of the turning head.

![closing the shell](pictures/closing-the-shell.png)

5. Silicone on the ledge of the front half `M_BASE_HALF_Q3Q4_ASA_r11` and on both seams from lip to sole. Push a 10 mm piece of ASA filament half way into the small hole in the lip at each seam. Slide the front half on.
6. From below: the two bow-tie keys with a dab of silicone and an M3 x 6 button head each, the four diagonal M3 x 6 button heads, then the bottom cover with two M3 x 6 countersunk and silicone round its rim.

![screws underneath](pictures/bottom-screws.png)

On our droid the two halves did not meet exactly on center, because large ASA parts warp a little. `BASE_LIP_FORMER` helps to bring a half back into round.

## 10. Dome

1. **Glass:** from inside the dome, on a line of clear neutral silicone all round the ledge. Press gently until silicone shows all round.
2. When it has set, glue `GLASS_KEEPER_RING_P1` behind the glass with its thick part at the top.

![ring behind the glass](pictures/glass-ring.png)

3. **Lights:** a little silicone under each head, through the dome from outside, two nuts inside. Leave a drip loop in the wires.
4. **Camera shroud** `CAMERA_SHROUD_P5`: slide it back over the lens from the front, held slightly high, then let it down so the hooks drop behind the front wall. Mark the two holes, take it off, drill 2.5 mm through the 3 mm wall only (the gear is close behind). Shroud back on, two M3 x 6 button heads.
5. Dome on last. Four M3 x 10 from above through its pockets into the hub, then the four plugs, each with a thin ring of silicone.
6. Turn the head by hand. If the dome touches the shell, trim the high spot and put washers under the dome. Ours needed both.

## 11. Roof mount, for the BMW i3 only

Its shape follows a roof curve estimated from photos. **Check it on your car before you glue anything.**

![roof mount from below](pictures/roof-mount.png)

1. Glue the four `ROOF_SEAT_I3_..._r7` pieces into one ring on a flat surface. The keys go straight down into their pockets.
2. Drill one 3.5 mm hole in the middle of each magnet pocket's ceiling, square to it: right through in the two front pieces, 10 mm deep in the two rear pieces.
   Glue one magnet into each pocket, countersunk side out, no glue on its face. **While the glue is still wet**, put one M4 x 10 countersunk screw through the magnet into the hole, snug only, so that the glue hardens round the screw as well. Never use a longer screw: in the front pieces it would come out on top. The screw head has to sit below the magnet's face. Let it cure fully.
   We advise the screws because one of our four magnets came out of its pocket when we took the droid off.
3. Eight M3 x 18 from below through the mount and the shell into the deck. The USB cable lies in its groove and leaves at the rear.
4. Steel discs on the magnets, tape on the discs, liners still on. Set the droid on the roof. No plastic may touch the paint: only the four discs carry it.
5. The mount has slots for a 16 degree turn, front toward the car's left. Check that it can turn that far without touching the antenna fin or the sunroof. The front tip of the fin has to be at least 167 mm behind the center of the droid. Mark the place.
6. Clean the paint as the tape maker says. Liners off, set the droid down on its marks. The tape needs firm pressure and **72 hours** at 10 °C (50 °F) or more to reach full strength.
7. **Lock:** M3 x 18 into the hole just in front of the front-left magnet, snug.

### Taking it off

The mount was drawn to come off with a 16 degree turn. **On our car the magnets held too well for that.** What worked is one wedge, one magnet at a time. Print the three files in [`print/6-roof-removal-tools`](../print/6-roof-removal-tools) before you need them.

![taking the droid off with a wedge](pictures/roof-removal.png)

1. Unplug the cable and take the lock screw out. Close the sunroof. Work on a cool roof. Wipe the roof and the sheets clean: grit scratches paint.
2. Check the gap: two bank cards on top of each other (1.5 mm) have to slide under the ring beside a magnet. If they do not, do not force the wedge in.
3. Push a slip sheet under the ring at the first magnet, its slot round the steel disc. Tape its outer end to the roof. Rub candle wax on the slope of the wedge, not on the side that touches the sheet.
4. Push the wedge in on top of the sheet, one leg on each side of the disc, a little at a time, until the corner comes up. Stop if the roof skin moves with it.
5. Put a spacer between the wedge's legs, the end marked 3 first, until its grip touches the ring. Pull the wedge out. The corner stays up.
6. Go on to the **next** magnet in a circle, never to the opposite one.
7. With all four corners on spacers, lift the droid straight up and well away from the discs. If it still holds, go round once more with the ends marked 4.

Keep your fingers out from under the ring the whole time. If a magnet stays behind on its disc, slide it off sideways and glue and screw it back into its pocket.

**To put it back:** both holes empty. Set it down turned 16 degrees, turn it clockwise until it stops, then the lock screw.
