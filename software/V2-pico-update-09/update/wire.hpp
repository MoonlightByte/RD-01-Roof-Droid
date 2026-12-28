#pragma once
#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string_view>

namespace rd {
using Bytes = std::array<uint8_t, 256>;
struct Frame {
  char op;
  uint32_t nonce = 0, x = 0, y = 0, z = 0;
  Bytes bytes{};
  size_t length = 0;
};
constexpr size_t line_capacity = 576;
inline unsigned crc(std::string_view input) {
  unsigned c = 0xffff;
  for (unsigned char b : input) {
    c ^= unsigned(b) << 8;
    for (int n = 0; n < 8; ++n)
      c = ((c << 1) ^ ((c & 0x8000) ? 0x1021 : 0)) & 65535;
  }
  return c;
}
inline bool hex(std::string_view s, uint32_t &out) {
  out = 0;
  for (char c : s) {
    unsigned v = c >= '0' && c <= '9'   ? c - '0'
                 : c >= 'a' && c <= 'f' ? c - 'a' + 10
                                        : 16;
    if (v > 15)
      return false;
    out = out * 16 + v;
  }
  return true;
}
inline bool parse(std::string_view s, Frame &f) {
  // U9|Q|nnnnnnnn|xxxxxxxx|yyyyyyyy|zzzzzzzz|<optional hex>|cccc
  if (s.size() < 46 || s.size() > 558 || s.size() % 2 ||
      s.substr(0, 3) != "U9|" || s[4] != '|' || s[13] != '|' || s[22] != '|' ||
      s[31] != '|' || s[40] != '|' || s[s.size() - 5] != '|')
    return false;
  uint32_t check;
  if (!hex(s.substr(s.size() - 4), check) ||
      crc(s.substr(0, s.size() - 5)) != check ||
      !hex(s.substr(5, 8), f.nonce) || !hex(s.substr(14, 8), f.x) ||
      !hex(s.substr(23, 8), f.y) || !hex(s.substr(32, 8), f.z))
    return false;
  f.op = s[3];
  f.length = (s.size() - 46) / 2;
  for (size_t i = 0; i < f.length; ++i) {
    uint32_t v;
    if (!hex(s.substr(41 + 2 * i, 2), v))
      return false;
    f.bytes[i] = uint8_t(v);
  }
  return true;
}
// Replies never contain a data page.
inline void reply(char (&s)[64], Frame f) {
  auto n = std::snprintf(s, 64, "U9|%c|%08x|%08x|%08x|%08x|", f.op,
                         unsigned(f.nonce), unsigned(f.x), unsigned(f.y),
                         unsigned(f.z));
  std::snprintf(s + n, 64 - n, "|%04x\n", crc({s, size_t(n)}));
}
struct Input {
  char data[line_capacity]{};
  size_t used = 0;
  bool drop = false;
  bool push(char c, Frame &f) {
    if (c == '\n') {
      bool ok = !drop && parse({data, used}, f);
      drop = false;
      used = 0;
      return ok;
    }
    if (c < ' ' || c > '~' || used >= sizeof(data))
      drop = true;
    if (!drop)
      data[used++] = c;
    return false;
  }
};
} // namespace rd
