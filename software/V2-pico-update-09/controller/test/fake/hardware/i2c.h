#pragma once
#include <cstdint>
#include <cstddef>
inline void* i2c0=nullptr;
extern bool fake_i2c_ok;extern uint8_t fake_status;extern uint16_t fake_angle;extern unsigned fake_i2c_reads,fake_i2c_writes;extern uint8_t fake_reg;
inline void i2c_init(void*,unsigned){}
inline int i2c_write_timeout_us(void*,uint8_t addr,const uint8_t*d,size_t n,bool,unsigned){++fake_i2c_writes;fake_reg=d[0];return fake_i2c_ok&&addr==0x36?int(n):-1;}
inline int i2c_read_timeout_us(void*,uint8_t addr,uint8_t*d,size_t n,bool,unsigned){++fake_i2c_reads;if(!fake_i2c_ok||addr!=0x36||n!=3)return -1;if(fake_reg==0x1a){d[0]=128;d[1]=4;d[2]=0;return 3;}if(fake_reg!=0x0b)return -1;d[0]=fake_status;d[1]=uint8_t(fake_angle>>8);d[2]=uint8_t(fake_angle);return 3;}
