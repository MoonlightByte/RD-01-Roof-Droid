# Circuit board: carrier-06a

This is the board in the droid that was built. You order it bare and solder the parts on yourself ([WIRING.md](../guides/WIRING.md)).

![board, top side](board-top.png)

| File | What it is |
|---|---|
| [`RD01-carrier-06a-gerbers.zip`](RD01-carrier-06a-gerbers.zip) | upload this to a board maker |
| [`parts-list.csv`](parts-list.csv) | every part on the board and the regulator in the head |
| [`schematic.pdf`](schematic.pdf) | circuit diagram |
| [`assembly.pdf`](assembly.pdf) | where each part goes |
| [`kicad/`](kicad) | design files, KiCad 10 |

## Order settings

| Setting | Value |
|---|---|
| Material | FR-4 |
| Layers | 2 |
| Size | 236 x 118 mm |
| Thickness | 1.6 mm |
| Copper | 1 oz |
| Finish | lead-free HASL |
| Smallest track and gap | 0.20 / 0.20 mm |
| Smallest hole | 0.30 mm |
| Shape | half ring, routed outline, one board per piece |

## Known weak points

- **USB access:** the regulator U3 stands in front of the Pico's USB socket. Load the Pico before you solder U3.
- **J2 and J5 are the same socket.** Mark them, or the motion sensor can end up on motor voltage.
- **The motor driver's jumpers end up under the driver.** Set them first.
- **Below 0 °C (32 °F)** the capacitors at the 12 V regulator are outside the regulator maker's advice.

A new version of this board is in development.
