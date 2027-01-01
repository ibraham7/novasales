#!/bin/sh
# Virtual screen and virtual sound card, then the tool. The browser plays into «call»; «call.monitor» is what the tool records.
rm -rf /tmp/.X99-lock /tmp/pulse-* "$HOME/.config/pulse" 2>/dev/null
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp >/dev/null 2>&1 &
pulseaudio --daemonize=yes --exit-idle-time=-1 --log-level=error -n \
  -L "module-native-protocol-unix" -L "module-null-sink sink_name=call rate=48000" 2>/dev/null
pactl set-default-sink call || echo "virtual sound card did not start"
sleep 1
exec node "${1:-spike.mjs}"
