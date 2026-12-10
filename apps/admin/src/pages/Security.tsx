import { useState } from "react";
import { formatDateTime } from "@aip/shared";
import { ActionStatus, Badge, Card, Json, LoadState, Page, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, rpc, supabase } from "../lib/supabase";

interface Rule { key: string; description: string; severity: "block" | "warn"; config: Record<string, unknown>; enabled: boolean; updated_at: string }
interface AuditRow { id: number; actor: string; action: string; entity_type: string; entity_id: string | null; detail: Record<string, unknown>; created_at: string }

// Mirrors MANDATORY_RULES in supabase/functions/_shared/core/quality-gate.ts:
// the gate keeps these on at "block" whatever the database says.
const MANDATORY = new Set(["disclosure_present", "sources_verified", "no_mock_evidence", "restricted_category", "https_links_only"]);

export function Security() {
  const { isAdmin } = useAuth();
  const rules = useLoad("rules", () => q<Rule[]>(supabase.from("policy_rules").select("*").order("key")));
  const emergency = useLoad("emergency", () => q<{ value: boolean }[]>(supabase.from("system_settings").select("value").eq("key", "emergency.stop")));
  const audit = useLoad("audit", () => rpc<AuditRow[]>("admin_recent_audit_logs", { p_limit: 200 }));
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [openAudit, setOpenAudit] = useState<number | null>(null);
  const action = useAction();
  const stopped = emergency.data?.[0]?.value === true;

  const update = (key: string, patch: Partial<Rule>, notice: string, after?: () => void) =>
    action.run(() => q(supabase.from("policy_rules").update(patch).eq("key", key)), notice, () => { rules.reload(); audit.reload(); after?.(); });

  const saveConfig = (key: string) => {
    let config: unknown = null;
    try {
      config = JSON.parse(draft);
    } catch {
      // handled below
    }
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      void action.run(() => Promise.reject(new Error("Config must be a JSON object, for example {\"min\": 2}.")));
      return;
    }
    void update(key, { config: config as Record<string, unknown> }, "Rule updated.", () => setEditing(null));
  };

  return (
    <Page title="Security & compliance" description="Publishing rules the deterministic quality gate enforces, the emergency controller and the audit trail. Agents cannot change any of these.">
      <ActionStatus action={action} />
      <Card title="Emergency controller">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Badge tone={stopped ? "red" : "green"}>{stopped ? "STOPPED" : "running"}</Badge>
          <span className="text-slate-600">When stopped, the worker runs only emergency jobs (such as unpublishing) and nothing is published.</span>
          {isAdmin && emergency.data && (stopped
            ? <button className="btn-primary" disabled={action.busy} onClick={() => action.run(() => q(supabase.from("system_settings").update({ value: false }).eq("key", "emergency.stop")), "Emergency stop released.", () => { emergency.reload(); audit.reload(); })}>Release</button>
            : <button className="btn-danger" disabled={action.busy} onClick={() => confirm("Stop all agent work except emergency jobs?") && action.run(() => q(supabase.from("system_settings").update({ value: true }).eq("key", "emergency.stop")), "Emergency stop is ON.", () => { emergency.reload(); audit.reload(); })}>Emergency stop</button>)}
        </div>
      </Card>
      <Card title="Publishing rules">
        <LoadState loading={rules.loading} error={rules.error}>
          <Table rows={rules.data} rowKey={(r) => r.key} columns={[
            { header: "Rule", render: (r) => (
              <div>
                <code className="text-xs font-semibold">{r.key}</code> {MANDATORY.has(r.key) && <Badge tone="red">mandatory</Badge>}
                <p className="text-xs text-slate-600">{r.description}</p>
              </div>
            ) },
            { header: "Severity", render: (r) => (isAdmin && !MANDATORY.has(r.key)
              ? <select className="input w-24 py-1" value={r.severity} onChange={(e) => void update(r.key, { severity: e.target.value as Rule["severity"] }, "Severity changed.")} aria-label={`Severity of ${r.key}`}><option>block</option><option>warn</option></select>
              : <Badge tone={r.severity === "block" ? "red" : "amber"}>{r.severity}</Badge>) },
            { header: "Enabled", render: (r) => (
              <input type="checkbox" checked={r.enabled} disabled={!isAdmin || MANDATORY.has(r.key) || action.busy}
                onChange={(e) => void update(r.key, { enabled: e.target.checked }, e.target.checked ? "Rule enabled." : "Rule disabled.")} aria-label={`Enable ${r.key}`} />
            ) },
            { header: "Config", render: (r) => editing === r.key ? (
              <div className="space-y-2">
                <textarea className="input min-h-24 font-mono text-xs" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={`Config for ${r.key}`} />
                <div className="flex gap-2"><button className="btn-primary" onClick={() => saveConfig(r.key)}>Save</button><button className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button></div>
              </div>
            ) : (
              <div className="flex items-start gap-2">
                <code className="max-w-xs break-all text-xs">{JSON.stringify(r.config)}</code>
                {isAdmin && <button className="text-xs text-brand-700 hover:underline" onClick={() => { setEditing(r.key); setDraft(JSON.stringify(r.config, null, 2)); }}>Edit</button>}
              </div>
            ) },
          ]} />
          <p className="mt-3 text-xs text-slate-500">Mandatory rules are enforced in code as well: even if changed here, the quality gate keeps them on at "block".</p>
        </LoadState>
      </Card>
      <Card title="Audit log">
        <LoadState loading={audit.loading} error={audit.error}>
          <Table rows={audit.data} rowKey={(r) => String(r.id)} onRowClick={(r) => setOpenAudit(openAudit === r.id ? null : r.id)} selectedKey={openAudit === null ? null : String(openAudit)} columns={[
            { header: "When", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
            { header: "Actor", render: (r) => <span className="text-xs">{r.actor}</span> },
            { header: "Action", render: (r) => <code className="text-xs">{r.action}</code> },
            { header: "Entity", render: (r) => <span className="text-xs">{r.entity_type}{r.entity_id ? ` ${r.entity_id.slice(0, 12)}` : ""}</span> },
          ]} />
          {openAudit !== null && <div className="mt-3"><Json value={audit.data?.find((r) => r.id === openAudit)?.detail} /></div>}
        </LoadState>
      </Card>
    </Page>
  );
}
