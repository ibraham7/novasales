import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PhoneCall } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { listCalls } from "@/modules/calls/calls.functions";
import { CALL_STATUSES, CALL_STATUS_LABELS, formatDuration, type CallStatus } from "@/modules/calls/call-model";

export const Route = createFileRoute("/_authenticated/calls")({
  head: () => ({ meta: [{ title: "المكالمات - NovaSales" }, { name: "description", content: "سجل المكالمات مع العملاء عبر واتساب." }] }),
  component: CallsPage,
});

const TONE: Record<CallStatus, string> = {
  requested: "bg-muted text-foreground",
  ringing: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  in_call: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  answered: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  no_answer: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  busy: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  failed: "bg-destructive/15 text-destructive",
  cancelled: "bg-muted text-muted-foreground",
};

const when = (iso: string) => new Intl.DateTimeFormat("ar", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

function CallsPage() {
  const listFn = useServerFn(listCalls);
  const [status, setStatus] = useState<CallStatus | "">("");
  const [caller, setCaller] = useState("");
  const q = useQuery({
    queryKey: ["calls", status, caller],
    queryFn: () => listFn({ data: { status: status || undefined, callerId: caller || undefined } }),
    refetchInterval: 15_000,
  });
  const calls = (q.data?.calls ?? []) as any[];
  const seesOthers = !!q.data && q.data.visibility !== "own";
  // The people in the list, for the supervisor's filter (while one is chosen, the list holds that person).
  const callers = useMemo(() => {
    const byId = new Map<string, string>();
    for (const c of calls) if (c.caller_user_id) byId.set(c.caller_user_id, c.caller_name || "بلا اسم");
    return [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1], "ar"));
  }, [calls]);

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-4 min-w-0" dir="rtl">
      <div className="flex items-center gap-3">
        <PhoneCall className="h-7 w-7 text-primary" />
        <div>
          <h1 className="text-2xl font-bold">المكالمات</h1>
          <p className="text-xs text-muted-foreground">{seesOthers ? "مكالمات الفريق من رقم واتساب الشركة" : "مكالماتك مع العملاء من رقم واتساب الشركة"}</p>
        </div>
      </div>
      <Card className="flex flex-wrap items-center gap-2 p-3">
        <select aria-label="الحالة" value={status} onChange={(e) => setStatus(e.target.value as CallStatus | "")} className="h-9 rounded-md border bg-transparent px-2 text-sm">
          <option value="">كل الحالات</option>
          {CALL_STATUSES.map((s) => <option key={s} value={s}>{CALL_STATUS_LABELS[s]}</option>)}
        </select>
        {seesOthers && (
          <select aria-label="الموظف" value={caller} onChange={(e) => setCaller(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm">
            <option value="">كل الموظفين</option>
            {callers.map(([cid, name]) => <option key={cid} value={cid}>{name}</option>)}
          </select>
        )}
        <span className="ms-auto text-xs text-muted-foreground">{calls.length} مكالمة</span>
      </Card>
      {q.isError ? (
        <Card role="alert" className="space-y-2 p-6 text-center"><p>{(q.error as Error).message || "تعذر تحميل المكالمات"}</p><Button onClick={() => q.refetch()}>إعادة المحاولة</Button></Card>
      ) : q.isLoading ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">جارِ التحميل...</Card>
      ) : calls.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">لا توجد مكالمات بعد. اضغط «اتصال» في صفحة التذكرة أو المحادثة.</Card>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-3 text-start font-medium">الوقت</th>
                {seesOthers && <th className="p-3 text-start font-medium">الموظف</th>}
                <th className="p-3 text-start font-medium">العميل</th>
                <th className="p-3 text-start font-medium">الحالة</th>
                <th className="p-3 text-start font-medium">المدة</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="whitespace-nowrap p-3">{when(c.started_at)}</td>
                  {seesOthers && <td className="p-3">{c.caller_name || "—"}</td>}
                  <td className="p-3">
                    {c.opportunity_id ? (
                      <Link to="/pipeline/$oppId" params={{ oppId: c.opportunity_id }} className="font-medium hover:underline">{c.contact_name || c.phone}</Link>
                    ) : (
                      <span className="font-medium">{c.contact_name || c.phone}</span>
                    )}
                    <div dir="ltr" className="text-end text-xs text-muted-foreground">+{c.phone}</div>
                  </td>
                  <td className="p-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[c.status as CallStatus] ?? ""}`}>{CALL_STATUS_LABELS[c.status as CallStatus] ?? c.status}</span>
                    {c.failure_reason && <div className="mt-1 text-xs text-muted-foreground">{c.failure_reason}</div>}
                  </td>
                  <td className="p-3 tabular-nums">{formatDuration(c.duration_seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
