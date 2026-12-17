import { useState } from "react";
import { MapPin, Copy, Check, ExternalLink, User, Circle } from "lucide-react";
import { cn } from "@/lib/utils";
import { mapTiles, mapsUrl, type Rich } from "@/modules/messaging/rich";

const W = 260;
const H = 150;

function LocationCard({ rich }: { rich: Extract<Rich, { kind: "location" }> }) {
  const tiles = mapTiles(rich.lat, rich.lng, W, H);
  return (
    <a href={mapsUrl(rich.lat, rich.lng)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="block overflow-hidden rounded-lg" style={{ width: W }} dir="ltr">
      <div className="relative bg-muted" style={{ width: W, height: H }}>
        {tiles.map((t) => (
          <img key={t.url} src={t.url} alt="" loading="lazy" draggable={false} className="absolute max-w-none select-none" style={{ left: t.left, top: t.top, width: 256, height: 256 }} />
        ))}
        <MapPin className="absolute h-8 w-8 -translate-x-1/2 -translate-y-full fill-red-500 text-red-700 drop-shadow" style={{ left: W / 2, top: H / 2 }} />
        <span className="absolute bottom-0 right-0 bg-white/70 px-1 text-[9px] text-black/60">© OpenStreetMap</span>
        {rich.live && <span className="absolute left-1.5 top-1.5 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] text-white">موقع مباشر</span>}
      </div>
      {(rich.name || rich.address) && (
        <div className="px-2 py-1.5 text-start" dir="rtl">
          {rich.name && <div className="text-sm font-medium">{rich.name}</div>}
          {rich.address && <div className="text-xs text-muted-foreground">{rich.address}</div>}
        </div>
      )}
    </a>
  );
}

function CopyPhone({ phone }: { phone: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(phone).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }).catch(() => {});
      }}
      className="inline-flex items-center gap-1 text-xs text-emerald-700 hover:underline"
    >
      {done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {done ? "تم النسخ" : "نسخ"}
    </button>
  );
}

function ContactsCard({ rich }: { rich: Extract<Rich, { kind: "contacts" }> }) {
  return (
    <div className="w-64 divide-y rounded-lg bg-black/5 dark:bg-white/5">
      {rich.items.map((c, i) => (
        <div key={i} className="px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><User className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{c.name}</span>
          </div>
          {c.phones.map((p) => (
            <div key={p} className="mt-1 flex items-center justify-between gap-2">
              <a href={`tel:${p.replace(/[^\d+]/g, "")}`} onClick={(e) => e.stopPropagation()} dir="ltr" className="text-sm">{p}</a>
              <CopyPhone phone={p} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function PollCard({ rich }: { rich: Extract<Rich, { kind: "poll" }> }) {
  return (
    <div className="w-64">
      <div className="mb-0.5 text-[11px] text-muted-foreground">📊 استطلاع</div>
      <div className="mb-2 text-sm font-semibold">{rich.question}</div>
      <div className="space-y-1.5">
        {rich.options.map((o, i) => (
          <div key={i} className="flex items-center gap-2 text-sm"><Circle className="h-4 w-4 shrink-0 text-muted-foreground" />{o}</div>
        ))}
      </div>
    </div>
  );
}

function CardView({ rich }: { rich: Extract<Rich, { kind: "card" }> }) {
  return (
    <div className="w-64">
      <div className="text-sm font-semibold">{rich.icon ? `${rich.icon} ` : ""}{rich.title}</div>
      {rich.lines.map((l, i) => (
        <div key={i} className="whitespace-pre-wrap text-xs text-muted-foreground">{l}</div>
      ))}
      {rich.buttons.length > 0 && (
        <div className="mt-2 space-y-1">
          {rich.buttons.map((b, i) => (
            <div key={i} className="flex items-center justify-center gap-1 rounded-md border bg-background/70 px-2 py-1.5 text-xs font-medium text-emerald-700">
              <ExternalLink className="h-3 w-3" />{b}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A message that carries data (location, contact, poll, buttons…) drawn like WhatsApp does. */
export function RichMessage({ rich, className }: { rich: Rich; className?: string }) {
  return (
    <div className={cn("my-0.5", className)}>
      {rich.kind === "location" ? <LocationCard rich={rich} /> : rich.kind === "contacts" ? <ContactsCard rich={rich} /> : rich.kind === "poll" ? <PollCard rich={rich} /> : <CardView rich={rich} />}
    </div>
  );
}
