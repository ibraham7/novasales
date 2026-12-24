#!/bin/sh
# «call» is the browser's loudspeaker (the customer's voice). «agent» receives the employee's voice; «agent_mic» turns it into
# the browser's microphone (a remapped source, because browsers hide plain monitor sources).
rm -rf /tmp/.X99-lock /tmp/pulse-* "$HOME/.config/pulse" 2>/dev/null
# A browser killed in the middle leaves its profile lock behind, and the next one refuses to start.
rm -f "${LINE_DATA:-/data}"/profile/Singleton* 2>/dev/null
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp >/dev/null 2>&1 &
pulseaudio --daemonize=yes --exit-idle-time=-1 --log-level=error -n \
  -L "module-native-protocol-unix" \
  -L "module-null-sink sink_name=call rate=48000" \
  -L "module-null-sink sink_name=agent rate=48000" \
  -L "module-remap-source master=agent.monitor source_name=agent_mic source_properties=device.description=AgentMic"
pactl set-default-sink call && pactl set-default-source agent_mic || { echo "virtual sound cards did not start"; exit 1; }
sleep 1
exec node server.mjs
