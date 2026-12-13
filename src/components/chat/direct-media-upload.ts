import { supabase } from "@/integrations/supabase/client";

/** Bigger files go straight to storage from the browser; smaller ones still travel as base64. */
export const DIRECT_UPLOAD_OVER_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024;
export const MAX_ATTACHMENT_LABEL = "200MB";

export async function uploadChatMediaDirect(
  createUrl: (args: { data: { chatId: string; fileName: string } }) => Promise<{ path: string; token: string }>,
  chatId: string,
  file: File,
): Promise<string> {
  const up = await createUrl({ data: { chatId, fileName: file.name } });
  if (!up?.path || !up?.token) throw new Error("فشل تجهيز رابط الرفع");
  const { error } = await supabase.storage
    .from("crm-files")
    .uploadToSignedUrl(up.path, up.token, file, { contentType: file.type || "application/octet-stream", upsert: false });
  if (error) throw new Error(error.message || "فشل رفع الملف");
  return up.path;
}
