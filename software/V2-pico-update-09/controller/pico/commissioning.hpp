#pragma once
namespace installation {
// Runtime commissioning loads only the versioned CRC/commit-checked flash journal.
// An erased device has no calibration and cannot energize motion outputs.
constexpr bool bme_present=false;
constexpr unsigned bme_address=0x77;
}
