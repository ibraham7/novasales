import { createFileRoute } from "@tanstack/react-router";
import { PipelinesPanel } from "@/components/pipeline-admin/pipelines-panel";

export const Route = createFileRoute("/_authenticated/settings/pipelines")({
  head: () => ({ meta: [{ title: "إدارة قنوات المبيعات - NovaSales" }] }),
  component: PipelinesPanel,
});
