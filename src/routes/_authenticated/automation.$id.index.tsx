import { linkWorkflowSteps } from "@/modules/workflow/definition";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useEffect } from "react";
import { toast } from "@/lib/toast";
import {
  ArrowRight,
  Save,
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  Filter,
  Clock,
  Send,
  Hourglass,
  GitBranch,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getWorkflow, saveWorkflow, listActionsCatalog } from "@/modules/workflow";
import { listPipelines } from "@/modules/crm";
import { MessageStepForm, defaultMessageConfig } from "@/components/automation/message-step-form";
import { TriggerForm, type StageOption } from "@/components/automation/trigger-form";
import { DurationInput } from "@/components/automation/duration-input";
import { STEP_TYPE_LABELS, actionLabel } from "@/modules/workflow/labels";
import { MESSAGE_ACTIONS } from "@/modules/workflow/send/message-config";

const isMessageAction = (action: unknown): boolean => (MESSAGE_ACTIONS as readonly string[]).includes(String(action));

export const Route = createFileRoute("/_authenticated/automation/$id/")({
  head: () => ({ meta: [{ title: "تعديل الأتمتة - NovaSales" }] }),
  component: EditPage,
});

const STEP_ICONS: Record<string, any> = {
  action: Send,
  delay: Clock,
  wait_for_event: Hourglass,
  condition: Filter,
  branch: GitBranch,
};
const STEP_TYPES = [
  { v: "action", l: "إجراء" },
  { v: "delay", l: "انتظار زمني" },
  { v: "wait_for_event", l: "انتظار حدث" },
  { v: "condition", l: "شرط" },
  { v: "end", l: "نهاية" },
];

function newStep(type: string): any {
  const id = `s_${Math.random().toString(36).slice(2, 8)}`;
  if (type === "action")
    return { id, type, label: "إجراء", icon: "send", action: "messaging.send", config: {} };
  if (type === "delay") return { id, type, label: "انتظار", icon: "clock", duration_minutes: 30 };
  if (type === "wait_for_event")
    return {
      id,
      type,
      label: "انتظار حدث",
      icon: "hourglass",
      event: "messaging.message.received",
      match: {},
      timeout_minutes: 1440,
    };
  if (type === "condition")
    return { id, type, label: "شرط", icon: "filter", expr: { truthy: true } };
  return { id, type: "end", label: "نهاية", icon: "check" };
}

function EditPage() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const getFn = useServerFn(getWorkflow);
  const saveFn = useServerFn(saveWorkflow);
  const actionsFn = useServerFn(listActionsCatalog);
  const q = useQuery({ queryKey: ["workflow", id], queryFn: () => getFn({ data: { id } }) });
  const actionsQ = useQuery({ queryKey: ["actions"], queryFn: () => actionsFn() });
  const pipelinesFn = useServerFn(listPipelines);
  const pipelinesQ = useQuery({ queryKey: ["pipelines"], queryFn: () => pipelinesFn(), staleTime: 5 * 60_000 });
  const stageOptions: StageOption[] = (pipelinesQ.data ?? []).flatMap((p: any) => (p.stages ?? []).map((st: any) => ({ id: st.id, name: st.name, pipeline: p.name })));

  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [triggerType, setTriggerType] = useState<"event" | "manual" | "schedule">("event");
  // The whole trigger setting (event, duration, stage, stop choices, match…): nothing the person did not touch is lost.
  const [triggerConfig, setTriggerConfig] = useState<Record<string, any>>({ event: "crm.lead.assigned" });
  const [steps, setSteps] = useState<any[]>([]);

  useEffect(() => {
    if (q.data?.workflow) {
      const w = q.data.workflow;
      setName(w.name);
      setDesc(w.description ?? "");
      setTriggerType(w.trigger_type);
      setTriggerConfig(w.trigger_config ?? {});
      setSteps(w.definition?.steps ?? []);
    }
  }, [q.data]);

  const saveMut = useMutation({
    mutationFn: () => {
      // Wire next-step: linear chain by default
      if (steps.some((s) => Object.values(s._jsonErrors ?? {}).some(Boolean)))
        throw new Error("صحّح إعدادات JSON قبل الحفظ");
      const linked = linkWorkflowSteps(steps.map(({ _jsonDrafts, _jsonErrors, ...s }) => s));
      return saveFn({
        data: {
          id,
          name,
          description: desc,
          is_active: q.data?.workflow?.is_active ?? false,
          trigger_type: triggerType,
          trigger_config: triggerType === "event" ? triggerConfig : {},
          definition: {
            version: (q.data?.workflow?.definition?.version ?? 1) + 1,
            engine: "v1",
            metadata: {
              ...(q.data?.workflow?.definition?.metadata ?? {}),
              updatedAt: new Date().toISOString(),
            },
            steps: linked,
          },
        },
      });
    },
    onSuccess: () => {
      toast.success("تم الحفظ");
      qc.invalidateQueries({ queryKey: ["workflow", id] });
      qc.invalidateQueries({ queryKey: ["workflows"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const updateStep = (i: number, patch: any) =>
    setSteps((s) => s.map((st, idx) => (idx === i ? { ...st, ...patch } : st)));
  const removeStep = (i: number) => setSteps((s) => s.filter((_, idx) => idx !== i));
  const moveStep = (i: number, dir: -1 | 1) =>
    setSteps((s) => {
      const n = [...s];
      const j = i + dir;
      if (j < 0 || j >= n.length) return s;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  function editJson(i: number, key: string, raw: string) {
    setSteps((old) =>
      old.map((s, index) => {
        if (index !== i) return s;
        const next = {
          ...s,
          _jsonDrafts: { ...s._jsonDrafts, [key]: raw },
          _jsonErrors: { ...s._jsonErrors },
        };
        try {
          const parsed = JSON.parse(raw);
          if (key !== "expr" && (!parsed || typeof parsed !== "object" || Array.isArray(parsed)))
            throw new Error();
          next[key] = parsed;
          next._jsonErrors[key] = false;
        } catch {
          next._jsonErrors[key] = true;
        }
        return next;
      }),
    );
  }
  if (q.isError)
    return (
      <div role="alert" className="p-6">
        تعذر تحميل الأتمتة <Button onClick={() => q.refetch()}>إعادة المحاولة</Button>
      </div>
    );
  if (!q.isLoading && !q.data?.workflow) return <div className="p-6">الأتمتة غير موجودة</div>;
  if (q.isLoading) return <div className="p-8">جاري التحميل...</div>;

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-6 min-w-0" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link data-tour="edit-back" to="/automation">
            <Button size="sm" variant="ghost">
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <h1 className="text-2xl font-bold">تعديل الأتمتة</h1>
        </div>
        <div className="flex gap-2">
          <Link data-tour="edit-runs" to="/automation/$id/runs" params={{ id }}>
            <Button variant="outline">سجل التشغيل</Button>
          </Link>
          <Button
            data-tour="edit-save"
            validate
            onClick={() => saveMut.mutate()}
            disabled={saveMut.isPending || !q.data?.canManage}
          >
            <Save className="h-4 w-4 ml-1" /> حفظ
          </Button>
        </div>
      </div>

      <Card data-tour="edit-basics" className="p-4 space-y-3">
        <div>
          <Label>الاسم</Label>
          <Input
            required
            aria-label="اسم الأتمتة"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <TriggerForm
          triggerType={triggerType}
          onTriggerType={setTriggerType}
          config={triggerConfig}
          onConfig={setTriggerConfig}
          stages={stageOptions}
        />
        <div>
          <Label>الوصف</Label>
          <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} />
        </div>
      </Card>

      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold">الخطوات ({steps.length})</h2>
          <Select value="" onValueChange={(v) => v && setSteps((s) => [...s, newStep(v)])}>
            <SelectTrigger data-tour="edit-add-step" className="w-48">
              <SelectValue placeholder="إضافة خطوة" />
            </SelectTrigger>
            <SelectContent>
              {STEP_TYPES.map((t) => (
                <SelectItem key={t.v} value={t.v}>
                  {t.l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          {steps.map((s, i) => {
            const Icon = STEP_ICONS[s.type] ?? Send;
            return (
              <Card key={s.id} data-tour="edit-step" className="p-4">
                <div className="flex items-start gap-3">
                  <Icon className="h-5 w-5 text-primary mt-1" />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        className="w-full sm:w-64"
                        value={s.label ?? ""}
                        onChange={(e) => updateStep(i, { label: e.target.value })}
                        placeholder="اسم الخطوة"
                      />
                      <Badge variant="outline">{STEP_TYPE_LABELS[s.type] ?? s.type}</Badge>
                      <code className="text-xs text-muted-foreground">{s.id}</code>
                    </div>
                    {s.type === "action" && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <Label className="text-xs">الإجراء</Label>
                          <Select
                            value={s.action}
                            onValueChange={(v) =>
                              updateStep(i, {
                                action: v,
                                // A message or alert step starts from its own form defaults; the old JSON drafts are dropped.
                                ...(isMessageAction(v) && !isMessageAction(s.action) ? { config: defaultMessageConfig(v) } : {}),
                                ...(isMessageAction(v) && s.action !== v && isMessageAction(s.action) ? { config: defaultMessageConfig(v) } : {}),
                                _jsonDrafts: undefined,
                                _jsonErrors: undefined,
                              })
                            }
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {(actionsQ.data?.actions ?? []).map((a: string) => (
                                <SelectItem key={a} value={a}>
                                  {actionLabel(a)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        {!isMessageAction(s.action) && (
                          <div>
                            <Label className="text-xs">الإعدادات (JSON)</Label>
                            <Textarea
                              className="font-mono text-xs"
                              rows={3}
                              value={s._jsonDrafts?.config ?? JSON.stringify(s.config ?? {}, null, 2)}
                              aria-invalid={s._jsonErrors?.config || undefined}
                              onBlur={() =>
                                s._jsonErrors?.config &&
                                toast.error("صيغة JSON غير صحيحة؛ صححها قبل الحفظ")
                              }
                              onChange={(e) => editJson(i, "config", e.target.value)}
                            />
                          </div>
                        )}
                      </div>
                    )}
                    {s.type === "action" && isMessageAction(s.action) && (
                      <MessageStepForm action={s.action} config={s.config ?? {}} onChange={(config) => updateStep(i, { config })} />
                    )}
                    {s.type === "delay" && (
                      <div>
                        <Label className="text-xs">انتظر مدة</Label>
                        <DurationInput minutes={Number(s.duration_minutes) || 0} onChange={(duration_minutes) => updateStep(i, { duration_minutes })} label="مدة الانتظار" />
                      </div>
                    )}
                    {s.type === "wait_for_event" && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <Label className="text-xs">اسم الحدث</Label>
                          <Input
                            value={s.event}
                            onChange={(e) => updateStep(i, { event: e.target.value })}
                          />
                        </div>
                        <div>
                          <Label className="text-xs">مهلة الانتظار</Label>
                          <DurationInput minutes={Number(s.timeout_minutes) || 0} onChange={(timeout_minutes) => updateStep(i, { timeout_minutes })} label="مهلة الانتظار" />
                        </div>
                        <div className="col-span-2">
                          <Label className="text-xs">شرط المطابقة (JSON)</Label>
                          <Textarea
                            className="font-mono text-xs"
                            rows={2}
                            value={s._jsonDrafts?.match ?? JSON.stringify(s.match ?? {}, null, 2)}
                            aria-invalid={s._jsonErrors?.match || undefined}
                            onBlur={() =>
                              s._jsonErrors?.match &&
                              toast.error("صيغة JSON غير صحيحة؛ صححها قبل الحفظ")
                            }
                            onChange={(e) => editJson(i, "match", e.target.value)}
                          />
                        </div>
                      </div>
                    )}
                    {s.type === "condition" && (
                      <div>
                        <Label className="text-xs">الشرط (JSON)</Label>
                        <Textarea
                          className="font-mono text-xs"
                          rows={2}
                          value={s._jsonDrafts?.expr ?? JSON.stringify(s.expr ?? {}, null, 2)}
                          aria-invalid={s._jsonErrors?.expr || undefined}
                          onBlur={() =>
                            s._jsonErrors?.expr &&
                            toast.error("صيغة JSON غير صحيحة؛ صححها قبل الحفظ")
                          }
                          onChange={(e) => editJson(i, "expr", e.target.value)}
                        />
                      </div>
                    )}
                    {(s.type === "condition" || s.type === "wait_for_event") && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {(s.type === "condition"
                          ? [
                              ["onTrue", "عند تحقق الشرط"],
                              ["onFalse", "عند عدم تحققه"],
                            ]
                          : [
                              ["onEvent", "عند وصول الحدث"],
                              ["onTimeout", "عند انتهاء المهلة"],
                            ]
                        ).map(([key, label]) => (
                          <label className="text-xs space-y-1" key={key}>
                            <span>{label}</span>
                            <select
                              className="w-full border rounded h-9 bg-background"
                              value={s[key] ?? ""}
                              onChange={(e) =>
                                updateStep(i, { [key]: e.target.value || undefined })
                              }
                            >
                              <option value="">
                                {key === "onTimeout" ? "إنهاء التشغيل" : "الخطوة التالية"}
                              </option>
                              {steps
                                .filter((target) => target.id !== s.id)
                                .map((target) => (
                                  <option key={target.id} value={target.id}>
                                    {target.label || target.id}
                                  </option>
                                ))}
                            </select>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <Button size="icon" variant="ghost" onClick={() => moveStep(i, -1)}>
                      <ChevronUp className="h-3 w-3" />
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => moveStep(i, 1)}>
                      <ChevronDown className="h-3 w-3" />
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => removeStep(i)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
          {steps.length === 0 && (
            <Card className="p-6 text-center text-muted-foreground">أضف الخطوة الأولى.</Card>
          )}
        </div>
      </div>
    </div>
  );
}
