// ينزّل من القديم فقط الملفات الناقصة أو المختلفة بالحجم ويرفعها للجديد (لا يعيد تنزيل ما نُسخ، حفاظاً على حد التنزيل).
import { readFileSync } from "node:fs";
const { OLD_URL, OLD_KEY, NEW_URL, NEW_KEY } = process.env;
for (const [k, v] of Object.entries({ OLD_URL, OLD_KEY, NEW_URL, NEW_KEY })) if (!v) throw new Error(`${k} غير موجود`);
const rows = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const id = (r) => `${r.bucket}\n${r.name}`;
const have = new Map(rows("/work/files-new.ndjson").map((r) => [id(r), r.size]));
const todo = rows("/work/files-old.ndjson").filter((r) => have.get(id(r)) !== r.size);
const bytes = todo.reduce((n, r) => n + Number(r.size ?? 0), 0);
console.log(`ملفات للنسخ: ${todo.length} (${(bytes / 1048576).toFixed(0)} MB)`);
const auth = (key) => ({ apikey: key, ...(key.startsWith("sb_") ? {} : { Authorization: `Bearer ${key}` }) });
const path = (r) => [r.bucket, ...r.name.split("/")].map(encodeURIComponent).join("/");
let done = 0, failed = 0;
async function copy(r) {
  for (let attempt = 1; ; attempt++) {
    try {
      const down = await fetch(`${OLD_URL}/storage/v1/object/${path(r)}`, { headers: auth(OLD_KEY), signal: AbortSignal.timeout(180000) });
      if (!down.ok) throw new Error(`تنزيل ${down.status}`);
      const body = Buffer.from(await down.arrayBuffer());
      if (r.size != null && body.length !== Number(r.size)) throw new Error("الحجم مختلف");
      const up = await fetch(`${NEW_URL}/object/${path(r)}`, { method: "POST", body, headers: { ...auth(NEW_KEY), "Content-Type": r.type || "application/octet-stream", "Cache-Control": r.cache || "max-age=3600", "x-upsert": "true" }, signal: AbortSignal.timeout(180000) });
      if (!up.ok) throw new Error(`رفع ${up.status} ${(await up.text()).slice(0, 120)}`);
      if (++done % 200 === 0) console.log(`  ${done}/${todo.length}`);
      return;
    } catch (e) {
      if (attempt < 3) { await new Promise((ok) => setTimeout(ok, attempt * 2000)); continue; }
      failed++; console.error(`فشل: ${r.bucket}/${r.name}: ${e.message}`); return;
    }
  }
}
const queue = todo.values();
await Promise.all(Array.from({ length: 4 }, async () => { for (const r of queue) await copy(r); }));
console.log(`نُسخ ${done}، فشل ${failed}`);
process.exit(failed ? 1 : 0);
