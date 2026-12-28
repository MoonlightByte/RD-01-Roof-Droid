#!/usr/bin/env python3
"""Offline package verifier and supervised RD01 UART maintenance client."""
import argparse
import binascii
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import select
import struct
import subprocess
import termios
import time
import tty
from urllib.request import Request, urlopen
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

ORIGINS = (0x10020000, 0x100e0000)
PUBLIC = Path(__file__).with_name("public.hex")


def verify(path, public=PUBLIC):
    key = Ed25519PublicKey.from_public_bytes(bytes.fromhex(public.read_text()))
    if not 1536 <= path.stat().st_size <= 2*(0xbf000+256):
        raise ValueError("Package size")
    data = path.read_bytes()
    slots = []
    release = None
    for origin in ORIGINS:
        header = data[:256]
        magic, addr, length, build, abi, reserved, digest = struct.unpack("<12s5I64s", header[:96])
        if (magic != b"RD01-PICO-09" or addr != origin or abi != 9 or reserved or
                length % 256 or not 512 <= length <= 0xbf000 or not build or
                header[160:] != b"\xff"*96 or release not in (None, build)):
            raise ValueError("Board, slot, ABI, release or length mismatch")
        key.verify(header[96:160], header[:96])
        payload = data[256:256+length]
        if len(payload) != length or hashlib.sha512(payload).digest() != digest:
            raise ValueError("Invalid payload")
        release = build
        slots.append((header, payload))
        data = data[256+length:]
    if data:
        raise ValueError("Trailing bytes")
    return release, slots


def frame(op, nonce=0, x=0, y=0, z=0, data=b""):
    prefix = f"U9|{op}|{nonce:08x}|{x:08x}|{y:08x}|{z:08x}|{data.hex()}".encode()
    return prefix + b"|%04x\n" % binascii.crc_hqx(prefix, 0xffff)


def parse(line):
    if len(line) != 46 or line[:3] != b"U9|":
        return
    try:
        _, op, n, x, y, z, empty, _ = line.split(b"|")
        values = (op.decode("ascii"), *(int(v, 16) for v in (n,x,y,z)))
        if not empty and frame(*values)[:-1] == line:
            return values
    except ValueError:
        pass


class Port:
    def __init__(self, fd):
        self.fd = fd
        self.buf = b""

    def request(self, packet, accept, timeout=1.0, attempts=4):
        for _ in range(attempts):
            deadline = time.monotonic()+timeout
            view = memoryview(packet)
            while view:
                if not select.select([], [self.fd], [], max(0,deadline-time.monotonic()))[1]:
                    raise TimeoutError("UART write timeout")
                view = view[os.write(self.fd, view):]
            while time.monotonic() < deadline:
                if b"\n" not in self.buf:
                    if not select.select([self.fd], [], [], max(0,deadline-time.monotonic()))[0]:
                        break
                    more = os.read(self.fd, 1024)
                    if not more:
                        raise ConnectionError("UART closed")
                    self.buf = self.buf[-1024:] + more
                    continue
                line, self.buf = self.buf.split(b"\n", 1)
                r = parse(line)
                if r and r[0] == "X":
                    raise RuntimeError(f"Loader refused operation, code {r[2]}, next page {r[3]}")
                if r and accept(*r):
                    return r
        raise TimeoutError("No valid UART response. Inspect the active release before retrying.")


def install(port, release, slots, *, cold=False, log=print):
    # Never retry ENTER, TRIAL or CONFIRM blindly. Query the state after a lost reply.
    if cold:
        answer = port.request(frame("H"), lambda op,*_: op=="L", .12, 450)
    else:
        answer = port.request(frame("Q"), lambda op,*_: op in ("R","L"), .35, 12)
    op, token, bank, old, value = answer
    if release <= old or bank not in (0,1):
        raise RuntimeError("Need a newer release and a recognized slot")
    if op == "R":
        if value != 1 or not token:
            raise RuntimeError("Controller is not disarmed and idle")
        try:
            port.request(frame("E",token,bank,old),lambda op,*_: op=="L",.15,1)
        except TimeoutError:
            pass
        bank = 1-bank
    _, nonce, _, _, next_page = port.request(frame("Q"),
        lambda op,n,x,y,z: op=="L" and n and x==bank and y==old, .4, 24)
    header, payload = slots[bank]
    pages = len(payload)//256
    log(f"Inactive slot {'AB'[bank]}, release {old} to {release}, {pages} pages")
    accept = lambda op,n,x,y,z: op=="A" and n==nonce and y==bank and z==release
    _, _, start, _, _ = port.request(frame("B",nonce,data=header),accept,2)
    if start != next_page or start > pages:
        raise RuntimeError("Unexpected transfer offset")
    for page in range(start, pages):
        chunk = payload[page*256:(page+1)*256]
        port.request(frame("D",nonce,page,data=chunk),
                     lambda op,n,x,y,z: accept(op,n,x,y,z) and x==page+1, .6)
        if (page+1)%100==0:
            log(f"{page+1}/{pages} pages verified")
    try:
        port.request(frame("T",nonce,release),
                     lambda op,n,x,y,z: (op,n,x,y)==("J",nonce,bank,release),2,1)
    except TimeoutError:
        pass
    deadline = time.monotonic()+13
    consecutive = 0
    while time.monotonic()<deadline:
        op,n,x,y,z = port.request(frame("Q"),lambda op,*_: op in ("P","R","L"),.4,15)
        if (op,n,x,y)!=("P",nonce,bank,release):
            raise RuntimeError("Trial failed or rolled back before confirmation")
        consecutive = consecutive+1 if z==1 else 0
        if consecutive>=2:
            break
        time.sleep(.25)
    if consecutive<2:
        raise RuntimeError("Trial never became healthy, leaving prior confirmation intact")
    log("Healthy trial. Confirming and checking the restarted controller.")
    try:
        port.request(frame("C",nonce,bank,release),lambda op,*_: op=="R",.2,1)
    except TimeoutError:
        pass
    result = port.request(frame("Q"),lambda op,*_: op=="R",.5,30)
    if result[2:]!=(bank,release,1):
        raise RuntimeError(f"Final boot did not verify. Observed slot/release/idle {result[2:]}")
    log(f"Confirmed release {release}, bank {'AB'[bank]}, outputs idle")


def check_station():
    secret = (Path.home()/"rd01/V2-simulator-00/state/token").read_text().strip()
    req = Request("http://127.0.0.1:8760/api/station",headers={"Authorization":"Bearer "+secret})
    with urlopen(req,timeout=2) as response:
        report=json.load(response)
    ctrl=report["status"]["controller"]
    if (report["simulation"] or report["companion"]["active"] is not False or
            ctrl["state"] not in ("UNHOMED","HALTED") or ctrl["age_ms"]>350 or
            ctrl["faults"] or ctrl["lamp_enabled"] is not False or report["motor"]["firmware"]!=9):
        raise RuntimeError("Live Motion 09 with fresh, idle, fault-free status required")


@contextlib.contextmanager
def maintenance(cold):
    service=["systemctl","--user"]
    if cold:
        if subprocess.check_output(service+["show","-p","ActiveState","--value","rd01"]).strip()!=b"inactive":
            raise RuntimeError("Cold recovery requires an already stopped station")
    else:
        check_station()
        subprocess.run(service+["stop","rd01"],check=True,timeout=20)
    try:
        with open("/dev/serial0","r+b",buffering=0) as port:
            fd=port.fileno()
            fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
            tty.setraw(fd,termios.TCSANOW)
            settings=termios.tcgetattr(fd)
            settings[2] &= ~termios.CRTSCTS
            settings[4]=settings[5]=termios.B115200
            termios.tcsetattr(fd,termios.TCSAFLUSH,settings)
            os.set_blocking(fd,False)
            yield Port(fd)
    finally:
        if not cold:
            subprocess.run(service+["start","rd01"],check=True,timeout=25)


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("package", type=Path)
    cli.add_argument("--install",type=int,metavar="RELEASE")
    cli.add_argument("--parked",action="store_true",help="physically stationary, stable supply, supervised")
    cli.add_argument("--cold",action="store_true",help="catch the loader on a supervised power cycle")
    opt=cli.parse_args()
    build,images=verify(opt.package)
    print(f"Verified both signed slots for Motion 09 release {build}")
    if opt.install is not None:
        if not opt.parked or opt.install!=build:
            cli.error("Use --parked --install with the exact signed release number")
        with maintenance(opt.cold) as uart:
            install(uart,build,images,cold=opt.cold)
    elif opt.cold or opt.parked:
        cli.error("Missing --install")
