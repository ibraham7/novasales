import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "@/lib/toast";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { createWorkflowFromRecipe, listWorkflows, toggleWorkflow } from "@/modules/workflow";
import { RECIPES, recipeStatus } from "@/modules/workflow/recipes";

/** Ready-made automations. A recipe already added is shown as such (on, or off with a switch-on button), never offered again. */
export function RecipesTab({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const create = useServerFn(createWorkflowFromRecipe);
  const toggle = useServerFn(toggleWorkflow);
  const list = useServerFn(listWorkflows);
  const workflows = useQuery({ queryKey: ["workflows"], queryFn: () => list() });
  const done = () => qc.invalidateQueries({ queryKey: ["workflows"] });
  const add = useMutation({
    mutationFn: (recipeId: string) => create({ data: { recipeId } }),
    onSuccess: () => { toast.success("أُضيفت الأتمتة وهي مطفأة. افتحها وراجع الصياغة ثم فعّلها."); done(); },
    onError: (e: any) => toast.error(e.message),
  });
  const enable = useMutation({
    mutationFn: (id: string) => toggle({ data: { id, is_active: true } }),
    onSuccess: () => { toast.success("تم التفعيل."); done(); },
    onError: (e: any) => toast.error(e.message),
  });
  const rows = workflows.data?.workflows ?? [];
  const busy = add.isPending || enable.isPending;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {RECIPES.map((r) => {
        const s = recipeStatus(r.id, rows);
        return (
          <Card key={r.id} className="p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{r.title}</span>
              <Badge variant="outline">{r.category}</Badge>
              <Badge variant="secondary">{r.audience}</Badge>
              {s.state === "on" && <Badge>مفعّلة</Badge>}
            </div>
            <p className="text-sm text-muted-foreground">{r.description}</p>
            {s.state === "on" && <Button size="sm" variant="outline" disabled>مفعّلة وجاهزة ✓</Button>}
            {s.state === "off" && <Button size="sm" disabled={!canManage || busy} onClick={() => enable.mutate(s.workflowId!)}>موجودة ومعطّلة — تفعيل</Button>}
            {s.state === "none" && <Button size="sm" disabled={!canManage || busy || workflows.isLoading} onClick={() => add.mutate(r.id)}>إضافة (تُنشأ مطفأة)</Button>}
          </Card>
        );
      })}
    </div>
  );
}
