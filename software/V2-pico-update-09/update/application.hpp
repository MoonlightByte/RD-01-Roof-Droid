#pragma once
#include "gate.hpp"
#include "handoff.hpp"
#include "model.hpp"
#include "pins.hpp"
namespace rd {
constexpr unsigned slot = RD_SLOT, release = RD_RELEASE;
inline bool handle(std::string_view line, uint32_t boot, bool idle) {
  if (line.substr(0, 3) != "U9|")
    return false;
  Frame f{};
  if (!parse(line, f) || f.length)
    return true;
  if (f.op == 'Q')
    send({'R', boot, slot, release, uint32_t(idle)});
  if (enter_allowed(f, boot, slot, release, idle))
    reset({enter, boot, release, slot});
  return true;
}
// Trial never enters normal control, dispatch, PWM or calibration writes.
template <class Sample, class Receive>
[[noreturn]] void probation(Ticket ticket, bool configured, Sample sample,
                            Receive receive) {
  if (!ticket.valid(trial) || ticket.bank != slot || ticket.build != release ||
      !configured)
    reset();
  static Input input;
  static Frame f{};
  uint64_t begin = time_us_64();
  HealthGate gate;
  while (time_us_64() - begin < 15000000) {
    watchdog_update();
    const auto i = sample();
    const bool ok = i.driver_ok && !i.driver_hot && v1::hall_health(i) &&
                    v1::thermal(i) && gpio_get(pins::enn) &&
                    !gpio_get(pins::step) && !gpio_get(pins::lamp) &&
                    i.emitted_total == 0;
    gate.observe(time_us_64(), ok);
    // Drain the existing interrupt queue even during driver and sensor
    // sampling.
    char ch;
    for (int k = 0; k < 64 && receive(ch); ++k) {
      if (!input.push(ch, f) || f.length)
        continue;
      if (f.op == 'Q') {
        send(gate.query(ticket.nonce, slot, release));
      }
      if (gate.accepts(f, ticket.nonce, slot, release))
        reset({commit, ticket.nonce, release, slot});
    }
    sleep_ms(2);
  }
  reset();
}
} // namespace rd
