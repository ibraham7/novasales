import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { formatDateTime } from "@/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "@/lib/toast";
import { Archive, ArrowRight, RotateCcw, Trash2 } from "lucide-react";
import { listTrashedOpportunities, restoreOpportunity, purgeOpportunity } from "@/modules/crm";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_authenticated/pipeline/trash")({
  head: () => ({
    meta: [
      { title: "الأرشيف - المراحل" },
      { name: "description", content: "التذاكر المؤرشفة والقابلة للاستعادة." },
    ],
  }),
  component: TrashPage,
});

function TrashPage() {
  const qc = useQueryClient();
  const listFn = useServerFn(listTrashedOpportunities);
  const restoreFn = useServerFn(restoreOpportunity);
  const q = useQuery({ queryKey: ["pipeline-trash"], queryFn: () => listFn() });

  const restoreMut = useMutation({
    mutationFn: (id: string) => restoreFn({ data: { opportunityId: id } }),
    onSuccess: () => {
      toast.success("تمت الاستعادة");
      qc.invalidateQueries({ queryKey: ["pipeline-trash"] });
      qc.invalidateQueries({ queryKey: ["pipeline-board"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "تعذر الاستعادة"),
  });

  const purgeFn = useServerFn(purgeOpportunity);
  const purgeMut = useMutation({
    mutationFn: (id: string) => purgeFn({ data: { opportunityId: id } }),
    onSuccess: () => {
      toast.success("تم الحذف النهائي");
      qc.invalidateQueries({ queryKey: ["pipeline-trash"] });
      qc.invalidateQueries({ queryKey: ["pipeline-board"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "تعذر الحذف النهائي"),
  });



  // Back to wherever the archive was opened from (usually the chats); opened directly, back goes to the chats.
  const router = useRouter();
  const navigate = useNavigate();
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) router.history.back();
    else void navigate({ to: "/chat" });
  };

  return (
    <div className="min-w-0 p-3 sm:p-6 space-y-4" dir="rtl">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={goBack}>
          <ArrowRight className="h-4 w-4 ml-1" /> رجوع
        </Button>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Archive className="h-6 w-6" /> الأرشيف
        </h1>
      </div>
      {q.isLoading ? (
        <div className="text-muted-foreground">جارٍ التحميل...</div>
      ) : (q.data ?? []).length === 0 ? (
        <div className="text-muted-foreground text-center py-16">لا توجد تذاكر مؤرشفة.</div>
      ) : (
        <div className="grid gap-2">
          {(q.data ?? []).map((o: any) => (
            <Card key={o.id} className="min-w-0 p-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <Avatar className="h-9 w-9 shrink-0">
                {o.contact_avatar && <AvatarImage src={o.contact_avatar} />}
                <AvatarFallback>{(o.contact_name ?? "?").charAt(0)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1 basis-40">
                <div className="font-medium text-sm truncate">{o.contact_name}</div>
                <div className="text-[11px] text-muted-foreground truncate">
                  أُرشفت {formatDateTime(o.deleted_at)} {o.deleted_by_name ? `· بواسطة ${o.deleted_by_name}` : ""}
                </div>
              </div>
              {o.source && <Badge variant="outline" className="max-w-full shrink-0 truncate text-[10px]">{o.source}</Badge>}
              <div className="flex w-full gap-2 sm:w-auto">
              <Button validate size="sm" variant="outline" className="flex-1 gap-1 sm:flex-none" onClick={() => restoreMut.mutate(o.id)}>
                <RotateCcw className="h-3.5 w-3.5" /> استعادة
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="sm" variant="destructive" className="flex-1 gap-1 sm:flex-none" disabled={purgeMut.isPending}>
                    <Trash2 className="h-3.5 w-3.5" /> حذف نهائي
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent dir="rtl">
                  <AlertDialogHeader>
                    <AlertDialogTitle>حذف التذكرة نهائياً؟</AlertDialogTitle>
                    <AlertDialogDescription>
                      سيتم حذف تذكرة «{o.contact_name}» وكل ملاحظاتها وملفاتها وسجلها بشكل نهائي. لا يمكن التراجع.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>إلغاء</AlertDialogCancel>
                    <AlertDialogAction
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      onClick={() => purgeMut.mutate(o.id)}
                    >
                      حذف نهائي
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
