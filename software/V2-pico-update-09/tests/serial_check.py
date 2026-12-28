"""Drive the Pi client over a pseudo-terminal against the production C++ engine."""
import contextlib
import os
from pathlib import Path
import pty
import struct
import subprocess
import sys
import tempfile
import tty
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.exceptions import InvalidSignature

ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/"tools"),str(ROOT/"station")]
import pack
import update

out=Path(sys.argv[1])
key=Ed25519PrivateKey.generate()
pub=key.public_key().public_bytes_raw()
paths=[(out/f"app{b}.bin").read_bytes() for b in range(2)]
nonce=0

def flash_uf2(image):
    flash=bytearray(b"\xff"*2097152)
    prev=-1
    for i in range(0,len(image),512):
        m,n,flags,at,length,index,count,family,data,last=struct.unpack_from("<8I256s220xI",image,i)
        assert (m,n,flags,length,index,count,family,last)==(0x0a324655,0x9e5d5157,0x2000,256,i//512,len(image)//512,0xe48bff56,0x0ab16f30)
        assert 0x10000000<=at<pack.JOURNAL and at%256==0 and at>prev
        off=at-0x10000000
        flash[off:off+256]=data
        prev=at
    # Every addressed sector must include all 16 pages, including descriptors.
    addresses=[struct.unpack_from("<I",image,i+12)[0] for i in range(0,len(image),512)]
    assert len(addresses)%16==0
    for i in range(0,len(addresses),16):
        offset=addresses[i]
        assert offset%4096==0 and addresses[i:i+16]==list(range(offset,offset+4096,256))
    assert flash[-8192:]==b"\xff"*8192
    return flash

def firmware(slot,version):
    return pack.signed(paths[slot],slot,version,key)

@contextlib.contextmanager
def peer(slot,mode,baseline=None):
    if baseline is None:
        header,body=firmware(slot,1)
        data=bytearray(b"\xff"*2097152)
        off=pack.START[slot]-0x10000000
        data[off:off+len(body)]=body
        data[off+pack.LIMIT:off+pack.LIMIT+256]=header
        offset=0x1fc000+slot*4096
        data[offset:offset+512]=header+bytes(255-x for x in header)
        # Stale contents must never become bootable during a partially completed erase.
        data[0x1fc000+(1-slot)*4096:0x1fc200+(1-slot)*4096]=bytes(512)
        data[-8192:]=os.urandom(8192)
        baseline=pub+data
    img=tmp/"memory"
    img.write_bytes(baseline)
    leader,child=pty.openpty()
    tty.setraw(child)
    os.set_blocking(leader,False)
    with subprocess.Popen([out/"peer",img,mode],stdin=child,stdout=child,stderr=subprocess.PIPE) as proc:
        os.close(child)
        try:
            yield update.Port(leader)
        finally:
            os.close(leader)
            output=proc.communicate(timeout=10)[1].decode()
            assert proc.returncode==0,output
            if mode=="cuts":
                assert "slot %d cut checks "%(1-slot) in output
                print(output.splitlines()[-1],flush=True)

def rejected(fn,exc,reason=""):
    try:
        fn()
    except exc as e:
        assert reason in str(e),str(e)
        return
    raise AssertionError("accepted invalid operation")

with tempfile.TemporaryDirectory() as tmp:
    tmp=Path(tmp)
    pkg=out/"packages"/(out/"release.txt").read_text().strip()
    keyfile=pkg/"public.hex"
    release,slots=update.verify(next(pkg.glob("*.rdu")),keyfile)
    flash=flash_uf2(next(pkg.glob("*.uf2")).read_bytes())
    raw_key=bytes.fromhex(keyfile.read_text())
    loader=(out/"loader.bin").read_bytes()
    assert raw_key in loader and flash[:len(loader)]==loader
    assert flash[0x20000:0x20000+len(slots[0][1])]==slots[0][1]
    with peer(0,"factory",raw_key+flash) as port:
        assert port.request(update.frame("Q"),lambda *r:True)[2:]==(0,release,1)
    first=out/"packages/1/first-install-1.uf2"
    if release==2 and first.exists():
        initial=flash_uf2(first.read_bytes())
        assert initial[:len(loader)]==loader
        with peer(0,"upgrade",raw_key+initial) as port:
            update.install(port,release,slots)
        print("PASS actual signed first-install 1 to serial release 2")
    # Recovery only if no valid confirmed bank survives.
    flash[0x20700]^=1
    with peer(0,"bad",raw_key+flash) as port:
        rejected(lambda:port.request(update.frame("Q"),lambda *r:True),RuntimeError,"code 11")
    print("PASS sparse UF2, loader/key, signed slots and invalid baseline")
    testkey=tmp/"pub"
    testkey.write_text(pub.hex())
    package=tmp/"test.rdu"
    image=b"".join(b"".join(firmware(b,2)) for b in range(2))
    package.write_bytes(image)
    build,pair=update.verify(package,testkey)
    for at in (0,12,24,96,150,177,812,len(image)-1):
        damaged=bytearray(image)
        damaged[at]^=1
        package.write_bytes(damaged)
        rejected(lambda:update.verify(package,testkey),(ValueError,InvalidSignature))
    print("PASS tampered manifest, signature and payload")
    for mode,slot in (("drop",0),("cold",1),("reset",0),("corrupt",1),("busy",0),("cuts",0),("cuts",1)):
        if mode=="cuts" and os.getenv("RD_QUICK")=="1": continue
        with peer(slot,mode) as port:
            def run():
                update.install(port,build,pair,cold=mode=="cold",log=lambda *args:None)
            if mode in ("reset","corrupt","busy"):
                rejected(run,RuntimeError,{"reset":"rolled back","corrupt":"did not verify","busy":"not disarmed"}[mode])
                assert port.request(update.frame("Q"),lambda *r:True)[2:4]==(slot,1)
            else:
                run()
                rejected(run,RuntimeError,"newer release")
        print("PASS",mode,"from","AB"[slot],flush=True)
    with peer(0,"badframe") as port:
        q=port.request(update.frame("H"),lambda *r:True)
        nonce=q[1]
        def err(packet,num):
            rejected(lambda:port.request(packet,lambda *r: True),RuntimeError,f"code {num},")
        err(update.frame("B",nonce+1,data=pair[1][0]),1)
        err(update.frame("B",nonce,data=pair[0][0]),3)
        err(update.frame("B",nonce,data=firmware(1,1)[0]),3)
        forged=bytearray(pair[1][0]);forged[120]^=1
        err(update.frame("B",nonce,data=forged),3)
        os.write(port.fd,b"a"*800+b"\nRV2|C\n"+update.frame("Q")[:-5]+b"zzzz\n")
        assert port.request(update.frame("B",nonce,data=pair[1][0]),lambda *r:True)[0]=="A"
        err(update.frame("D",nonce,1,data=bytes(256)),7)
        err(update.frame("T",nonce,2),10)
        err(update.frame("D",nonce,0xffffffff,data=bytes(256)),10)
        bad=update.frame("D",nonce,0,data=bytes(256))
        assert port.request(bad,lambda *r:True)[2]==1
        err(update.frame("D",nonce,0,data=pair[1][1][:256]),6)
        for i in range(1,len(pair[1][1])//256):
            port.request(update.frame("D",nonce,i,data=pair[1][1][i*256:i*256+256]),lambda *r:True)
        err(update.frame("T",nonce,2),9)
    print("PASS nonce, wrong slot, replay, wrong signature, malformed input, sequence bounds, incomplete and corrupt image")
