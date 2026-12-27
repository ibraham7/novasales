import { createServerFn } from "@tanstack/react-start";
import { z } from "@/lib/validation";
import { campaignAccess } from "./access.server";
import { CAPTION_MAX, encodeAttachment, parseAttachment, type Attachment } from "./attachment";

const AttachmentFile = z.object({
  kind: z.enum(["image", "video", "document", "sticker"]),
  path: z.string().min(1).max(300),
  name: z.string().trim().min(1).max(150),
});

/** A signed link so the browser sends the file straight to storage. */
export const createTemplateUpload = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    AttachmentFile.omit({ path: true }).extend({ size: z.number().int().positive() }).parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId } = await campaignAccess("manage");
    const { createUpload } = await import("./attachment.server");
    return createUpload(organizationId, data);
  });

/** Checks the uploaded file. A video may answer «working»: the page asks again until it is ready. */
export const prepareTemplateAttachment = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => AttachmentFile.parse(d))
  .handler(async ({ data }) => {
    const { organizationId } = await campaignAccess("manage");
    const { prepareAttachment } = await import("./attachment.server");
    return prepareAttachment(organizationId, data);
  });

export const listTemplates = createServerFn({ method: "GET" }).handler(async () => {
  const { organizationId, db, canManage } = await campaignAccess();
  const { data, error } = await db
    .from("cmp_templates")
    .select("*")
    .eq("organization_id", organizationId)
    .order("updated_at", { ascending: false });
  if (error) throw new Error("تعذر حفظ أو تحميل القوالب؛ قد يكون القالب مستخدمًا في حملة");
  const files = new Map<string, Attachment>();
  for (const t of data ?? []) {
    const attachment = parseAttachment(t.media_url);
    if (attachment) files.set(t.id, attachment);
  }
  const links = new Map<string, string>();
  if (files.size) {
    const { data: signed } = await db.storage
      .from("crm-files")
      .createSignedUrls([...new Set([...files.values()].map((a) => a.path))], 3600);
    for (const row of signed ?? []) if (row.path && row.signedUrl) links.set(row.path, row.signedUrl);
  }
  const templates = (data ?? []).map((t: any) => {
    const a = files.get(t.id);
    return { ...t, attachment: a ? { kind: a.kind, name: a.name, url: links.get(a.path) ?? null } : null };
  });
  return { templates: templates as any[], canManage };
});

export const saveTemplate = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(1).max(200),
        body: z.string().trim().min(1),
        // Left out: the attachment stays as it is. Null: it is removed.
        attachment: AttachmentFile.nullable().optional(),
        variables: z.array(z.string()).default([]),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { organizationId, db, access } = await campaignAccess("manage");
    const userId = access.userId;
    let mediaUrl: string | null = null;
    if (data.attachment) {
      const { prepareAttachment } = await import("./attachment.server");
      const ready = await prepareAttachment(organizationId, data.attachment);
      if (ready.state !== "ready")
        throw new Error(ready.state === "failed" ? ready.error : "الفيديو ما زال قيد التجهيز؛ انتظر قليلاً");
      mediaUrl = encodeAttachment(ready.attachment);
    } else if (data.attachment === undefined && data.id) {
      const { data: current, error } = await db
        .from("cmp_templates")
        .select("media_url")
        .eq("id", data.id)
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (error || !current) throw new Error("القالب غير موجود في مؤسستك");
      mediaUrl = current.media_url ?? null;
    }
    const kind = parseAttachment(mediaUrl)?.kind;
    if (kind && kind !== "sticker" && data.body.length > CAPTION_MAX)
      throw new Error(`النص مع المرفق يجب ألا يتجاوز ${CAPTION_MAX} حرفًا`);
    const row: Record<string, any> = {
      organization_id: organizationId,
      name: data.name,
      body: data.body,
      media_url: mediaUrl,
      variables: data.variables,
    };
    if (data.id) {
      const { error } = await db
        .from("cmp_templates")
        .update(row)
        .eq("id", data.id)
        .eq("organization_id", organizationId)
        .select("id")
        .single();
      if (error) throw new Error("تعذر حفظ أو تحميل القوالب؛ قد يكون القالب مستخدمًا في حملة");
      return { id: data.id };
    }
    row.created_by = userId;
    const { data: created, error } = await db
      .from("cmp_templates")
      .insert(row)
      .select("id")
      .single();
    if (error) throw new Error("تعذر حفظ أو تحميل القوالب؛ قد يكون القالب مستخدمًا في حملة");
    return { id: created.id };
  });

export const deleteTemplate = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId, db } = await campaignAccess("manage");
    const { error } = await db
      .from("cmp_templates")
      .delete()
      .eq("id", data.id)
      .eq("organization_id", organizationId);
    if (error) throw new Error("تعذر حفظ أو تحميل القوالب؛ قد يكون القالب مستخدمًا في حملة");
    return { ok: true };
  });

export const listTemplateVersions = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ templateId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { organizationId, db } = await campaignAccess();
    const { data: rows, error } = await db
      .from("cmp_template_versions")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("template_id", data.templateId)
      .order("version", { ascending: false });
    if (error) throw new Error("تعذر حفظ أو تحميل القوالب؛ قد يكون القالب مستخدمًا في حملة");
    return { versions: (rows ?? []) as any[] };
  });
