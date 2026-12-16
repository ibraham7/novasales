import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Bell, Loader2, Share, ShieldAlert } from "lucide-react";
import { getPushStatus, registerPushSubscription } from "@/modules/notifications/notifications.functions";
import { currentSubscription, deviceLabel, isInstalledApp, permissionState, pushSupport, subscribeThisDevice } from "@/lib/push-client";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const LATER_KEY = "ns-push-later";

type Need = "enable" | "blocked" | "install" | null;

/**
 * A screen in front of everyone who is using the site while this device is not receiving notifications.
 * A browser only grants the permission after a tap, so the screen explains and offers one big button.
 * "لاحقاً" hides it until the page is opened again.
 */
export function NotificationPrompt() {
  const statusFn = useServerFn(getPushStatus);
  const registerFn = useServerFn(registerPushSubscription);
  const [need, setNeed] = useState<Need>(null);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    try {
      if (sessionStorage.getItem(LATER_KEY)) return;
    } catch {
      /* private mode: just show it */
    }
    const status = await statusFn().catch(() => null);
    if (!status?.configured || !status.publicKey) return;
    setPublicKey(status.publicKey);
    const support = pushSupport();
    if (!support.ok) {
      if (support.reason === "ios-needs-install") setNeed("install");
      return;
    }
    const permission = permissionState();
    if (permission === "denied") return setNeed("blocked");
    if (permission === "granted" && (await currentSubscription().catch(() => null))) return;
    // Allowed before but not subscribed yet: PushSync is turning it back on; look again shortly before asking.
    if (permission === "granted") {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      if (await currentSubscription().catch(() => null)) return;
    }
    setNeed("enable");
  }, [statusFn]);

  useEffect(() => {
    // Not in the very first second after sign-in, so the page can settle.
    const timer = setTimeout(() => void check(), 1500);
    return () => clearTimeout(timer);
  }, [check]);

  const later = () => {
    try {
      sessionStorage.setItem(LATER_KEY, "1");
    } catch {
      /* ignore */
    }
    setNeed(null);
  };

  const enable = async () => {
    if (!publicKey) return;
    setBusy(true);
    try {
      const keys = await subscribeThisDevice(publicKey);
      await registerFn({ data: { ...keys, userAgent: navigator.userAgent.slice(0, 300), deviceLabel: deviceLabel() } });
      toast.success("تم تفعيل الإشعارات");
      setNeed(null);
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (message === "denied") setNeed("blocked");
      else if (message !== "dismissed") toast.error(message || "تعذّر تفعيل الإشعارات");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={need !== null} onOpenChange={(open) => !open && later()}>
      <DialogContent
        dir="rtl"
        className="max-w-sm sm:max-w-md"
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <DialogHeader className="items-center text-center sm:text-center">
          <img src="/icons/icon-192.png" alt="NovaSales" className="h-16 w-16 rounded-2xl shadow-md" />
          <DialogTitle className="mt-2 text-xl">
            {need === "blocked" ? "الإشعارات محظورة على هذا المتصفح" : need === "install" ? "ثبّت NovaSales على شاشتك الرئيسية" : "فعّل إشعارات NovaSales"}
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed">
            {need === "blocked"
              ? "حتى تصلك رسائل العملاء فوراً، اسمح بالإشعارات من إعدادات الموقع (أيقونة القفل بجانب العنوان) ثم أعد تحميل الصفحة."
              : need === "install"
                ? "الآيفون لا يسمح بالإشعارات إلا من الموقع المثبّت. اضغط مشاركة ثم «إضافة إلى الشاشة الرئيسية»، افتح NovaSales من الأيقونة وفعّل الإشعارات."
                : "لا تفوّت أي عميل: تصلك رسالة العميل على جهازك فوراً حتى لو كان الموقع مغلقاً، بالشكل الذي تعرفه من واتساب."}
          </DialogDescription>
        </DialogHeader>

        {need === "enable" && (
          // What it will look like, in the same shape as a WhatsApp message.
          <div className="rounded-2xl border bg-muted/40 p-3 text-start shadow-sm">
            <div className="flex items-center gap-3">
              <img src="/icons/icon-192.png" alt="" className="h-9 w-9 rounded-lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>NovaSales</span>
                  <span>الآن</span>
                </div>
                <div className="truncate text-sm font-semibold">أحمد محمد</div>
                <div className="truncate text-sm text-muted-foreground">مرحباً، بدي أستفسر عن الأسعار</div>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2">
          {need === "enable" && (
            <Button size="lg" onClick={enable} disabled={busy}>
              {busy ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <Bell className="ml-2 h-4 w-4" />}
              {busy ? "جارٍ التفعيل..." : "تفعيل الإشعارات"}
            </Button>
          )}
          {need === "blocked" && (
            <div className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              المتصفح لا يسمح لنا بإعادة طلب الإذن بعد الحظر، لذلك التفعيل يتم من إعداداته.
            </div>
          )}
          {need === "install" && !isInstalledApp() && (
            <div className="flex items-center gap-2 rounded-lg bg-muted p-3 text-xs">
              <Share className="h-4 w-4 shrink-0" />
              زر المشاركة بأسفل Safari، ثم «إضافة إلى الشاشة الرئيسية».
            </div>
          )}
          <Button variant="ghost" onClick={later}>
            لاحقاً
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
