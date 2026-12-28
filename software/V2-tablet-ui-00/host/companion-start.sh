#!/bin/sh
# Optional systemd ExecStart replacement. Same working directory, pairing,
# camera and car settings as the monitor. Incompatible with a bench operator.
set -eu
exec 8<>/dev/serial0
flock -n 8 || { echo 'UART busy' >&2; exit 1; }
stty 115200 raw -echo -ixon -ixoff -crtscts cs8 -parenb -cstopb <&8
export RD01_COMPANION_FD=8
exec "$HOME/node/bin/node" "$(dirname "$0")/companion-service.mjs"
