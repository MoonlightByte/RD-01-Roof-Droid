"""Produce a sparse first-install UF2 and an update containing both signed slot variants."""
import hashlib
from pathlib import Path
import struct
import sys
from key import load

START = (0x10020000, 0x100e0000)
LIMIT = 0xbf000
RECORD = 0x101fc000
JOURNAL = 0x101fe000

def validate(binary, origin, limit):
    if not 512 <= len(binary) <= limit:
        raise ValueError("Binary size")
    sp, *vectors = struct.unpack_from("<48I", binary, 256)
    if sp != 0x20040000 or not vectors[0] or any(
            v and (not v&1 or not origin+256 <= v < origin+len(binary)) for v in vectors):
        raise ValueError("Vector bounds or stack")
    return binary + b"\xff" * (-len(binary) % 256)

def signed(binary, slot, version, key):
    body = validate(binary, START[slot], LIMIT)
    msg = struct.pack("<12s5I64s", b"RD01-PICO-09", START[slot], len(body),
                      version, 9, 0, hashlib.sha512(body).digest())
    sig = key.sign(msg)
    key.public_key().verify(sig, msg)
    return (msg+sig).ljust(256, b"\xff"), body

def factory(loader, a):
    header, body = a
    # Only fully controlled pages. Clear any stale B confirmation on reinstall.
    segments = [(0x10000000,validate(loader,0x10000000,0x20000)),(START[0],body),
                (START[0]+LIMIT,header),(RECORD,header+bytes(255-x for x in header)),
                (RECORD+4096,bytes(256))]
    # RP2040-E14: partial nonterminal UF2 sectors can lose pages in the ROM.
    # Fill only the 4 KiB sectors already touched. Never fill the gaps or journal.
    segments = [(addr, data + b"\xff" * (-len(data) % 4096)) for addr, data in segments]
    n = sum(len(data)//256 for _,data in segments)
    out = bytearray()
    end = 0x10000000
    for addr,data in segments:
        if addr < end or addr%4096 or addr+len(data)>JOURNAL:
            raise ValueError("Overlapping or out-of-range first install")
        end = addr+len(data)
        for at in range(0,len(data),256):
            out += struct.pack("<8I256s220xI",0x0a324655,0x9e5d5157,0x2000,addr+at,256,
                               len(out)//512,n,0xe48bff56,data[at:at+256],0x0ab16f30)
    return out

def main():
    folder,keyfile,version=sys.argv[1:]
    out=Path(folder)
    key=load(Path(keyfile))
    if key.public_key().public_bytes_raw().hex() != (out/"public.hex").read_text().strip():
        raise ValueError("Build key changed")
    loader=(out/"loader.bin").read_bytes()
    apps=[signed((out/f"app{i}.bin").read_bytes(),i,int(version),key) for i in range(2)]
    if not all(body[:256]==loader[:256] for _,body in apps):
        raise ValueError("Incompatible boot2")
    artifacts={f"first-install-{version}.uf2":factory(loader,apps[0]),
               f"motion09-{version}.rdu":b"".join(h+b for h,b in apps),
               "public.hex":(out/"public.hex").read_bytes()}
    dst=out/"packages"/version
    dst.mkdir(parents=True,exist_ok=True)
    for name,data in artifacts.items():
        (dst/name).write_bytes(data)
    (dst/"SHA256SUMS").write_text("".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name,data in artifacts.items()))
    print("Signed release",version,"loader bytes",len(loader),"padded apps",*[len(b) for _,b in apps])

if __name__=="__main__":
    main()
