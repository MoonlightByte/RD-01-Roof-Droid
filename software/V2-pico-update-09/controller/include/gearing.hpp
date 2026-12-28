#pragma once
#include <cmath>
#include <cstdint>
// K-73/K-60 units; qualification and output authority belong to Control/Commission.
namespace v2 { namespace yaw_scaling {
constexpr uint32_t ring_teeth=121, pinion_teeth=20;
constexpr uint32_t motor_full_steps=200, microsteps=8;
static_assert((motor_full_steps*microsteps*ring_teeth)%pinion_teeth==0,"integer turn count");
constexpr uint32_t pulses_per_turn=motor_full_steps*microsteps*ring_teeth/pinion_teeth;
constexpr float pulses_per_head_degree=float(pulses_per_turn)/360.f;
constexpr uint32_t minimum_rising_spacing_us=1042; // preserved r6 guard
constexpr uint64_t reference_due_pulses=uint64_t(pulses_per_turn)*2;
constexpr uint64_t reference_warning_pulses=reference_due_pulses*3;
constexpr uint64_t reference_due_ms=300000, reference_warning_ms=reference_due_ms*3;
constexpr uint64_t reference_idle_ms=10000; // K-24a, never blocks operator pans
// Precondition inherited from main apply(): finite, nonzero rate in head deg/s.
// Same fmax + truncation as r6; this is a timing request, not an actual pulse count.
inline uint32_t period_us_for_nonzero_rate(float head_deg_s){
 return uint32_t(std::fmax(float(minimum_rising_spacing_us),1000000.f/(std::abs(head_deg_s)*pulses_per_head_degree)));
}
// Unit conversion only; it does not add an acceleration ramp.
constexpr double pulses_s2_for_head_acceleration(double head_deg_s2){return head_deg_s2*double(pulses_per_turn)/360.;}
} }
