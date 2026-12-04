import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "@/lib/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { listAgentConflicts, resolveAgentConflict } from "@/modules/assignments";

const when = (iso: string) => new Date(iso).toLocaleString("ar", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The customers currently handled by more than one agent (for the supervisor). Shared by the button, the dialog and the cards. */
export function useAgentConflicts(enabled = true) {
  const fn = useServerFn(listAgentConflicts);
  return useQuery({ queryKey: ["agent-conflicts"], queryFn: () => fn(), refetchInterval: 60_000, staleTime: 30_000, retry: false, enabled });
}

/** The tickets flagged «assigned to two people», for the badge on the board cards. */
export function useConflictOpportunityIds(): Set<string> {
  const q = useAgentConflicts();
  return useMemo(() => new Set((q.data?.conflicts ?? []).map((c: any) => c.opportunityId).filter(Boolean) as string[]), [q.data]);
}

export function ConflictsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const q = useAgentConflicts(open);
  const resolveFn = useServerFn(resolveAgentConflict);
  const resolve = useMutation({
    mutationFn: (v: { id: string; action: "keep" | "dismiss"; userId?: string }) => resolveFn({ data: v }),
    onSuccess: () => { toast.success("تم"); qc.invalidateQueries({ queryKey: ["agent-conflicts"] }); qc.invalidateQueries({ queryKey: ["pipeline-board"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const list = q.data?.conflicts ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>عملاء عند أكثر من مندوب</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">يكتشف النظام العميل الذي كتب له مندوبان أو أكثر من أرقامهم الخاصة، من داخل النظام أو من خارجه. قد يكون بالخطأ أو بالعمد. اختر عند من يبقى العميل، أو علّمه «مقصود».</p>
        {q.data && !q.data.installed && <p className="text-sm text-destructive">شغّل ملف SQL الخاص بتعارض المندوبين في Supabase أولاً.</p>}
        {q.isLoading && <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>}
        {q.data?.installed && list.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">لا يوجد عملاء عند أكثر من مندوب حالياً.</p>}
        <div className="space-y-3">
          {list.map((c: any) => (
            <Card key={c.id} className="space-y-2 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{c.contactName}</span>
                <span className="text-xs text-muted-foreground">المسؤول عن التذكرة: {c.ownerName ?? "بدون مسؤول"}</span>
              </div>
              <ul className="space-y-1">
                {c.agents.map((a: any, i: number) => (
                  <li key={a.userId} className="flex flex-wrap items-center gap-2 text-xs">
                    <b>{a.name}</b>
                    {i === 0 && <Badge variant="secondary">بدأ أولاً</Badge>}
                    {a.userId === c.ownerId && <Badge variant="outline">صاحب التذكرة</Badge>}
                    <span className="text-muted-foreground">{a.outbound} رسالة · من {when(a.firstAt)} إلى {when(a.lastAt)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2 pt-1">
                {c.agents.map((a: any) => (
                  <Button key={a.userId} size="sm" variant="outline" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: c.id, action: "keep", userId: a.userId })}>إبقاؤه عند {a.name}</Button>
                ))}
                <Button size="sm" variant="ghost" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: c.id, action: "dismiss" })}>مقصود، تجاهل</Button>
                {c.opportunityId && <Button size="sm" variant="ghost" asChild><Link to="/pipeline/$oppId" params={{ oppId: c.opportunityId }} onClick={() => onOpenChange(false)}>فتح التذكرة</Link></Button>}
              </div>
            </Card>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
