import type { Metadata } from "next";
import { requireStaff } from "@/lib/admin/session";
import { createClient } from "@/server/supabase/server";
import { Notice, PageHeader, Panel, PermissionDenied, pageClass } from "../../_components/ui";

export const metadata: Metadata = { title: "Audit log" };

type AuditEntry = {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string | null;
  after_data: Record<string, unknown> | null;
  created_at: string;
  actor_id: string | null;
};

export default async function AuditPage() {
  const { can } = await requireStaff();
  if (!can.admin) {
    return (
      <div className={pageClass}>
        <PermissionDenied need="Only admins can view the newsroom audit log." />
      </div>
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("audit_log")
    .select("id,action,entity_type,entity_id,after_data,created_at,actor_id")
    .order("created_at", { ascending: false })
    .limit(100);

  const entries = (data ?? []) as AuditEntry[];

  return (
    <div className={pageClass}>
      <PageHeader title="Audit log" note="Latest 100 administrative and editorial actions" />

      {error ? (
        <Notice tone="error">Audit records could not be loaded right now.</Notice>
      ) : (
        <Panel id="audit-entries" title="Activity" aside={`${entries.length} entries`}>
          {entries.length > 0 ? (
            <ol className="divide-y divide-cm-rule border-t border-cm-rule">
              {entries.map((entry) => (
                <li key={entry.id} className="grid gap-1.5 py-3.5 sm:grid-cols-[1fr_auto] sm:items-start">
                  <div className="min-w-0">
                    <p className="font-bold">
                      {entry.action} · {entry.entity_type}
                    </p>
                    <p className="text-[13px] text-cm-meta">
                      Entity: {entry.entity_id ?? "—"} · Actor: {entry.actor_id ?? "system"}
                    </p>
                    {entry.after_data && (
                      <pre className="mt-2 overflow-x-auto bg-cm-paper p-2 text-xs text-cm-ink">
                        {JSON.stringify(entry.after_data)}
                      </pre>
                    )}
                  </div>
                  <time className="text-[13px] text-cm-meta whitespace-nowrap">
                    {new Date(entry.created_at).toLocaleString()}
                  </time>
                </li>
              ))}
            </ol>
          ) : (
            <p className="border-t border-cm-rule pt-4 text-[15px] text-cm-meta">No audit entries recorded yet.</p>
          )}
        </Panel>
      )}
    </div>
  );
}
