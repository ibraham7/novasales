import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { softDeleteOpportunities } from "@/modules/crm";
import { toast } from "@/lib/toast";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

/**
 * «Delete» a chat = move its ticket to the trash: the chat leaves the list and the board, and can be brought back from the trash page.
 * (If the customer writes again, the ticket comes back by itself.) Works for one chat or many.
 */
export function TrashChatsDialog({ open, onOpenChange, opportunityIds, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; opportunityIds: string[]; onDone?: (opportunityIds: string[]) => void }) {
  const qc = useQueryClient();
  const trash = useServerFn(softDeleteOpportunities);
  const mut = useMutation({
    // The tickets travel with the request: a late answer or a retry never touches the ones chosen since.
    mutationFn: (ids: string[]) => trash({ data: { opportunityIds: ids } }),
    onSuccess: (result, ids) => {
      toast.success(result.skipped > 0 ? `أُرشفت ${result.deleted}، وتخطّيت ${result.skipped} لا تملك صلاحيتها` : result.deleted === 1 ? "أُرشفت المحادثة" : `أُرشفت ${result.deleted} محادثات`);
      void qc.invalidateQueries({ queryKey: ["chats-enriched"] });
      void qc.invalidateQueries({ queryKey: ["pipeline-board"] });
      onOpenChange(false);
      onDone?.(ids);
    },
    onError: (e: Error) => toast.error(e.message || "تعذرت الأرشفة"),
  });
  const many = opportunityIds.length > 1;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent dir="rtl">
        <AlertDialogHeader>
          <AlertDialogTitle>{many ? `أرشفة ${opportunityIds.length} محادثات؟` : "أرشفة المحادثة؟"}</AlertDialogTitle>
          <AlertDialogDescription>
            {many ? "ستختفي هذه المحادثات وتذاكرها من القائمة ومن القمع" : "ستختفي هذه المحادثة وتذكرتها من القائمة ومن القمع"}، ويمكن استعادتها من صفحة الأرشيف. إن راسلنا العميل من جديد تعود تذكرته تلقائياً.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={mut.isPending}>إلغاء</AlertDialogCancel>
          <AlertDialogAction
            disabled={mut.isPending || opportunityIds.length === 0}
            onClick={(e) => { e.preventDefault(); mut.mutate(opportunityIds); }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {mut.isPending ? "جارٍ الأرشفة..." : "أرشفة"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
