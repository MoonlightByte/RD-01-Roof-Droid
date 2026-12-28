#pragma once
#include "model.hpp"
#include "config.hpp"
enum class ReadCause:uint8_t { None, Timeout, Crc, InvalidConfig, Unsafe };
struct DriverReadback {uint32_t gconf=0,chopconf=0,pwmconf=0,ifcnt=0;bool ok=false;uint8_t valid_mask=0;int16_t failed_reg=-1;ReadCause cause=ReadCause::None;};
// First bus failure for this incident. Archive its details in the recovery
// record before releasing a disarmed, requalified controller.
struct BusFault {
 enum Kind:uint8_t {None,Transmit,Silent,EchoOnly,Unexpected,BadCrc,Counter,Configuration};
 Kind kind=None;uint8_t reg=0;uint16_t received=0;bool echo=false;uint64_t at_ms=0;
};
struct StartupStatus {
 BusFault first_wait{};
 uint8_t probes=0;
 bool configured=false;
 uint32_t finished_ms=0;
};
struct RecoveryStatus {
 enum Phase:uint8_t {Idle,Waiting,Checking,Restored,Locked};
 Phase phase=Idle;
 uint8_t samples=0;
 uint16_t count=0;
 BusFault cause{};
 uint64_t restored_ms=0;
};
bool qualify_link(const v1::DriverConfig&,const v1::Inputs&);
struct DriverStatus {RecoveryStatus recovery{};StartupStatus startup{};BusFault first_bus{};uint64_t at=0,sg_at=0;uint32_t raw=0,warning_count=0,sg_result=0;bool active=false,ok=false,ot_latched=false,communication_latched=false,warning_seen=false,sg_ok=false;};
DriverStatus driver_status();
void init_io();
bool start_driver(const v1::DriverConfig&,void (*feed)());
bool init_driver(const v1::DriverConfig&);
bool init_driver();
DriverReadback driver_readback(const v1::DriverConfig&);
v1::Inputs acquire(v1::Inputs hall_sample,bool fast_sg=false);
v1::Inputs raw_snapshot();
