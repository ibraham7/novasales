import { sealSecret } from "@/modules/integrations/secret-box.server";
import { checkKey } from "./gemini";
import { forgetAiSwitch } from "./worker.server";

/**
 * The organization's Gemini key: the assistant answers with it, and Claude's connection writes voice notes out with it. It is checked with
 * Google first, then kept encrypted. Removing it also switches the assistant off.
 */
export async function storeGeminiKey(input: { db: any; organizationId: string; userId: string; key: string | null; model: string }): Promise<{ error: { code?: string; message: string } | null }> {
  const { db, organizationId, userId, key } = input;
  let patch: Record<string, unknown> = { api_key_sealed: null, enabled: false };
  if (key) {
    if (/\s/.test(key)) throw new Error("المفتاح فيه فراغات؛ انسخه من جديد");
    await checkKey(key, input.model);
    patch = { api_key_sealed: await sealSecret(key), last_error: null, last_error_at: null };
  }
  const { error } = await db.from("ai_reply_settings").upsert({ organization_id: organizationId, ...patch, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
  if (error) return { error };
  await db.from("platform_audit_log").insert({ action: key ? "ai_reply.key_saved" : "ai_reply.key_removed", actor_user_id: userId, organization_id: organizationId, target_type: "ai_reply", target_id: organizationId, metadata: {} });
  forgetAiSwitch(organizationId);
  return { error: null };
}
