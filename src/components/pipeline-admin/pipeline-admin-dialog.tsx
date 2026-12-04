import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PipelinesPanel } from "./pipelines-panel";
import { AutoAssignPanel } from "./auto-assign-panel";
import { ConversionsPanel } from "./conversions-panel";

/** Everything that manages the sales pipeline, in one window over the board (no trip to the settings pages). */
export function PipelineAdminDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogHeader><DialogTitle>إدارة المراحل</DialogTitle></DialogHeader>
        <Tabs defaultValue="stages" dir="rtl" className="pt-6">
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="stages">المراحل والقمع</TabsTrigger>
            <TabsTrigger value="assign">الإسناد التلقائي</TabsTrigger>
            <TabsTrigger value="conversions">تحويلات الإعلانات</TabsTrigger>
          </TabsList>
          <TabsContent value="stages" className="pt-3"><PipelinesPanel /></TabsContent>
          <TabsContent value="assign" className="pt-3"><AutoAssignPanel /></TabsContent>
          <TabsContent value="conversions" className="pt-3"><ConversionsPanel /></TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
