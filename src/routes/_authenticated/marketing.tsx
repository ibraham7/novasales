import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Lock, Plus, Target } from "lucide-react";
import { getMarketingAccess } from "@/modules/marketing/marketing.functions";
import { CampaignWizard } from "@/components/marketing/campaign-wizard";
import { CampaignsTab } from "@/components/marketing/campaigns-tab";
import { ManualProspectDialog } from "@/components/marketing/manual-prospect-dialog";
import { PeopleTab } from "@/components/marketing/people-tab";
import { ProspectsPanel } from "@/components/marketing/prospects-panel";
import { SearchCard } from "@/components/marketing/search-card";
import { SettingsTab } from "@/components/marketing/settings-tab";
import { EmailTab } from "@/components/marketing/email-tab";
import { ReportsTab } from "@/components/marketing/reports-tab";
import { SuppressionsTab } from "@/components/marketing/suppressions-tab";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const Route = createFileRoute("/_authenticated/marketing")({
  head: () => ({ meta: [{ title: "التسويق - NovaSales" }] }),
  component: MarketingPage,
});

function MarketingPage() {
  const accessFn = useServerFn(getMarketingAccess);
  const access = useQuery({ queryKey: ["marketing-access"], queryFn: () => accessFn(), staleTime: 5 * 60_000, retry: false });
  if (access.isPending) return <div className="p-6 text-sm text-muted-foreground">جارٍ التحميل...</div>;
  if (!access.data?.allowed)
    return (
      <div className="mx-auto max-w-md space-y-2 p-10 text-center" dir="rtl">
        <Lock className="mx-auto h-8 w-8 text-muted-foreground" />
        <h1 className="text-lg font-bold">ليس لديك صلاحية التسويق</h1>
        <p className="text-sm text-muted-foreground">صفحة التسويق لمن يملك صلاحية «إدارة الحملات» (ولحسابات محددة إن قيّدتها الإدارة). اطلب من مالك المؤسسة إضافتها لدورك.</p>
      </div>
    );
  return <MarketingContent />;
}

function MarketingContent() {
  const [tab, setTab] = useState("discover");
  const [kind, setKind] = useState("companies");
  const [focusSearchId, setFocusSearchId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  return (
    <div className="mx-auto max-w-7xl space-y-5 p-3 sm:p-6" dir="rtl">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Target className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">التسويق</h1>
          <p className="text-sm text-muted-foreground">اكتشف جهات جديدة، راجعها واعتمد من تريد التواصل معه. لا يُرسل شيء قبل اعتمادك.</p>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab} dir="rtl">
        <TabsList data-tour="mk-tabs" className="h-auto flex-wrap">
          <TabsTrigger data-tour="mk-tab-discover" value="discover">اكتشاف العملاء</TabsTrigger>
          <TabsTrigger data-tour="mk-tab-campaigns" value="campaigns">الحملات</TabsTrigger>
          <TabsTrigger data-tour="mk-tab-email" value="email">الإيميل</TabsTrigger>
          <TabsTrigger data-tour="mk-tab-reports" value="reports">التقارير</TabsTrigger>
          <TabsTrigger data-tour="mk-tab-suppressions" value="suppressions">لا ترسل</TabsTrigger>
          <TabsTrigger data-tour="mk-tab-settings" value="settings">الإعدادات</TabsTrigger>
        </TabsList>

        <TabsContent value="discover" className="space-y-5">
          <div data-tour="mk-search"><SearchCard onDone={setFocusSearchId} /></div>
          <div className="flex flex-wrap items-center gap-2">
            <Button data-tour="mk-manual" variant="outline" size="sm" onClick={() => setManualOpen(true)}>
              <Plus className="ml-1 h-4 w-4" /> إضافة جهة يدوياً
            </Button>
            <Button data-tour="mk-wizard" size="sm" onClick={() => setWizardOpen(true)}>
              إنشاء حملة من المعتمدين
            </Button>
          </div>
          <Tabs value={kind} onValueChange={setKind} dir="rtl">
            <TabsList data-tour="mk-kinds">
              <TabsTrigger value="companies">الشركات (Companies)</TabsTrigger>
              <TabsTrigger value="people">الأشخاص (People)</TabsTrigger>
            </TabsList>
            <TabsContent value="companies" className="mt-3">
              <ProspectsPanel focusSearchId={focusSearchId} />
            </TabsContent>
            <TabsContent value="people" className="mt-3">
              <PeopleTab />
            </TabsContent>
          </Tabs>
        </TabsContent>
        <TabsContent value="campaigns">
          <CampaignsTab onNew={() => setWizardOpen(true)} />
        </TabsContent>
        <TabsContent value="email">
          <EmailTab />
        </TabsContent>
        <TabsContent value="reports">
          <ReportsTab />
        </TabsContent>
        <TabsContent value="suppressions">
          <SuppressionsTab />
        </TabsContent>
        <TabsContent value="settings">
          <SettingsTab />
        </TabsContent>
      </Tabs>

      <ManualProspectDialog open={manualOpen} onOpenChange={setManualOpen} />
      <CampaignWizard open={wizardOpen} onOpenChange={setWizardOpen} onDone={() => setTab("campaigns")} />
    </div>
  );
}
