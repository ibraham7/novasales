import { usePlatformSettings } from "@/modules/superadmin/use-platform-settings";
import { RealtimeNotifications } from "@/components/realtime-notifications";
import { NotificationPrompt } from "@/components/notifications/notification-prompt";
import { PushSync } from "@/components/notifications/push-sync";
import { forgetThisDevice } from "@/lib/push-device";

import {
  Link,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";

import {
  CalendarDays,
  BarChart3,
  Building2,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  MessagesSquare,
  Megaphone,
  Target,
  Package,
  Settings,
  Shield,
  ShoppingCart,
  Smartphone,
  Trophy,
  UserRoundCheck,
  Users,
  Users2,
  X,
  Zap,
  KanbanSquare,
  PhoneCall,
  Sun,
} from "lucide-react";

import { useEffect, useState } from "react";
import { setErrorDetailsAllowed } from "@/lib/explain-error";
import type { ReactNode } from "react";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getMarketingAccess } from "@/modules/marketing/marketing.functions";
import { getCalendarState } from "@/modules/calendar/calendar.functions";

import { supabase } from "@/integrations/supabase/client";

import { Button } from "@/components/ui/button";
import { AvailabilityWidget } from "@/components/availability-widget";
import { ThemeToggle } from "@/components/theme-toggle";
import { OrgSwitcher } from "@/components/org-switcher";
import { NovaSalesLogo } from "@/components/novasales-logo";

import { cn } from "@/lib/utils";
import { OnboardingTour } from "@/components/onboarding/tour";

import {
  hasAnyPermission,
} from "@/platform/rbac/route-policies";

const NAV = [
  {
    // Every member's own starting page: their messages, meetings and follow-ups for today.
    to: "/home",
    icon: Sun,
    label: "اليوم",
    anyOf: null as any,
  },
  {
    to: "/dashboard",
    icon: LayoutDashboard,
    label: "لوحة التحكم",
    anyOf: [
      "reports.view",
      "org.manage",
    ],
  },

  {
    to: "/chat",
    icon: MessagesSquare,
    label: "المحادثات",
    anyOf: [
      "messaging.send",
      "messaging.channels.view",
      "messaging.channels.manage",
      "crm.opportunities.view",
      "opportunities.view",
      "opportunities.view_department",
      "opportunities.view_own",
    ],
  },

  {
    to: "/leads",
    icon: Users2,
    label: "العملاء المحتملون",
    anyOf: [
      "crm.leads.view",
    ],
  },

  {
    to: "/pipeline",
    icon: KanbanSquare,
    label: "المراحل",
    anyOf: [
      "crm.opportunities.view",
      "opportunities.view",
      "opportunities.view_department",
      "opportunities.view_own",
    ],
  },

  {
    to: "/calls",
    icon: PhoneCall,
    label: "المكالمات",
    anyOf: [
      "crm.opportunities.view",
      "opportunities.view",
      "opportunities.view_department",
      "opportunities.view_own",
    ],
  },

  {
    to: "/calendar",
    icon: CalendarDays,
    label: "التقويم",
    anyOf: [
      "calendar.view",
      "calendar.view_all",
      "calendar.book",
      "calendar.manage",
    ],
  },

  {
    to: "/contacts",
    icon: Users,
    label: "جهات الاتصال",
    anyOf: [
      "contacts.view",
      "contacts.view_department",
    ],
  },

  {
    to: "/products",
    icon: Package,
    label: "المنتجات والمخزون",
    anyOf: [
      "products.page.view",
    ],
  },

  {
    to: "/sales",
    icon: ShoppingCart,
    label: "المبيعات والطلبات",
    anyOf: [
      "sales.orders.create",
      "sales.orders.view",
      "sales.orders.manage",
      "sales.reports.view",
    ],
  },

  {
    to: "/buyers",
    icon: UserRoundCheck,
    label: "العملاء المشترون",
    anyOf: [
      "sales.orders.view",
    ],
  },
  {
    to: "/reports",
    icon: BarChart3,
    label: "التقارير والمحاسبة",
    anyOf: [
      "sales.reports.view",
    ],
  },
  {
    to: "/performance",
    icon: Trophy,
    label: "أداء المندوبين",
    anyOf: [
      "sales.performance.view",
    ],
  },

  {
    to: "/automation",
    icon: Zap,
    label: "الأتمتة",
    anyOf: [
      "automation.view",
      "wf.workflows.manage",
    ],
  },

  {
    to: "/marketing",
    icon: Target,
    label: "التسويق",
    anyOf: [
      "cmp.campaigns.manage",
    ],
  },

  {
    to: "/campaigns",
    icon: Megaphone,
    label: "الحملات",
    anyOf: [
      "cmp.campaigns.manage",
      "cmp.campaigns.send",
    ],
  },

  {
    to: "/teams",
    icon: Building2,
    label: "الأقسام والفرق",
    anyOf: [
      "departments:read",
      "department.manage",
    ],
  },

  {
    to: "/instances",
    icon: Smartphone,
    label: "الجلسات",
    anyOf: [
      "messaging.channels.manage",
      "messaging.channels.view",
      "messaging.send",
      "crm.opportunities.view",
      "opportunities.view",
      "opportunities.view_own",
    ],
  },

  {
    to: "/settings/billing",
    icon: CreditCard,
    label: "الفوترة",
    anyOf: [
      "org.manage",
    ],
  },

  {
    to: "/settings",
    icon: Settings,
    label: "الإعدادات",
    anyOf: null,
  },
] as const;

export function AppShell({
  children,
  permissions = [],
  isSuperAdmin = false,
  accessReady = true,
}: {
  children: ReactNode;
  permissions?: string[];
  isSuperAdmin?: boolean;
  accessReady?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const platform = usePlatformSettings();

  const [
    mobileMenuOpen,
    setMobileMenuOpen,
  ] = useState(false);

  const perms = new Set(
    permissions,
  );

  // People who manage the organization see the exact technical reason of a failure, not only the explanation.
  const managesOrganization = isSuperAdmin || permissions.includes("org.manage");
  useEffect(() => {
    setErrorDetailsAllowed(managesOrganization);
  }, [managesOrganization]);

  // The marketing page is limited to named accounts for now; the server decides.
  const marketingAccessFn = useServerFn(getMarketingAccess);
  const marketingAccess = useQuery({
    queryKey: ["marketing-access"],
    queryFn: () => marketingAccessFn(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const marketingAllowed = marketingAccess.data?.allowed === true;

  // The calendar stays out of the menu until the organization switched it on.
  const calendarStateFn = useServerFn(getCalendarState);
  const calendarAllowed = hasAnyPermission(perms, ["calendar.view", "calendar.view_all", "calendar.book", "calendar.manage"]);
  const calendarState = useQuery({
    queryKey: ["cal-state"],
    queryFn: () => calendarStateFn(),
    enabled: calendarAllowed || isSuperAdmin,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const calendarOn = calendarState.data?.enabled === true;

  // Everyday pages: those the user's permissions allow (a super admin passes every check).
  const workItems = NAV.filter(
    (item) =>
      (item.to !== "/marketing" || marketingAllowed) &&
      (item.to !== "/calendar" || calendarOn) &&
      (isSuperAdmin ||
        item.anyOf === null ||
        hasAnyPermission(
          perms,
          item.anyOf,
        )),
  );
  // A super admin also works inside the organizations: the admin panel comes first, then the same
  // pages everyone else has.
  const items = isSuperAdmin
    ? [
      {
        to: "/admin" as const,
        icon: Shield,
        label: "لوحة المشرف",
        anyOf: null as any,
      },
      ...workItems,
    ]
    : workItems;

  async function signOut() {
    setMobileMenuOpen(
      false,
    );

    await qc.cancelQueries();

    // This device stops getting the account's notifications before the session ends.
    await forgetThisDevice();

    qc.clear();

    await supabase.auth.signOut();

    navigate({
      to: "/auth",
      replace: true,
    });
  }

  function isActive(
    to: string,
  ) {
    if (
      to === "/dashboard"
    ) {
      return (
        location.pathname ===
        "/dashboard"
      );
    }

    if (
      to === "/settings"
    ) {
      return (
        location.pathname.startsWith(
          "/settings",
        ) &&
        !location.pathname.startsWith(
          "/settings/billing",
        )
      );
    }

    return location.pathname.startsWith(
      to,
    );
  }

  const SidebarContent = ({
    mobile = false,
  }: {
    mobile?: boolean;
  }) => (
    <>
      <div className="h-16 px-5 border-b border-sidebar-border flex items-center justify-between shrink-0">
        <Link
          to="/dashboard"
          onClick={() => {
            if (
              mobile
            ) {
              setMobileMenuOpen(
                false,
              );
            }
          }}
          className="flex items-center gap-2 text-sidebar-primary"
        >
          <NovaSalesLogo className="h-8 w-8 text-sidebar-primary" />

          <span className="text-xl font-bold">
            {platform.platform_name}
          </span>
        </Link>

        {mobile && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() =>
              setMobileMenuOpen(
                false,
              )
            }
            className="text-sidebar-foreground hover:bg-sidebar-accent"
          >
            <X className="h-5 w-5" />
          </Button>
        )}
      </div>

      <OrgSwitcher />

      <nav data-tour="sidebar" className="flex-1 p-3 space-y-1 overflow-y-auto">
        {items.map(
          (item) => {
            const active =
              isActive(
                item.to,
              );

            return (
              <Link
                key={
                  item.to
                }
                to={
                  item.to
                }
                data-tour={`nav-${item.to === "/settings/billing" ? "billing" : item.to.replace(/^\//, "")}`}
                onClick={() => {
                  if (
                    mobile
                  ) {
                    setMobileMenuOpen(
                      false,
                    );
                  }
                }}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
                  active
                    ? "bg-sidebar-primary text-sidebar-primary-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                <item.icon className="h-4 w-4 shrink-0" />

                <span>
                  {
                    item.label
                  }
                </span>
              </Link>
            );
          },
        )}
      </nav>

      <div className="p-3 border-t border-sidebar-border space-y-1 shrink-0">
        <div data-tour="availability"><AvailabilityWidget compact /></div>

        <ThemeToggle showLabel className="w-full justify-start gap-2 text-sidebar-foreground/80 hover:bg-sidebar-accent" />

        <Button
          variant="ghost"
          size="sm"
          onClick={
            signOut
          }
          data-tour="signout"
          className="w-full justify-start gap-2 text-sidebar-foreground/80 hover:bg-sidebar-accent"
        >
          <LogOut className="h-4 w-4" />

          تسجيل الخروج
        </Button>
      </div>
    </>
  );

  return (
    <div
      className="min-h-screen min-w-0 overflow-x-clip bg-background"
      dir="rtl"
    >
      {accessReady ? (
        <>
          <RealtimeNotifications />
          <OnboardingTour />
          <PushSync />
          <NotificationPrompt />
        </>
      ) : null}

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex fixed inset-y-0 right-0 z-30 w-64 bg-sidebar text-sidebar-foreground border-l border-sidebar-border flex-col">
        <SidebarContent />
      </aside>

      {/* Mobile header */}
      <header className="lg:hidden fixed top-0 inset-x-0 z-30 h-14 bg-background/95 backdrop-blur border-b flex items-center justify-between px-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() =>
            setMobileMenuOpen(
              true,
            )
          }
          data-tour="menu-button"
        >
          <Menu className="h-5 w-5" />
        </Button>

        <Link
          to="/dashboard"
          className="flex items-center gap-2 font-bold"
        >
          <NovaSalesLogo className="h-6 w-6 text-primary" />

          {platform.platform_name}
        </Link>

        <div className="w-9" />
      </header>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50">
          <button
            type="button"
            aria-label="إغلاق القائمة"
            className="absolute inset-0 bg-black/45"
            onClick={() =>
              setMobileMenuOpen(
                false,
              )
            }
          />

          <aside className="absolute inset-y-0 right-0 w-[84vw] max-w-[320px] bg-sidebar text-sidebar-foreground border-l border-sidebar-border flex flex-col shadow-2xl">
            <SidebarContent
              mobile
            />
          </aside>
        </div>
      )}

      <main
        className={cn(
          "min-w-0",
          "lg:mr-64",
          "pt-14 lg:pt-0",
          "min-h-screen",
        )}
      >
        {children}
      </main>
    </div>
  );
}
