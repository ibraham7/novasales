import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCloudWebhook } from "../src/modules/channels/whatsapp/cloud.webhook";

const hook = (msg: Record<string, unknown>) => ({
  entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1", display_phone_number: "905550000000" }, contacts: [{ wa_id: "905551112233", profile: { name: "علي" } }], messages: [{ id: "m1", from: "905551112233", timestamp: "1760000000", ...msg }] } }] }],
});
const textOfFirst = (msg: Record<string, unknown>) => {
  const e = normalizeCloudWebhook(hook(msg)).events[0] as any;
  return e?.message?.text as string;
};

test("official API: location, contacts, order and unsupported are shown, not empty", () => {
  assert.match(textOfFirst({ type: "location", location: { latitude: 41, longitude: 29, name: "العيادة" } }), /maps\.google\.com\/\?q=41,29/);
  assert.match(textOfFirst({ type: "contacts", contacts: [{ name: { formatted_name: "ليان" }, phones: [{ phone: "+90555" }] }] }), /ليان · \+90555/);
  assert.match(textOfFirst({ type: "order", order: { text: "بدي", product_items: [{}, {}] } }), /2 عنصر/);
  assert.match(textOfFirst({ type: "unsupported" }), /غير مدعومة/);
  assert.equal(textOfFirst({ type: "text", text: { body: "مرحبا" } }), "مرحبا");
});
