"""Pack the Android copy only. The canonical SoCal binaries remain usable on desktop."""
from pathlib import Path
import sys
import struct
from array import array

def shuffle(data, width):
    # Small blocks bound the inverse transform's scratch space on the tablet.
    assert len(data) % width == 0
    stride = 32768 * width
    return b''.join(data[i+j:i+stride:width] for i in range(0, len(data), stride)
                    for j in range(width))

def pack(src, dst):
    def read(name):
        return (src / f'socal-{name}.bin').read_bytes()
    def save(name, data):
        (dst / f'socal-{name}.bin').write_bytes(data)

    save('land', read('land'))
    roads = read('roads')
    fmt, n, m = struct.unpack_from('<III', roads)
    assert fmt == 1003 and n and m
    end = 4 * (4 + 65537 + 3*n + 1 + 2*m)
    save('roads', roads[:16] + shuffle(roads[16:end], 4) + roads[end:])
    addresses = read('addresses')
    names, n = struct.unpack_from('<II', addresses, 4)
    start = 12 + names
    assert len(addresses) == start + 14*n
    save('addresses', addresses[:start] + shuffle(addresses[start:], 14))

    height = read('height')
    assert struct.unpack_from('<6I', height)[4:] == (2560, 2560)
    assert len(height) == 24 + 2*2560**2 and sys.byteorder == 'little'
    save('height', height[:24])
    for tile in range(25):
        y, x = divmod(tile, 5)
        base = 24 + (y * 2560 + x) * 1024
        samples = array('H', b''.join(height[k:k+1024] for k in range(base, base+512*5120, 5120)))
        for i in range(len(samples)-1, 0, -1):
            samples[i] = (samples[i]-samples[i-1]) & 65535
        save(f'h{tile}', shuffle(samples.tobytes(), 2))

    city = read('city')
    head = 4 * 65539
    assert struct.unpack_from('<I', city)[0] == 1002
    offsets = struct.unpack_from('<65537I', city, 8)
    assert len(city) == head + offsets[-1]*6
    save('city', city[:head])
    for tile in range(256):
        y, x = divmod(tile, 16)
        first = y * 4096 + x * 16
        block = b''.join(city[head+6*offsets[k]:head+6*offsets[k+16]]
                         for k in range(first, first+4096, 256))
        if block:
            save(f'b{tile}', shuffle(block, 6))

if __name__ == '__main__':
    pack(*map(Path, sys.argv[1:]))
