#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
namespace v1 {
inline uint8_t tmc_crc(const uint8_t*b,size_t n){uint8_t c=0;for(size_t i=0;i<n;i++){uint8_t x=b[i];for(unsigned j=0;j<8;j++){c=uint8_t(((c>>7)^(x&1))?((c<<1)^7):(c<<1));x>>=1;}}return c;}
inline std::array<uint8_t,4>tmc_read(uint8_t id,uint8_t reg){std::array<uint8_t,4>b{5,id,uint8_t(reg&127),0};b[3]=tmc_crc(b.data(),3);return b;}
inline std::array<uint8_t,8>tmc_write(uint8_t id,uint8_t reg,uint32_t v){std::array<uint8_t,8>b{5,id,uint8_t(reg|128),uint8_t(v>>24),uint8_t(v>>16),uint8_t(v>>8),uint8_t(v),0};b[7]=tmc_crc(b.data(),7);return b;}
inline bool tmc_reply(const uint8_t*b,size_t n,uint8_t reg,uint32_t&v){if(n!=8||b[0]!=5||b[1]!=255||b[2]!=(reg&127)||b[7]!=tmc_crc(b,7))return false;v=(uint32_t(b[3])<<24)|(uint32_t(b[4])<<16)|(uint32_t(b[5])<<8)|b[6];return true;}
}
