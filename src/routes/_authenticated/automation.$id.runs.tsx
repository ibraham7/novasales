import { createFileRoute, Link } from "@tanstack/react-router";
import { formatDateTime } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ArrowRight, CheckCircle2, XCircle, Clock, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RUN_STATUS_LABELS, STEP_TYPE_LABELS, actionLabel, describeStep } from "@/modules/workflow/labels";
import { Button } from "@/components/ui/button";
import { listRuns, getRunDetail } from "@/modules/workflow";

export const Route = createFileRoute("/_authenticated/automation/$id/runs")({
  head: () => ({ meta: [{ title: "سجل تشغيل الأتمتة - NovaSales" }] }),
  component: RunsPage,
});

const STATUS_ICON: Record<string, any> = {
  completed: CheckCircle2,
  failed: XCircle,
  running: Loader2,
  waiting: Clock,
  cancelled: XCircle,
};
const STATUS_COLOR: Record<string, string> = {
  completed: "text-emerald-500",
  failed: "text-red-500",
  running: "text-blue-500",
  waiting: "text-amber-500",
  cancelled: "text-slate-400",
};

function RunsPage() {
  const { id } = Route.useParams();
  const list = useServerFn(listRuns);
  const detail = useServerFn(getRunDetail);
  const q = useQuery({
    queryKey: ["runs", id],
    queryFn: () => list({ data: { workflowId: id, limit: 50 } }),
    refetchInterval: 5000,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const d = useQuery({
    queryKey: ["run", selected],
    queryFn: () => detail({ data: { runId: selected! } }),
    enabled: !!selected,
    refetchInterval: 5000,
  });

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-6 min-w-0" dir="rtl">
      <div className="flex items-center gap-3">
        <Link to="/automation/$id" params={{ id }}>
          <Button size="sm" variant="ghost">
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
        <h1 className="text-2xl font-bold">سجل التشغيل</h1>
      </div>

      {q.isLoading && <p>جارِ تحميل سجل التشغيل...</p>}
      {q.isError && (
        <div role="alert">
          تعذر تحميل السجل <Button onClick={() => q.refetch()}>إعادة المحاولة</Button>
        </div>
      )}
      {d.isError && (
        <div role="alert">
          تعذر تحميل التفاصيل <Button onClick={() => d.refetch()}>إعادة المحاولة</Button>
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
        <div data-tour="runs-list" className="min-w-0 lg:col-span-1 space-y-2">
          {(q.data?.runs ?? []).map((r: any) => {
            const Icon = STATUS_ICON[r.status] ?? Clock;
            return (
              <Card
                key={r.id}
                className={`p-3 cursor-pointer ${selected === r.id ? "ring-2 ring-primary" : ""}`}
                onClick={() => setSelected(r.id)}
              >
                <div className="flex items-center gap-2">
                  <Icon className={`h-4 w-4 ${STATUS_COLOR[r.status]}`} />
                  <Badge variant="outline">{RUN_STATUS_LABELS[r.status] ?? r.status}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(r.started_at)}
                  </span>
                </div>
                {r.error && <div className="text-xs text-red-500 mt-1">{r.error}</div>}
                <div className="text-xs text-muted-foreground mt-1">خطوات: {r.step_count}</div>
              </Card>
            );
          })}
          {q.data?.runs.length === 0 && (
            <Card className="p-6 text-center text-muted-foreground">لا توجد تشغيلات بعد.</Card>
          )}
        </div>
        <div data-tour="runs-detail" className="min-w-0 lg:col-span-2">
          {selected ? (
            <Card className="p-4">
              <h3 className="font-semibold mb-3">تفاصيل الخطوات</h3>
              <div className="space-y-2">
                {(d.data?.steps ?? []).map((s: any) => {
                  const view = describeStep(s);
                  return (
                  <div
                    key={s.id}
                    className="border-l-2 pr-3"
                    style={{
                      borderColor:
                        view.tone === "ok"
                          ? "#10b981"
                          : view.tone === "failed"
                            ? "#ef4444"
                            : "#f59e0b",
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">#{s.step_index}</Badge>
                      <span className="text-xs">{STEP_TYPE_LABELS[s.step_type] ?? s.step_type}</span>
                      {s.action && <Badge>{actionLabel(s.action)}</Badge>}
                      <Badge
                        variant={
                          view.tone === "ok"
                            ? "default"
                            : view.tone === "failed"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        {view.badge}
                      </Badge>
                    </div>
                    {view.detail && <div className={`text-xs mt-1 ${view.tone === "failed" ? "text-red-500" : "text-muted-foreground"}`}>{view.detail}</div>}
                    {s.output && Object.keys(s.output).length > 0 && (
                      <pre className="text-xs bg-muted p-2 rounded mt-1 overflow-auto">
                        {JSON.stringify(s.output, null, 2)}
                      </pre>
                    )}
                  </div>
                  );
                })}
              </div>
            </Card>
          ) : (
            <Card className="p-8 text-center text-muted-foreground">
              اختر تشغيلاً لعرض التفاصيل.
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
