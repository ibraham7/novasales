import { createFileRoute, Link } from "@tanstack/react-router";
import { formatDateTime } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { CampaignAbout } from "@/components/campaigns/campaign-about";
import { getCampaign } from "@/modules/campaigns";

export const Route = createFileRoute("/_authenticated/campaigns/$id")({
  head: () => ({ meta: [{ title: "تفاصيل الحملة - NovaSales" }] }),
  component: DetailPage,
});

const STATUS_COLOR: Record<string, string> = {
  queued: "bg-slate-500",
  sending: "bg-blue-500",
  sent: "bg-blue-500",
  delivered: "bg-emerald-500",
  read: "bg-emerald-600",
  failed: "bg-red-500",
  skipped: "bg-slate-400",
};

function DetailPage() {
  const { id } = Route.useParams();
  const get = useServerFn(getCampaign);
  const q = useQuery({
    queryKey: ["campaign", id],
    queryFn: () => get({ data: { id } }),
    refetchInterval: 5000,
  });
  const [filter, setFilter] = useState("");
  // A campaign from several numbers: which one wrote to each customer.
  const senders = q.data?.senders ?? [];
  const senderName = (r: any) => (senders.length > 1 ? senders.find((s) => s.id === r.variables?.account_id)?.name : undefined);

  const c = q.data?.campaign;
  const s = c?.stats ?? {};
  const recipients = (q.data?.recipients ?? []).filter(
    (r: any) => !filter || r.phone.includes(filter) || (senderName(r) ?? "").includes(filter) || (r.variables?.name ?? "").includes(filter),
  );

  return (
    <div className="p-3 sm:p-6 lg:p-3 sm:p-6 lg:p-8 space-y-6 min-w-0 min-w-0" dir="rtl">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/campaigns">
          <Button size="sm" variant="ghost">
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
        <h1 className="text-2xl font-bold">{c?.name ?? "..."}</h1>
        {c && (
          <Badge>
            {
              (
                {
                  draft: "مسودة",
                  scheduled: "مجدولة",
                  running: "قيد التشغيل",
                  paused: "متوقفة",
                  completed: "منتهية",
                  cancelled: "ملغاة",
                  failed: "فشلت",
                } as Record<string, string>
              )[c.status]
            }
          </Badge>
        )}
        {c && q.data?.canManage && c.kind !== "outbound" && (c.status === "draft" || Number(s.total) > 0) && (
          <Button asChild size="sm" variant="outline" className="sm:mr-auto">
            {c.status === "draft" ? (
              <Link to="/campaigns/new" search={{ draft: c.id }}>متابعة التعديل</Link>
            ) : (
              <Link to="/campaigns/new" search={{ rest: c.id }}>إرسال للمتبقي</Link>
            )}
          </Button>
        )}
      </div>

      {q.isPending && <Card className="p-8">جارٍ التحميل…</Card>}
      {q.isError && (
        <Card className="p-8 text-destructive">
          تعذر تحميل البيانات. <Button onClick={() => q.refetch()}>إعادة المحاولة</Button>
        </Card>
      )}
      {!q.isPending && !q.isError && c && (
        <>
          <div data-tour="cdet-stats" className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            {[
              { l: "الإجمالي", v: s.total ?? 0 },
              { l: "في الطابور", v: s.queued ?? 0 },
              { l: "مُرسل", v: s.sent ?? 0 },
              { l: "مُسلّم", v: s.delivered ?? 0 },
              { l: "مقروء", v: s.read ?? 0 },
              { l: "فاشل", v: s.failed ?? 0 },
            ].map((k) => (
              <Card key={k.l} className="p-4">
                <div className="text-xs text-muted-foreground">{k.l}</div>
                <div className="text-2xl font-bold mt-1">{k.v}</div>
              </Card>
            ))}
          </div>

          {c?.error && <Card className="p-4 text-destructive">{c.error}</Card>}
          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">إعدادات الحملة</h2>
            <CampaignAbout about={q.data.about} campaign={c} />
            {senders.length > 1 && (
              <p className="text-sm text-muted-foreground">
                {senders.map((s, i) => {
                  const own = (q.data?.recipients ?? []).filter((r: any) => r.variables?.account_id === s.id);
                  return (
                    <span key={s.id}>
                      {i > 0 && "، "}«<bdi>{s.name}</bdi>» أرسل {own.filter((r: any) => ["sent", "delivered", "read"].includes(r.status)).length} من {own.length}
                    </span>
                  );
                })}
              </p>
            )}
          </Card>
          <Card className="p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
              <h2 data-tour="cdet-recipients" className="font-semibold">المستلمون</h2>
              <Input
                placeholder="بحث..."
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="w-full sm:w-64"
              />
            </div>
            <div className="space-y-1 max-h-[500px] overflow-auto">
              {recipients.map((r: any) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center gap-2 sm:gap-3 py-2 border-b last:border-0 break-all"
                >
                  <Badge className={STATUS_COLOR[r.status]}>
                    {
                      (
                        {
                          queued: "في الطابور",
                          sending: "جارٍ الإرسال",
                          sent: "مرسل",
                          delivered: "مسلم",
                          read: "مقروء",
                          failed: "فشل",
                          skipped: "متجاوز",
                        } as Record<string, string>
                      )[r.status]
                    }
                  </Badge>
                  <span className="font-mono text-sm">{r.phone}</span>
                  <span className="text-sm text-muted-foreground">{r.variables?.name ?? ""}</span>
                  {senderName(r) && <Badge variant="outline" className="font-normal"><span>من <bdi>{senderName(r)}</bdi></span></Badge>}
                  {r.error && <span className="text-xs text-red-500 mr-auto">{r.error}</span>}
                  {r.sent_at && (
                    <span className="text-xs text-muted-foreground mr-auto">
                      {formatDateTime(r.sent_at)}
                    </span>
                  )}
                </div>
              ))}
              {recipients.length === 0 && (
                <div className="text-center text-muted-foreground py-8">لا مستلمون بعد.</div>
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
