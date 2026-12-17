// Day separators for chats (like WhatsApp): «اليوم» / «أمس» / weekday for the last week / full date for older ones.
export function dayKey(iso: string | undefined): string {
  return iso ? new Date(iso).toDateString() : "";
}

export function dayLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000);
  if (days === 0) return "اليوم";
  if (days === 1) return "أمس";
  if (days > 1 && days < 7) return date.toLocaleDateString("ar", { weekday: "long" });
  return date.toLocaleDateString("ar", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}
