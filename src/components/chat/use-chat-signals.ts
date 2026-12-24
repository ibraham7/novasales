import { useEffect, useRef, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { getChatRealtimeTopic } from "@/modules/messaging";

export type ChatSignal = { session_id: string; table: string; op: string };
type Listener = (signal: ChatSignal) => void;

// One private channel per topic, shared by every chat component on the page.
const listeners = new Set<Listener>();
let channel: RealtimeChannel | null = null;
let channelTopic: string | null = null;

// Whether signals really arrive now. While they do not (refused, or a weak network) pages ask the server from time to time instead.
let live = false;
const liveWatchers = new Set<() => void>();
function setLive(value: boolean) {
  if (live === value) return;
  live = value;
  for (const watcher of liveWatchers) watcher();
}
const watchLive = (watcher: () => void) => { liveWatchers.add(watcher); return () => { liveWatchers.delete(watcher); }; };

async function connect(topic: string) {
  if (channelTopic === topic) return;
  disconnect();
  channelTopic = topic;
  // Private channels authorize with the user's access token.
  await supabase.realtime.setAuth();
  if (channelTopic !== topic) return;
  const mine = supabase
    .channel(topic, { config: { private: true } })
    .on("broadcast", { event: "chat_changed" }, ({ payload }) => {
      for (const listener of listeners) listener(payload as ChatSignal);
    });
  channel = mine;
  mine.subscribe((status) => { if (channel === mine) setLive(status === "SUBSCRIBED"); });
}

function disconnect() {
  if (channel) void supabase.removeChannel(channel);
  channel = null;
  channelTopic = null;
  setLive(false);
}

/** Calls `onSignal` whenever a chat in the organization gets a new or changed message. Returns whether signals are arriving. */
export function useChatSignals(onSignal: Listener): boolean {
  const fetchTopic = useServerFn(getChatRealtimeTopic);
  const topic = useQuery({
    queryKey: ["chat-realtime-topic"],
    queryFn: () => fetchTopic(),
    staleTime: Infinity,
  }).data;
  const handler = useRef(onSignal);
  handler.current = onSignal;

  useEffect(() => {
    if (!topic) return;
    const listener: Listener = (signal) => handler.current(signal);
    listeners.add(listener);
    void connect(topic);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) disconnect();
    };
  }, [topic]);

  return useSyncExternalStore(watchLive, () => live, () => false);
}
