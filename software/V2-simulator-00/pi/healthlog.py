"""Small, local, read-only Pi health recorder. No images, location or station token."""
import json
import os
from pathlib import Path
import signal
import subprocess
import threading
import time

LIMIT = 512 * 1024
STOP = threading.Event()


def command(*args):
    try:
        return subprocess.check_output(args, timeout=3, text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.SubprocessError):
        return ''


def read(name):
    try:
        return Path(name).read_text().strip()
    except OSError:
        return ''


def collect(event):
    row = dict(event=event, unix=int(time.time()), uptime=read('/proc/uptime').split(' ')[0])
    for key, path in [('temp_mC', '/sys/class/thermal/thermal_zone0/temp'),
                      ('tx_errors', '/sys/class/net/wlan0/statistics/tx_errors'),
                      ('rx_dropped', '/sys/class/net/wlan0/statistics/rx_dropped')]:
        value = read(path)
        if value.isdecimal():
            row[key] = int(value)
    for line in read('/proc/meminfo').splitlines():
        if line.startswith('MemAvailable:'):
            row['availableKiB'] = int(line.split()[1])
    status = command('/usr/bin/vcgencmd', 'get_throttled')
    if status.startswith('throttled=0x'):
        row['throttled'] = status.split('=')[1]
    services = command('/usr/bin/systemctl', '--user', 'show', 'rd01', 'rd01-camera',
                       '-p', 'Id,ActiveState,Result,NRestarts,MainPID')
    for block in services.split('\n\n'):
        fields = dict(line.split('=', 1) for line in block.splitlines() if '=' in line)
        if fields.get('Id') in ('rd01.service', 'rd01-camera.service'):
            row[fields.pop('Id')] = fields
    return row


def append(path, row):
    record = json.dumps(row, separators=(',', ':')) + '\n'
    if path.exists() and path.stat().st_size + len(record) > LIMIT:
        path.replace(path.with_suffix('.previous'))
    with path.open('a') as out:
        out.write(record)
        out.flush()
        os.fsync(out.fileno())


def run(path):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: STOP.set())
    append(path, collect('recorder-start'))
    while not STOP.wait(60):
        append(path, collect('sample'))
    append(path, collect('recorder-stop'))


if __name__ == '__main__':
    os.umask(0o077)
    run(Path.home()/'.local/state/rd01/health.jsonl')
