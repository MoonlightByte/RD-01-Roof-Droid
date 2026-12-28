#pragma once
#include "wire.hpp"
namespace rd {
inline bool enter_allowed(const Frame &f, uint32_t boot, unsigned slot,
                          unsigned release, bool idle) {
  return f.op == 'E' && !f.length && idle && boot && f.nonce == boot &&
         f.x == slot && f.y == release;
}
struct HealthGate {
  uint64_t since = 0, last = 0;
  bool ready = false, announced = false;
  void observe(uint64_t now, bool ok) {
    if (!ok || now < last || now - last > 100000) {
      since = 0;
      announced = false;
    }
    last = now;
    if (ok && !since)
      since = now;
    ready = since && now - since >= 2000000;
  }
  Frame query(uint32_t nonce, unsigned slot, unsigned release) {
    announced = ready;
    return {'P', nonce, slot, release, uint32_t(ready)};
  }
  bool accepts(const Frame &f, uint32_t nonce, unsigned slot,
               unsigned release) const {
    return f.op == 'C' && !f.length && ready && announced && nonce &&
           f.nonce == nonce && f.x == slot && f.y == release;
  }
};
} // namespace rd
