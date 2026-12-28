#pragma once
// Test-only interrupt-time hook; never included by a Pico target build.
inline void (*fake_time_hook)()=nullptr;
