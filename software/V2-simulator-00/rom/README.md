# RP2040 boot ROM image

`b2.bin` is the 16 KiB boot ROM of RP2040 silicon revision B2, extracted from the loadable segment of
`b2.elf` published by Raspberry Pi at
https://github.com/raspberrypi/pico-bootrom-rp2040/releases/tag/b2 (BSD-3-Clause, © Raspberry Pi (Trading) Ltd).

sha256 `9c19b46f068c21f90d200c514faad4a0d5cecfc978f155b8c9d25cb6bc2efd81`

The emulated Pico starts at this ROM's reset vector, exactly as the chip does. The ROM then loads the
second-stage loader from flash and later provides the flash erase/program and floating-point routines
that the firmware calls.
