import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Building2, Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { listMyOrganizations, switchActiveOrganization } from "@/modules/identity";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { sectionPath } from "@/lib/section-path";
import { clearPersistedQueries } from "@/lib/query-persist";

/** Shows the current organization at the top of the menu. Someone in more than one
 * organization can switch from here; everyone else just sees the name. */
export function OrgSwitcher() {
  const listOrgs = useServerFn(listMyOrganizations);
  const switchOrg = useServerFn(switchActiveOrganization);
  const qc = useQueryClient();
  const orgsQ = useQuery({ queryKey: ["my-orgs"], queryFn: () => listOrgs(), staleTime: 60_000 });

  const switchMut = useMutation({
    mutationFn: (id: string) => switchOrg({ data: { organizationId: id } }),
    onSuccess: () => {
      // Nothing of the old organization may show after the switch: drop the lists kept in memory
      // and the copy saved in the browser (restored on load), then reload.
      qc.clear();
      clearPersistedQueries();
      window.location.assign(sectionPath(window.location.pathname));
    },
    onError: (e: Error) => toast.error(e.message || "تعذّر تبديل المؤسسة"),
  });

  const orgs = orgsQ.data ?? [];
  const current = orgs.find((o) => o.is_current);
  if (!current) return null;

  const label = (
    <span className="flex min-w-0 items-center gap-2">
      <Building2 className="h-4 w-4 shrink-0" />
      <span className="truncate" title={current.name}>{current.name}</span>
    </span>
  );

  if (orgs.length < 2) {
    return (
      <div className="mx-3 mt-3 rounded-lg border border-sidebar-border px-3 py-2 text-sm text-sidebar-foreground/80">
        {label}
      </div>
    );
  }

  return (
    <DropdownMenu dir="rtl">
      <DropdownMenuTrigger
        data-tour="org-switcher"
        disabled={switchMut.isPending}
        className="mx-3 mt-3 flex w-[calc(100%-1.5rem)] items-center justify-between gap-2 rounded-lg border border-sidebar-border px-3 py-2 text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent"
        aria-label="تبديل المؤسسة"
      >
        {label}
        {switchMut.isPending ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
        ) : (
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-60" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>مؤسساتي</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {orgs.map((o) => (
          <DropdownMenuItem
            key={o.id}
            disabled={o.is_current}
            onSelect={() => !o.is_current && switchMut.mutate(o.id)}
            className="justify-between gap-2"
          >
            <span className="truncate" title={o.name}>{o.name}</span>
            {o.is_current && <Check className="h-4 w-4 shrink-0" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
