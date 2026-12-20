/** After an organization switch, stay on the same page but drop the part that points at one
 * record (a chat, a deal, a contact…), since that record belongs to the previous organization. */
export function sectionPath(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  const cut = parts.findIndex((p) => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p) || /^\d{4,}$/.test(p) || p.includes("@"));
  const kept = cut === -1 ? parts : parts.slice(0, cut);
  // A deal page has no list page of its own; deals live on the pipeline.
  if (cut !== -1 && kept.join("/") === "opportunities") return "/pipeline";
  return kept.length ? `/${kept.join("/")}` : "/dashboard";
}
