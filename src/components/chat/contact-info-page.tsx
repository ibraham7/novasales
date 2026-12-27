import { toast } from "sonner";
import { ArrowRight, Copy, MessageCircle, Phone } from "lucide-react";
import { adName, asAds } from "@/modules/messaging/ad-source";
import { OpportunityPanel } from "@/components/crm/opportunity-panel";

/** WhatsApp Business style "contact info" page: big picture, name, quick actions, summary cards, then the full editable panel. */
export function ContactInfoPage({
  chatId,
  data,
  title,
  phone,
  avatarUrl,
  onClose,
}: {
  chatId: string;
  data: any;
  title: string;
  phone: string;
  avatarUrl?: string | null;
  onClose: () => void;
}) {
  const o = data.opportunity;
  const ads = asAds(o?.ads);
  const rows: [string, React.ReactNode][] = [
    [
      "المرحلة",
      o?.stage_name ? (
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: o.stage_color ?? "#94a3b8" }} />
          {o.stage_name}
        </span>
      ) : (
        "—"
      ),
    ],
    ["المندوب", data.owner?.name ?? "غير موزّع"],
    ["القسم", data.department?.name ?? "—"],
    ["المصدر", o?.source ?? "—"],
    ...(ads.length ? [["الإعلان", ads.map(adName).join("، ")] as [string, React.ReactNode]] : []),
  ];

  return (
    <div className="xl:hidden fixed inset-0 z-[70] bg-background overflow-y-auto" dir="rtl">
      <div className="sticky top-0 z-10 h-14 px-2 flex items-center gap-2 border-b bg-background">
        <button type="button" onClick={onClose} aria-label="رجوع" className="h-10 w-10 rounded-full hover:bg-muted flex items-center justify-center">
          <ArrowRight className="h-5 w-5" />
        </button>
        <span className="font-semibold">معلومات جهة الاتصال</span>
      </div>

      <div className="flex flex-col items-center px-4 pt-6 pb-4">
        <div className="relative h-28 w-28 overflow-hidden rounded-full bg-primary/10 text-primary flex items-center justify-center text-4xl font-semibold">
          {String(title).charAt(0).toUpperCase()}
          {avatarUrl && (
            <img src={avatarUrl} alt="" referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />
          )}
        </div>
        <div className="mt-3 text-xl font-semibold text-center">{title}</div>
        <div className="text-sm text-muted-foreground font-mono" dir="ltr">+{phone}</div>
      </div>

      <div className="grid grid-cols-3 gap-2 px-4">
        <button type="button" onClick={onClose} className="rounded-2xl bg-muted py-3 flex flex-col items-center gap-1 text-xs">
          <MessageCircle className="h-5 w-5" /> رسالة
        </button>
        <a href={`tel:+${phone}`} className="rounded-2xl bg-muted py-3 flex flex-col items-center gap-1 text-xs">
          <Phone className="h-5 w-5" /> اتصال
        </a>
        <button
          type="button"
          onClick={() => void navigator.clipboard?.writeText(`+${phone}`).then(() => toast.success("تم نسخ الرقم"), () => toast.error("تعذر نسخ الرقم"))}
          className="rounded-2xl bg-muted py-3 flex flex-col items-center gap-1 text-xs"
        >
          <Copy className="h-5 w-5" /> نسخ الرقم
        </button>
      </div>

      <div className="mx-4 mt-4 rounded-2xl bg-muted/50 divide-y">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between px-4 py-3 text-sm gap-4">
            <span className="shrink-0 text-muted-foreground">{label}</span>
            <span className="min-w-0 break-words text-end font-medium">{value}</span>
          </div>
        ))}
      </div>

      <div className="mx-4 mt-4 mb-6 rounded-2xl border overflow-hidden">
        <div className="h-[80vh]">
          <OpportunityPanel chatId={chatId} data={data} />
        </div>
      </div>
    </div>
  );
}
