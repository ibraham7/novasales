import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createOpportunityInStage, getPipelinePageMeta, lookupPhoneNumber } from "@/modules/crm/pipeline.functions";
import { readPhone } from "@/modules/crm/smart-phone";
import { SmartPhoneInput, usePhoneCountry } from "./smart-phone-input";

/** Adds a customer by number. The dialog stays open after saving, so several numbers can be entered one after another. */
export function AddNumberDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const metaFn = useServerFn(getPipelinePageMeta);
  const lookupFn = useServerFn(lookupPhoneNumber);
  const createFn = useServerFn(createOpportunityInStage);
  const [country, setCountry] = usePhoneCountry();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [stageId, setStageId] = useState("");
  const [added, setAdded] = useState<{ id: string; label: string }[]>([]);

  const metaQ = useQuery({ queryKey: ["pipeline-page-meta"], queryFn: () => metaFn(), enabled: open, staleTime: 60_000 });
  const pipelines: any[] = metaQ.data?.pipelines ?? [];
  const stages: { id: string; label: string }[] = pipelines.flatMap((p: any) =>
    [...(p.stages ?? [])]
      .filter((s: any) => !s.is_won && !s.is_lost)
      .sort((a: any, b: any) => (a.ord ?? 0) - (b.ord ?? 0))
      .map((s: any) => ({ id: s.id as string, label: pipelines.length > 1 ? `${p.name} · ${s.name}` : (s.name as string) })),
  );
  const chosenStage = stageId || stages[0]?.id || "";

  const read = phone.trim() ? readPhone(phone, country) : null;
  const digits = read?.ok ? read.digits : null;
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSettled(digits), 300);
    return () => clearTimeout(t);
  }, [digits]);
  const knownQ = useQuery({
    queryKey: ["phone-lookup", settled],
    queryFn: () => lookupFn({ data: { phone: settled! } }),
    enabled: open && !!settled,
  });
  const known = digits && settled === digits ? knownQ.data : undefined;
  const checking = !!digits && (settled !== digits || knownQ.isFetching);

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!read?.ok) throw new Error("صحّح الرقم أولًا");
      const label = name.trim() || known?.name || read.display;
      const res = await createFn({ data: { stageId: chosenStage, name: label, phone: read.digits } });
      return { id: res.id, label };
    },
    onSuccess: (row) => {
      toast.success(`تمت إضافة «${row.label}»`);
      setAdded((list) => [row, ...list]);
      setPhone("");
      setName("");
      setSettled(null);
      for (const key of ["pipeline-board", "chats-enriched", "contacts", "phone-lookup"]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const close = () => {
    setPhone("");
    setName("");
    setAdded([]);
    onClose();
  };
  const openTicket = (oppId: string) => {
    close();
    void navigate({ to: "/pipeline/$oppId", params: { oppId } });
  };
  const ready = !!read?.ok && !!chosenStage && !checking && !known?.hasOpenTicket && !saveMut.isPending;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent dir="rtl" className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>إضافة رقم</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready) saveMut.mutate(); }}>
          <SmartPhoneInput value={phone} onChange={setPhone} country={country} onCountry={setCountry} autoFocus />
          {known?.hasOpenTicket && (
            <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-sm">
              {known.oppId ? (
                <>
                  هذا الرقم موجود من قبل باسم «{known.name}».{" "}
                  <button type="button" className="underline font-semibold" onClick={() => openTicket(known.oppId!)}>افتح التذكرة</button>
                </>
              ) : "هذا الرقم موجود من قبل عند مندوب آخر."}
            </div>
          )}
          <Input aria-label="اسم العميل" placeholder="اسم العميل (اختياري)" value={name} onChange={(e) => setName(e.target.value)} />
          {stages.length > 1 && (
            <select aria-label="المرحلة" value={chosenStage} onChange={(e) => setStageId(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
              {stages.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          )}
          {metaQ.data && !stages.length && <p className="text-xs text-amber-700">لا توجد مرحلة لإضافة التذكرة فيها.</p>}
          <Button type="submit" className="w-full" disabled={!ready}>
            {saveMut.isPending ? "جارٍ الإضافة…" : "إضافة"}
          </Button>
        </form>
        {added.length > 0 && (
          <ul className="space-y-1 border-t pt-2 text-sm">
            {added.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2">
                <span className="truncate">✓ {a.label}</span>
                <button type="button" className="shrink-0 underline text-xs" onClick={() => openTicket(a.id)}>فتح</button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
