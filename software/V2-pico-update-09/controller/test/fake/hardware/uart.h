#pragma once
#include <cstddef>
#include <cstdint>
#include <vector>
#include <array>
#include "../clock.hpp"
extern uint64_t fake_us;
inline void* uart1=nullptr;constexpr unsigned UART_PARITY_NONE=0;
inline bool fake_uart_ok=false,fake_uart_corrupt=false;
inline std::array<uint32_t,128> fake_registers{};inline std::vector<uint8_t> fake_uart_rx;inline unsigned fake_driver_writes=0;
inline uint8_t fake_crc(const uint8_t*p,size_t n){uint8_t c=0;for(size_t j=0;j<n;j++){auto b=p[j];for(int k=0;k<8;k++){bool bit=((c>>7)^(b&1));c=uint8_t(c<<1);if(bit)c^=7;b>>=1;}}return c;}
inline void uart_init(void*,unsigned){}inline void uart_set_format(void*,unsigned,unsigned,unsigned){}
inline bool uart_is_readable(void*){++fake_us;if(fake_time_hook)fake_time_hook();return !fake_uart_rx.empty();}
inline char uart_getc(void*){auto c=fake_uart_rx.front();fake_uart_rx.erase(fake_uart_rx.begin());return char(c);}
inline void uart_write_blocking(void*,const uint8_t*p,size_t n){
 if(!fake_uart_ok||p[0]!=5||p[1]!=0||fake_crc(p,n-1)!=p[n-1])return;
 if(n==8&&(p[2]&128)){fake_registers[p[2]&127]=(uint32_t(p[3])<<24)|(uint32_t(p[4])<<16)|(uint32_t(p[5])<<8)|p[6];fake_registers[2]=(fake_registers[2]+1)&255;++fake_driver_writes;}
 if(n==4&&!(p[2]&128)&&p[2]!=0x10){uint32_t v=fake_registers[p[2]];uint8_t b[8]{5,255,p[2],uint8_t(v>>24),uint8_t(v>>16),uint8_t(v>>8),uint8_t(v),0};b[7]=fake_crc(b,7)^(fake_uart_corrupt?1:0);fake_uart_rx.insert(fake_uart_rx.end(),p,p+n);fake_uart_rx.insert(fake_uart_rx.end(),b,b+8);}
}
inline void uart_tx_wait_blocking(void*){}
