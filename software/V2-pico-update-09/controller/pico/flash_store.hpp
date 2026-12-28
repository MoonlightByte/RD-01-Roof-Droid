#pragma once
#include "config.hpp"
#include "hardware/flash.h"
#include "hardware/sync.h"
#include "hardware/watchdog.h"
#include "pico/stdlib.h"
#include <cstring>
// Only main core uses this store. Caller has already inhibited every output;
// IRQs stay masked across ROM erase/program so timer/XIP cannot run mid-write.
class FlashStore:public v1::Store {
 static constexpr uint32_t base=2*1024*1024-2*FLASH_SECTOR_SIZE;
public:
 bool read(unsigned slot,unsigned at,uint8_t*p,size_t n)override{if(slot>1||at+n>FLASH_SECTOR_SIZE)return false;std::memcpy(p,reinterpret_cast<const void*>(XIP_BASE+base+slot*FLASH_SECTOR_SIZE+at),n);return true;}
 bool erase(unsigned slot)override{if(slot>1)return false;watchdog_update();auto irq=save_and_disable_interrupts();flash_range_erase(base+slot*FLASH_SECTOR_SIZE,FLASH_SECTOR_SIZE);restore_interrupts(irq);watchdog_update();return true;}
 bool program(unsigned slot,unsigned at,const uint8_t*p,size_t n)override{if(slot>1||at+n>FLASH_SECTOR_SIZE||at%FLASH_PAGE_SIZE||n!=FLASH_PAGE_SIZE)return false;watchdog_update();auto irq=save_and_disable_interrupts();flash_range_program(base+slot*FLASH_SECTOR_SIZE+at,p,n);restore_interrupts(irq);watchdog_update();return true;}
};
