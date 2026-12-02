import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarDays, CheckCircle2, Clock, KanbanSquare, MessageSquare, Ticket } from "lucide-react";
import { getMyToday } from "@/modules/home/home.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/home")({
  head: () => ({ meta: [{ title: "اليوم - NovaSales" }] }),
  component: HomePage,
});

const time = (iso: string, tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const ago = (iso: string | null) => {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `منذ ${minutes} د`;
  if (minutes < 1440) return `منذ ${Math.round(minutes / 60)} س`;
  return `منذ ${Math.round(minutes / 1440)} يوم`;
};

function Stat({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</span>
        <div>
          <div className="text-2xl font-bold tabular-nums">{value}</div>
          <div className="text-xs text-muted-foreground">{label}</div>
        </div>
      </CardContent>
    </Card>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-4 text-center text-sm text-muted-foreground">{children}</p>;
}

function HomePage() {
  const fn = useServerFn(getMyToday);
  const q = useQuery({ queryKey: ["my-today"], queryFn: () => fn(), refetchInterval: 60_000 });

  if (q.isPending) return <div className="p-6 text-sm text-muted-foreground">جارٍ التحميل...</div>;
  if (q.isError)
    return (
      <div role="alert" className="space-y-3 p-6 text-center">
        <p>تعذر تحميل صفحتك. أعد المحاولة.</p>
        <Button variant="outline" onClick={() => q.refetch()}>
          إعادة المحاولة
        </Button>
      </div>
    );
  const d = q.data;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const greeting = hour < 12 ? "صباح الخير" : hour < 18 ? "مساء الخير" : "مساء النور";

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-3 sm:p-6" dir="rtl">
      <header data-tour="home-greeting">
        <h1 className="text-2xl font-bold">
          {greeting}
          {d.name ? `، ${d.name}` : ""}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">هذا ملخص شغلك اليوم: من ينتظر ردّك، ومواعيدك، وما تحتاج متابعته.</p>
      </header>

      <section data-tour="home-stats" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="رسائل بانتظارك" value={d.counts.unreadMessages} icon={<MessageSquare className="h-5 w-5" />} />
        <Stat label="تذاكري المفتوحة" value={d.counts.openTickets} icon={<Ticket className="h-5 w-5" />} />
        <Stat label={d.calendarOn ? "مواعيد اليوم" : "مهام اليوم"} value={d.calendarOn ? d.counts.meetingsToday : d.counts.tasksDue} icon={<CalendarDays className="h-5 w-5" />} />
        <Stat label="تذاكر جديدة هذا الأسبوع" value={d.counts.newThisWeek} icon={<KanbanSquare className="h-5 w-5" />} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card data-tour="home-unread">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageSquare className="h-4 w-4" /> رسائل بانتظارك
              {d.counts.unreadTickets > 0 && <Badge variant="destructive">{d.counts.unreadTickets}</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {d.unread.length === 0 ? (
              <Empty>لا رسائل جديدة. أحسنت!</Empty>
            ) : (
              d.unread.map((u) => (
                <Link key={u.oppId} to="/pipeline/$oppId" params={{ oppId: u.oppId }} className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{u.name}</div>
                    {u.preview && <div className="truncate text-xs text-muted-foreground">{u.preview}</div>}
                  </div>
                  <div className="shrink-0 text-end text-xs text-muted-foreground">
                    <Badge variant="destructive" className="mb-1">{u.count}</Badge>
                    <div>{ago(u.at)}</div>
                  </div>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card data-tour="home-meetings">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarDays className="h-4 w-4" /> مواعيد اليوم
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {!d.calendarOn ? (
              <Empty>التقويم غير مفعّل لمؤسستك.</Empty>
            ) : d.meetings.length === 0 ? (
              <Empty>لا مواعيد لك اليوم.</Empty>
            ) : (
              d.meetings.map((m) => (
                <Link key={m.id} to="/calendar" className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted">
                  <div className="w-24 shrink-0 text-sm font-semibold tabular-nums" dir="ltr">
                    {time(m.startsAt, d.timezone)} - {time(m.endsAt, d.timezone)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{m.contactName || m.title || "موعد"}</div>
                    <div className="truncate text-xs text-muted-foreground">{m.typeName ?? m.title ?? ""}</div>
                  </div>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card data-tour="home-tasks">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <CheckCircle2 className="h-4 w-4" /> مهام ومتابعات اليوم
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {d.tasks.length === 0 ? (
              <Empty>لا مهام مستحقة اليوم.</Empty>
            ) : (
              d.tasks.map((t) => (
                <div key={t.id} className="flex items-center gap-3 rounded-lg p-2">
                  <div className="min-w-0 flex-1 truncate">{t.title}</div>
                  <Badge variant={t.overdue ? "destructive" : "secondary"}>{t.overdue ? "متأخرة" : "اليوم"}</Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card data-tour="home-stale">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="h-4 w-4" /> تذاكر راكدة
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {d.stale.length === 0 ? (
              <Empty>لا تذاكر راكدة. كل تذاكرك فيها حركة حديثة.</Empty>
            ) : (
              <>
                <p className="px-2 pb-1 text-xs text-muted-foreground">تذاكر بلا أي نشاط منذ 3 أيام أو أكثر. تابعها قبل أن تضيع.</p>
                {d.stale.map((s) => (
                  <Link key={s.oppId} to="/pipeline/$oppId" params={{ oppId: s.oppId }} className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted">
                    <div className="min-w-0 flex-1 truncate font-medium">{s.name}</div>
                    <div className="shrink-0 text-xs text-muted-foreground">{ago(s.updatedAt)}</div>
                  </Link>
                ))}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <section data-tour="home-shortcuts" className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/chat">
            <MessageSquare className="ml-1 h-4 w-4" /> المحادثات
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/pipeline">
            <KanbanSquare className="ml-1 h-4 w-4" /> المراحل
          </Link>
        </Button>
        {d.calendarOn && (
          <Button asChild variant="outline">
            <Link to="/calendar">
              <CalendarDays className="ml-1 h-4 w-4" /> التقويم
            </Link>
          </Button>
        )}
      </section>
    </div>
  );
}
