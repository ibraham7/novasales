import { createFileRoute } from "@tanstack/react-router";
import { ConversionsPanel } from "@/components/pipeline-admin/conversions-panel";

export const Route = createFileRoute("/_authenticated/settings/conversions")({
  head: () => ({ meta: [{ title: "تحويلات الإعلانات - NovaSales" }] }),
  component: ConversionsPanel,
});
