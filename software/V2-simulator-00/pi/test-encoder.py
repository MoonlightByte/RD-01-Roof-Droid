"""Synthetic planar frames only. Run with exclusive access to the Pi encoder."""
import os,subprocess as s
r,w=os.pipe()
assert r==3
p=s.Popen(['./rd01-encoder'],pass_fds=(r,),stdin=s.PIPE,stdout=s.PIPE,
 env=dict(os.environ,RD01_IDLE_AVC='1',RD01_ADAPTIVE_AVC='1'))
a=os.urandom(1280*8)*90+bytes([128])*460800
b=bytes([92])*1280*720+bytes([128])*460800
def expect_idle():
 for i in range(20):p.stdin.write(a)
 assert p.stdout.read(4)==bytes([255])*4
expect_idle()
for label,count in [('join',40),('quiet',100),('moving',60),('resume',10)]:
 if label=='resume':
  os.write(w,bytes([2]))
  expect_idle()
 if label in ['join','resume']:os.write(w,bytes([1]))
 sizes=[];keys=[]
 for i in range(count):
  p.stdin.write(b if label=='moving' and i%2==0 else a)
  size=int.from_bytes(p.stdout.read(4),'big')
  assert 4<=size<=1<<20,size
  picture=p.stdout.read(size)
  if picture[4]&31==7:keys.append(i)
  sizes.append(size)
 if label in ['join','resume']:assert keys[0]==0
 print(label,len(sizes),keys,round(sum(sizes[-40:])/len(sizes[-40:])*20*8/1e6,3),flush=True)
p.stdin.close()
assert p.wait()==0
