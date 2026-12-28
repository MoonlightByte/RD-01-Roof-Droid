#pragma once
#include <array>
#include <cstdint>
namespace v1 {
// Producer=UART IRQ, consumer=main inside a short IRQ critical section.
// Overflow drops the entire pending fragment through LF; it never renews authority.
class RxRing {
 std::array<char,1024> data_{};volatile unsigned head_=0,tail_=0;bool dropping_=false;uint32_t overflows_=0;
public:
 void push(char ch){
  if(dropping_){if(ch=='\n')dropping_=false;return;}
  unsigned next=(head_+1)%data_.size();if(next==tail_){head_=0;tail_=0;dropping_=ch!='\n';++overflows_;return;}
  data_[head_]=ch;head_=next;
 }
 bool pop(char&ch){if(tail_==head_)return false;ch=data_[tail_];tail_=(tail_+1)%data_.size();return true;}
 uint32_t overflows()const{return overflows_;}
};
}
