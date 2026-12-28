#pragma once
#include <cstdint>
#include <cstddef>
#include "../clock.hpp"
extern uint64_t fake_us;extern bool fake_fault;
constexpr int GPIO_FUNC_I2C=3,GPIO_FUNC_UART=2;
inline uint64_t time_us_64(){return fake_us;}
inline void sleep_us(uint32_t n){fake_us+=n;if(fake_time_hook)fake_time_hook();}
inline void gpio_set_function(unsigned,int){}
inline void gpio_disable_pulls(unsigned){}
inline bool gpio_get(unsigned){return fake_fault;}
