#include "engine.hpp"
#include "handoff.hpp"
#include "hardware/flash.h"
#include "hardware/structs/nvic.h"
#include "hardware/structs/scb.h"
#include "hardware/structs/systick.h"
#include "pico/rand.h"
#include "pins.hpp"
#include "release_key.hpp"
using namespace rd;

namespace {
struct Flash {
  const uint8_t *read(uint32_t off) const {
    return reinterpret_cast<const uint8_t *>(base + off);
  }
  // Neither caller-supplied addresses nor writes to the running bank are
  // allowed.
  int writable = -1;
  bool allowed(uint32_t off) const {
    if (writable < 0 || writable > 1)
      return false;
    auto b = unsigned(writable);
    return (off >= start[b] && off < start[b] + size + sector) ||
           (off >= records[b] && off < records[b] + sector);
  }
  bool erase(uint32_t off) const {
    if (!allowed(off) || off % sector)
      return false;
    watchdog_update();
    auto irq = save_and_disable_interrupts();
    flash_range_erase(off, sector);
    restore_interrupts(irq);
    for (unsigned i = 0; i < sector; ++i)
      if (read(off)[i] != 255)
        return false;
    return true;
  }
  bool write(uint32_t off, const Bytes &bytes) const {
    if (!allowed(off) || off % page)
      return false;
    watchdog_update();
    auto irq = save_and_disable_interrupts();
    flash_range_program(off, bytes.data(), page);
    restore_interrupts(irq);
    return true;
  }
};
[[noreturn]] void launch(unsigned bank, Ticket ticket) {
  uart_tx_wait_blocking(uart0);
  uart_deinit(uart0);
  save_and_disable_interrupts();
  systick_hw->csr = 0;
  nvic_hw->icer = 0xffffffff;
  nvic_hw->icpr = 0xffffffff;
  scb_hw->icsr = (1u << 27) | (1u << 25);
  watchdog_update();
  issue(ticket);
  const uint32_t address = base + start[bank] + 256;
  auto vectors = reinterpret_cast<const uint32_t *>(address);
  scb_hw->vtor = address;
  __asm volatile("dsb\nisb\nmsr msp, %0\ncpsie i\nbx %1" ::"r"(vectors[0]),
                 "r"(vectors[1])
                 : "memory");
  __builtin_unreachable();
}
uint64_t ms() { return time_us_64() / 1000; }
} // namespace

int main() {
  for (auto pin : {pins::enn, pins::step, pins::dir, pins::lamp}) {
    gpio_init(pin);
    gpio_put(pin, pin == pins::enn);
    gpio_set_dir(pin, GPIO_OUT);
  }
  auto ticket = take();
  if (!watchdog_caused_reboot() || watchdog_hw->scratch[4] != 0)
    ticket = {};
  watchdog_enable(8000, false);
  uart_init(uart0, 115200);
  gpio_set_function(pins::pi_tx, GPIO_FUNC_UART);
  gpio_set_function(pins::pi_rx, GPIO_FUNC_UART);
  Flash flash;
  Engine<Flash> state(flash, release_key, get_rand_32() | 1u);
  if (state.current.bank < 0) {
    // No authenticated baseline. Do not guess a slot or modify the device.
    while (true) {
      send({'X', 0, 11});
      sleep_ms(500);
      watchdog_update();
    }
  }
  flash.writable = int(state.target());
  if (ticket.valid(commit)) {
    if (state.confirm(ticket.bank, ticket.build))
      reset();
    launch(state.current.bank,
           {normal, 1, state.current.build, unsigned(state.current.bank)});
  }
  bool service = ticket.valid(enter) &&
                 ticket.bank == unsigned(state.current.bank) &&
                 ticket.build == state.current.build;
  auto deadline = ms() + (service ? 30000 : 400);
  Input input;
  Frame f{};
  const auto hard_stop = ms() + 300000;
  while (ms() < deadline && ms() < hard_stop) {
    watchdog_update();
    if (!uart_is_readable(uart0) || !input.push(char(uart_getc(uart0)), f))
      continue;
    // Optional supervised cold-start handshake for an unresponsive application.
    if (f.op == 'H' && f.length == 0)
      service = true;
    if (!service)
      continue;
    if (f.op == 'H')
      f.op = 'Q';
    auto out = state.process(f);
    send(out);
    if (state.trial)
      launch(state.target(),
             {trial, out.nonce, state.candidate(), state.target()});
    if (out.op != 'X')
      deadline = ms() + 30000;
  }
  launch(state.current.bank,
         {normal, 1, state.current.build, unsigned(state.current.bank)});
}
