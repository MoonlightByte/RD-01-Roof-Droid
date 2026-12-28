#!/usr/bin/env bash
# Invoke only through the supervised foreground link. No default action.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
[[ $# == 3 && "$2" = /* && "$3" = /* && ! -e "$3" ]] || exit 2
case "$1" in
  --supported-clear) "$HOME/node/bin/node" "$here/check.mjs" "$2" ;;
  --verify-cold) test -s "$2" ;;
  *) exit 2 ;;
esac
test "$(hostname)" = rd01-zero
test "$(vcgencmd get_throttled)" = 'throttled=0x0'
cd "$here/../../V2-simulator-00"
systemctl --user is-active --quiet rd01.service
systemctl --user show -p ExecStart --value rd01.service | grep -Fq '/V2-tablet-ui-00/host/monitor.mjs'
umask 077
exec 9>state/commission-home.operator
flock --nonblock 9
test ! -e state/commission-home.request
touch state/commission-home.request
trap 'rm -f state/commission-home.request' EXIT
exec 8<>/dev/serial0
flock --wait 3 8
stty 115200 raw -echo -ixon -ixoff -crtscts cs8 -parenb -cstopb <&8
"$HOME/node/bin/node" "$here/pi.mjs" "$@"
