#pragma once
#include <cstdint>
extern uint16_t fake_adc,fake_temp_adc;extern unsigned fake_adc_reads,fake_channel;extern bool fake_temp_enabled;
inline unsigned fake_adc_gpio_inits=0,fake_non_temperature_adc_reads=0;
inline void adc_init(){}inline void adc_gpio_init(unsigned){++fake_adc_gpio_inits;}inline void adc_select_input(unsigned n){fake_channel=n;}
inline void adc_set_temp_sensor_enabled(bool b){fake_temp_enabled=b;}
inline uint16_t adc_read(){++fake_adc_reads;if(fake_channel!=4)++fake_non_temperature_adc_reads;return fake_channel==4?fake_temp_adc:fake_adc;}
