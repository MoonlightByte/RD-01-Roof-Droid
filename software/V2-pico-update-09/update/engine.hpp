#pragma once
#include "monocypher-ed25519.h"
#include "wire.hpp"

namespace rd {
constexpr uint32_t base = 0x10000000, sector = 4096, page = 256;
constexpr uint32_t start[2] = {0x20000, 0xe0000}, size = 0xbf000;
constexpr uint32_t records[2] = {0x1fc000, 0x1fd000}, journal = 0x1fe000;
static_assert(start[0] + size + sector == start[1] &&
              start[1] + size + sector <= records[0]);
static_assert(records[0] + sector == records[1] &&
              records[1] + sector == journal && journal + 8192 == 2097152);
inline uint32_t word(const uint8_t *p) {
  return p[0] | uint32_t(p[1]) << 8 | uint32_t(p[2]) << 16 |
         uint32_t(p[3]) << 24;
}
struct Image {
  // Signed bytes 0..95 = board/protocol, absolute origin, payload length,
  // build, Motion ABI, reserved zero and SHA-512. Signature at 96..159.
  Bytes header{};
  uint32_t length() const { return word(header.data() + 16); }
  uint32_t build() const { return word(header.data() + 20); }
  bool approved(unsigned bank, const uint8_t *key) const {
    const auto p = header.data();
    if (bank > 1 || std::memcmp(p, "RD01-PICO-09", 12) ||
        word(p + 12) != base + start[bank] || length() < 512 ||
        length() > size || length() % page || !build() || word(p + 24) != 9 ||
        word(p + 28) != 0)
      return false;
    for (unsigned i = 160; i < page; ++i)
      if (p[i] != 0xff)
        return false;
    return crypto_ed25519_check(p + 96, key, p, 96) == 0;
  }
  bool matches(unsigned bank, const uint8_t *p) const {
    uint8_t hash[64];
    crypto_sha512(hash, p, length());
    if (std::memcmp(hash, header.data() + 32, 64))
      return false;
    auto sp = word(p + 256);
    if (sp <= 0x20000000 || sp > 0x20042000 || sp % 8)
      return false;
    auto addr = base + start[bank];
    for (int i = 1; i < 48; ++i) {
      auto v = word(p + 256 + i * 4);
      if (!v && i != 1)
        continue;
      if (!(v & 1) || v < addr + 256 || v >= addr + length())
        return false;
    }
    return true;
  }
  Bytes seal() const {
    auto s = header;
    for (auto &v : s)
      v = uint8_t(~v);
    return s;
  }
};
struct Selection {
  int bank = -1;
  uint32_t build = 0;
};

// Only offsets derived from the inactive bank can reach a flash writer.
// Current confirmation remains durable throughout staging and the trial.
template <class Store> class Engine {
  Store &flash;
  const uint8_t *key;
  uint32_t session;
  Image incoming{};
  uint32_t next = 0;
  bool open = false;
  bool same(uint32_t pos, const Bytes &bytes) const {
    return std::memcmp(flash.read(pos), bytes.data(), page) == 0;
  }
  bool write(uint32_t pos, const Bytes &bytes) {
    return flash.write(pos, bytes) && same(pos, bytes);
  }
  Image descriptor(unsigned bank) const {
    Image im;
    std::memcpy(im.header.data(), flash.read(start[bank] + size), page);
    return im;
  }

public:
  Selection current{};
  bool trial = false;
  Engine(Store &s, const uint8_t *k, uint32_t id)
      : flash(s), key(k), session(id) {
    for (int b = 0; b < 2; ++b) {
      auto im = descriptor(b);
      if (im.build() > current.build && same(records[b], im.header) &&
          same(records[b] + page, im.seal()) && im.approved(b, key) &&
          im.matches(b, flash.read(start[b])))
        current = {b, im.build()};
    }
  }
  unsigned target() const { return current.bank == 0 ? 1 : 0; }
  uint32_t candidate() const { return incoming.build(); }
  // Called only on a one-use watchdog handoff from a healthy trial.
  bool confirm(unsigned b, uint32_t build) {
    if (current.bank < 0 || b != target() || build <= current.build)
      return false;
    auto im = descriptor(b);
    if (im.build() != build || !im.approved(b, key) ||
        !im.matches(b, flash.read(start[b])))
      return false;
    for (unsigned i = 0; i < 2 * page; ++i)
      if (flash.read(records[b])[i] != 255)
        return false;
    return write(records[b], im.header) && write(records[b] + page, im.seal());
  }
  Frame process(const Frame &f) {
    auto b = target();
    auto fail = [&](uint32_t reason) {
      return Frame{'X', session, reason, next, current.build};
    };
    auto ack = [&]() { return Frame{'A', session, next, b, incoming.build()}; };
    if (f.op == 'Q' && !f.length)
      return {'L', session, b, current.build, next};
    if (!session || f.nonce != session || current.bank < 0 || trial)
      return fail(1);
    if (f.op == 'B' && f.length == page) {
      if (open)
        return incoming.header == f.bytes ? ack() : fail(2);
      incoming.header = f.bytes;
      if (!incoming.approved(b, key) || incoming.build() <= current.build)
        return fail(3);
      if (!flash.erase(records[b]) || !flash.erase(start[b] + size))
        return fail(4);
      open = true;
      return ack();
    }
    if (!open)
      return fail(5);
    if (f.op == 'D' && f.length == page && f.x < incoming.length() / page) {
      auto offset = start[b] + page * f.x;
      if (f.x < next)
        return same(offset, f.bytes) ? ack() : fail(6);
      if (f.x != next)
        return fail(7);
      if ((offset % sector == 0 && !flash.erase(offset)) ||
          !write(offset, f.bytes)) {
        open = false;
        next = 0;
        return fail(8);
      }
      ++next;
      return ack();
    }
    if (f.op == 'T' && f.length == 0 && next * page == incoming.length() &&
        f.x == incoming.build()) {
      if (!incoming.matches(b, flash.read(start[b])) ||
          !write(start[b] + size, incoming.header)) {
        open = false;
        next = 0;
        return fail(9);
      }
      trial = true;
      return {'J', session, b, incoming.build()};
    }
    return fail(10);
  }
};
} // namespace rd
