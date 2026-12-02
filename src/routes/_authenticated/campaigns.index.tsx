import { useState } from "react";
import { Input } from "@/components/ui/input";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "@/lib/toast";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { Megaphone, Plus, Play, Pause, XCircle, Trash2, FileText } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  listCampaigns,
  launchCampaign,
  controlCampaign,
  deleteCampaign,
  processCampaignJobs,
} from "@/modules/campaigns";

export const Route = createFileRoute("/_authenticated/campaigns/")({
  head: () => ({
    meta: [
      { title: "الحملات - NovaSales" },
      { name: "description", content: "إدارة وإطلاق حملات البث على واتساب." },
    ],
  }),
  component: CampaignsPage,
});

const STATUS_LABEL: Record<string, string> = {
  draft: "مسودة",
  scheduled: "مجدولة",
  running: "قيد التشغيل",
  paused: "متوقفة",
  completed: "منتهية",
  cancelled: "ملغاة",
  failed: "فشلت",
};
const STATUS_COLOR: Record<string, string> = {
  draft: "bg-slate-500",
  scheduled: "bg-amber-500",
  running: "bg-blue-500",
  paused: "bg-orange-500",
  completed: "bg-emerald-500",
  cancelled: "bg-slate-400",
  failed: "bg-red-500",
};

function CampaignsPage() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const process = useServerFn(processCampaignJobs);
  const processMut = useMutation({
    mutationFn: () => process(),
    onSuccess: () => {
      toast.success("تمت معالجة الحملات الجاهزة");
      qc.invalidateQueries({ queryKey: ["campaigns"] });
    },
    onError: (e: any) => toast.error(e.message),
  });
  const qc = useQueryClient();
  const nav = useNavigate();
  const list = useServerFn(listCampaigns);
  const launch = useServerFn(launchCampaign);
  const control = useServerFn(controlCampaign);
  const del = useServerFn(deleteCampaign);
  const q = useQuery({ queryKey: ["campaigns"], queryFn: () => list(), refetchInterval: 10000 });

  const launchMut = useMutation({
    mutationFn: (v: { id: string; sendNow: boolean }) => launch({ data: v }),
    onSuccess: () => {
      toast.success("الحملة جاهزة؛ اضغط معالجة الحملات أو انتظر التشغيل الدوري");
      qc.invalidateQueries({ queryKey: ["campaigns"] });
    },
    onError: (e: any) => toast.error(e.message),
  });
  const ctlMut = useMutation({
    mutationFn: (v: { id: string; action: "pause" | "resume" | "cancel" }) => control({ data: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["campaigns"] }),
    onError: (e: any) => toast.error(e.message),
  });
  const delMut = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: () => {
      toast.success("تم الحذف");
      qc.invalidateQueries({ queryKey: ["campaigns"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  // Search ignores letter case and surrounding spaces.
  const term = search.trim().toLocaleLowerCase();
  const matches = (c: any) => String(c.name).toLocaleLowerCase().includes(term) && (!status || c.status === status);

  const busy = launchMut.isPending || ctlMut.isPending || delMut.isPending || processMut.isPending;
  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-6 min-w-0" dir="rtl">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex items-center gap-3">
          <Megaphone className="h-7 w-7 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">الحملات</h1>
            <p className="text-sm text-muted-foreground">بث رسائل واتساب لجمهور محدد.</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link data-tour="camp-templates" to="/campaigns/templates">
            <Button variant="outline">
              <FileText className="h-4 w-4 ml-1" /> القوالب
            </Button>
          </Link>
          <Button data-tour="camp-new" disabled={!q.data?.canManage} onClick={() => nav({ to: "/campaigns/new" })}>
            <Plus className="h-4 w-4 ml-1" /> حملة جديدة
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Input
          data-tour="camp-search"
          className="w-full sm:w-64"
          placeholder="بحث باسم الحملة"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          data-tour="camp-status"
          aria-label="حالة الحملة"
          className="border rounded-md p-2"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">كل الحالات</option>
          {Object.entries(STATUS_LABEL).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <Button variant="outline" onClick={() => q.refetch()}>
          تحديث
        </Button>
        <Button data-tour="camp-process" disabled={busy || !q.data?.canSend} onClick={() => processMut.mutate()}>
          معالجة الحملات الجاهزة
        </Button>
      </div>
      {q.isPending && <Card className="p-8">جارٍ تحميل الحملات…</Card>}
      {q.isError && (
        <Card className="p-8 text-destructive">
          تعذر تحميل الحملات.{" "}
          <Button variant="outline" onClick={() => q.refetch()}>
            إعادة المحاولة
          </Button>
        </Card>
      )}
      {!q.isPending &&
        !q.isError &&
        !(q.data?.campaigns ?? []).some(matches) && <Card className="p-8 text-center">لا توجد حملات مطابقة. أنشئ حملة جديدة للبدء.</Card>}
      <div data-tour="camp-list" className="grid gap-3">
        {(q.data?.campaigns ?? [])
          .filter(matches)
          .map((c: any) => {
            const s = c.stats ?? {};
            return (
              <Card key={c.id} data-tour="camp-card" className="p-4">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <Link
                        to="/campaigns/$id"
                        params={{ id: c.id }}
                        className="font-semibold hover:underline"
                      >
                        {c.name}
                      </Link>
                      <Badge className={STATUS_COLOR[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                      <span className="text-xs text-muted-foreground">
                        إيقاع: {c.throttle_per_minute}/دقيقة
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground mt-1 flex flex-wrap gap-3">
                      <span>الإجمالي: {s.total ?? 0}</span>
                      <span>مُرسل: {s.sent ?? 0}</span>
                      <span>مُسلّم: {s.delivered ?? 0}</span>
                      <span>مقروء: {s.read ?? 0}</span>
                      <span className="text-red-500">فاشل: {s.failed ?? 0}</span>
                    </div>
                  </div>
                  {c.status === "draft" && (
                    <Button
                      data-tour="camp-launch"
                      validate
                      size="sm"
                      disabled={busy || !q.data?.canSend}
                      onClick={() => launchMut.mutate({ id: c.id, sendNow: true })}
                    >
                      <Play className="h-3 w-3 ml-1" /> إطلاق
                    </Button>
                  )}
                  {c.status === "draft" && c.scheduled_at && (
                    <Button
                      disabled={busy || !q.data?.canSend}
                      onClick={() => launchMut.mutate({ id: c.id, sendNow: false })}
                    >
                      اعتماد الموعد
                    </Button>
                  )}
                  {c.status === "running" && (
                    <Button
                      data-tour="camp-pause"
                      size="sm"
                      variant="outline"
                      disabled={busy || !q.data?.canSend}
                      onClick={() => ctlMut.mutate({ id: c.id, action: "pause" })}
                    >
                      <Pause className="h-3 w-3 ml-1" /> إيقاف مؤقت
                    </Button>
                  )}
                  {c.status === "paused" && (
                    <Button
                      size="sm"
                      disabled={busy || !q.data?.canSend}
                      onClick={() => ctlMut.mutate({ id: c.id, action: "resume" })}
                    >
                      <Play className="h-3 w-3 ml-1" /> استئناف
                    </Button>
                  )}
                  {(c.status === "running" ||
                    c.status === "paused" ||
                    c.status === "scheduled") && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy || !q.data?.canSend}
                      aria-label="إلغاء الحملة"
                      title="إلغاء الحملة"
                      onClick={async () => {
                        if (
                          await askConfirm({
                            title: `إلغاء حملة «${c.name}»؟`,
                            description: "يتوقف الإرسال نهائيًا ولا يمكن استئنافها. الرسائل المرسلة تبقى كما هي.",
                            confirmLabel: "إلغاء الحملة",
                            destructive: true,
                          })
                        )
                          ctlMut.mutate({ id: c.id, action: "cancel" });
                      }}
                    >
                      <XCircle className="h-3 w-3" />
                    </Button>
                  )}
                  <Button
                    validate
                    size="sm"
                    variant="ghost"
                    disabled={busy || !q.data?.canManage}
                    data-tour="camp-delete"
                    aria-label="حذف الحملة"
                    onClick={async () => {
                      if (
                        await askConfirm({
                          title: `حذف حملة «${c.name}»؟`,
                          description: "تُحذف الحملة وسجل مستلميها نهائيًا.",
                          confirmLabel: "حذف",
                          destructive: true,
                        })
                      )
                        delMut.mutate(c.id);
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </Card>
            );
          })}
      </div>
    </div>
  );
}
