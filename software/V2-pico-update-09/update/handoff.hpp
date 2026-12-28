#pragma once
#include "hardware/structs/watchdog.h"
#include "hardware/sync.h"
#include "hardware/uart.h"
#include "hardware/watchdog.h"
#include "pico/stdlib.h"
#include "wire.hpp"

namespace rd {
// Scratch 4..7 belong to the ROM/SDK. A one-use trial token lives only in
// scratch 0..3. Consuming it precedes startup checks, which may themselves
// reset.
constexpr uint32_t enter = 0x52445531, trial = 0x52445532, commit = 0x52445533,
                   normal = 0x52445534;
struct Ticket {
  uint32_t kind, nonce, build, bank;
  bool valid(uint32_t mode) const {
    return kind == mode && bank < 2 && nonce && build;
  }
};
inline void clear() {
  watchdog_hw->scratch[0] = 0;
  __dmb();
}
inline Ticket take() {
  auto s = watchdog_hw->scratch;
  Ticket t{s[0], s[1], s[2], s[3]};
  clear();
  return t;
}
inline void issue(Ticket t) {
  auto s = watchdog_hw->scratch;
  clear();
  s[1] = t.nonce;
  s[2] = t.build;
  s[3] = t.bank;
  __dmb();
  s[0] = t.kind;
  __dmb();
}
[[noreturn]] inline void reset(Ticket t = {}) {
  save_and_disable_interrupts();
  issue(t);
  watchdog_reboot(0, 0, 5);
  while (true)
    tight_loop_contents();
}
inline void send(const Frame &r) {
  char line[64];
  reply(line, r);
  uart_putc_raw(uart0, '\n');
  uart_write_blocking(uart0, reinterpret_cast<const uint8_t *>(line),
                      std::strlen(line));
  uart_tx_wait_blocking(uart0);
}
} // namespace rd
