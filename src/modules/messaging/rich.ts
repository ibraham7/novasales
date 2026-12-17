// Messages that carry data rather than text (location, contact, poll, buttons…), kept as data so the chat can draw them like WhatsApp does.
// Stored in `msg_messages.media_meta.rich`; the plain text stays in `content` as the fallback (previews, search, copy).
export type Rich =
  | { kind: "location"; lat: number; lng: number; name?: string; address?: string; live?: boolean }
  | { kind: "contacts"; items: { name: string; phones: string[] }[] }
  | { kind: "poll"; question: string; options: string[] }
  | { kind: "card"; icon: string; title: string; lines: string[]; buttons: string[] };

const num = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Reads a stored value back safely (it came from a database column). */
export function asRich(value: unknown): Rich | null {
  const r = value as any;
  if (!r || typeof r !== "object") return null;
  const strs = (a: unknown, max = 20): string[] => (Array.isArray(a) ? a.filter((x) => typeof x === "string" && x).slice(0, max) : []);
  if (r.kind === "location") {
    const lat = num(r.lat);
    const lng = num(r.lng);
    if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { kind: "location", lat, lng, name: typeof r.name === "string" ? r.name : undefined, address: typeof r.address === "string" ? r.address : undefined, live: !!r.live };
  }
  if (r.kind === "contacts" && Array.isArray(r.items)) {
    const items = r.items.slice(0, 10).map((c: any) => ({ name: typeof c?.name === "string" ? c.name : "", phones: strs(c?.phones, 5) }));
    return items.length ? { kind: "contacts", items } : null;
  }
  if (r.kind === "poll" && typeof r.question === "string") return { kind: "poll", question: r.question, options: strs(r.options, 12) };
  if (r.kind === "card" && typeof r.title === "string") return { kind: "card", icon: typeof r.icon === "string" ? r.icon : "", title: r.title, lines: strs(r.lines), buttons: strs(r.buttons, 10) };
  return null;
}

/** The OpenStreetMap tiles (zoom 16) that cover a `width`×`height` picture centred on the point, and where to put them. */
export function mapTiles(lat: number, lng: number, width: number, height: number, zoom = 16) {
  const n = 2 ** zoom;
  const x = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const left = Math.floor(x - width / 2 / 256);
  const right = Math.floor(x + width / 2 / 256);
  const top = Math.floor(y - height / 2 / 256);
  const bottom = Math.floor(y + height / 2 / 256);
  const tiles: { url: string; left: number; top: number }[] = [];
  for (let tx = left; tx <= right; tx++) {
    for (let ty = top; ty <= bottom; ty++) {
      if (ty < 0 || ty >= n) continue;
      const wrapped = ((tx % n) + n) % n;
      tiles.push({ url: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`, left: Math.round((tx - x) * 256 + width / 2), top: Math.round((ty - y) * 256 + height / 2) });
    }
  }
  return tiles;
}

export const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
