import { useState } from "react";
import { formatDateTime } from "@aip/shared";
import { ActionStatus, Card, Field, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, supabase } from "../lib/supabase";

interface Agent { id: string; key: string; name: string; description: string; enabled: boolean; active_version: number }
interface Version { id: string; version: number; role_instructions: string; tool_permissions: string[]; notes: string | null; created_by: string; created_at: string }
interface Run { id: string; task: string; status: string; provider: string | null; model: string | null; tokens_in: number | null; tokens_out: number | null; error: string | null; started_at: string; agent_version: number; agents: { key: string } | null }

const TOOLS = ["search.web", "evidence.read", "products.read", "affiliate.read", "links.check", "articles.draft"];

export function Agents() {
  const { isAdmin } = useAuth();
  const agents = useLoad("agents", () => q<Agent[]>(supabase.from("agents").select("*").order("key")));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = agents.data?.find((a) => a.id === selectedId) ?? null;
  const runs = useLoad(`runs:${selectedId ?? "all"}`, () => {
    let query = supabase.from("aip_agent_runs")
      .select("id, task, status, provider, model, tokens_in, tokens_out, error, started_at, agent_version, agents(key)")
      .order("started_at", { ascending: false }).limit(50);
    if (selectedId) query = query.eq("agent_id", selectedId);
    return q<Run[]>(query);
  });
  const action = useAction();

  return (
    <Page title="Agents" description="Ten agents with fixed responsibilities. Global safety rules are built into the code; here you can switch agents off or change their role instructions and tool permissions (layers 2 and 4).">
      <ActionStatus action={action} />
      <Card>
        <LoadState loading={agents.loading} error={agents.error}>
          <Table
            rows={agents.data}
            rowKey={(r) => r.id}
            selectedKey={selectedId}
            onRowClick={(r) => setSelectedId(r.id === selectedId ? null : r.id)}
            columns={[
              { header: "Agent", render: (r) => <span><span className="font-medium">{r.name}</span> <code className="text-xs text-slate-500">{r.key}</code></span> },
              { header: "Responsibility", render: (r) => <span className="text-slate-600">{r.description}</span> },
              { header: "Version", render: (r) => `v${r.active_version}` },
              {
                header: "Enabled",
                render: (r) => isAdmin ? (
                  <button
                    className={r.enabled ? "btn-secondary" : "btn-danger"}
                    onClick={(e) => {
                      e.stopPropagation();
                      void action.run(() => q(supabase.from("agents").update({ enabled: !r.enabled }).eq("id", r.id)), `${r.name} ${r.enabled ? "disabled" : "enabled"}.`, agents.reload);
                    }}
                  >{r.enabled ? "On" : "Off"}</button>
                ) : (r.enabled ? "On" : "Off"),
              },
            ]}
          />
        </LoadState>
      </Card>
      {selected && <AgentVersions key={selected.id} agent={selected} canEdit={isAdmin} onChange={agents.reload} />}
      <Card title={selected ? `Recent runs: ${selected.name}` : "Recent runs"} actions={<button className="btn-secondary" onClick={runs.reload}>Refresh</button>}>
        <LoadState loading={runs.loading} error={runs.error}>
          <Table
            rows={runs.data}
            rowKey={(r) => r.id}
            columns={[
              { header: "Started", render: (r) => <span className="text-xs">{formatDateTime(r.started_at)}</span> },
              { header: "Agent", render: (r) => `${r.agents?.key ?? "?"} v${r.agent_version}` },
              { header: "Task", render: (r) => <code className="text-xs">{r.task}</code> },
              { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
              { header: "Provider", render: (r) => r.provider ? `${r.provider}${r.model ? ` / ${r.model}` : ""}` : "none" },
              { header: "Tokens", render: (r) => r.tokens_in != null ? `${r.tokens_in} / ${r.tokens_out ?? 0}` : "–" },
              { header: "Error", render: (r) => <span className="text-xs text-red-700">{r.error ?? ""}</span> },
            ]}
          />
        </LoadState>
      </Card>
    </Page>
  );
}

function AgentVersions({ agent, canEdit, onChange }: { agent: Agent; canEdit: boolean; onChange: () => void }) {
  const versions = useLoad(`versions:${agent.id}`, () =>
    q<Version[]>(supabase.from("agent_versions").select("*").eq("agent_id", agent.id).order("version", { ascending: false })));
  const active = versions.data?.find((v) => v.version === agent.active_version);
  const [draft, setDraft] = useState<{ text: string; tools: string[]; notes: string } | null>(null);
  const action = useAction();

  const save = () => action.run(async () => {
    if (!draft) return;
    const next = Math.max(0, ...(versions.data ?? []).map((v) => v.version)) + 1;
    await q(supabase.from("agent_versions").insert({
      agent_id: agent.id, version: next, role_instructions: draft.text, tool_permissions: draft.tools,
      notes: draft.notes || null, created_by: "dashboard",
    }));
    await q(supabase.from("agents").update({ active_version: next }).eq("id", agent.id));
    setDraft(null);
  }, "New version saved and activated.", () => { versions.reload(); onChange(); });

  return (
    <Card title={`${agent.name}: role instructions`}>
      <ActionStatus action={action} />
      <LoadState loading={versions.loading} error={versions.error}>
        {draft ? (
          <div className="space-y-3">
            <Field label="Role instructions"><textarea className="input min-h-48 font-mono text-xs" value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} /></Field>
            <fieldset>
              <legend className="label">Tool permissions</legend>
              <div className="flex flex-wrap gap-3 text-sm">
                {TOOLS.map((t) => (
                  <label key={t} className="flex items-center gap-1">
                    <input type="checkbox" checked={draft.tools.includes(t)} onChange={(e) => setDraft({ ...draft, tools: e.target.checked ? [...draft.tools, t] : draft.tools.filter((x) => x !== t) })} />
                    <code className="text-xs">{t}</code>
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label="Change note"><input className="input" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></Field>
            <div className="flex gap-2">
              <button className="btn-primary" disabled={action.busy || draft.text.trim().length < 20} onClick={() => void save()}>Save as new version</button>
              <button className="btn-secondary" onClick={() => setDraft(null)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <pre className="whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-xs">{active?.role_instructions ?? "No version recorded yet: the worker records version 1 from code on its first run."}</pre>
            <p className="text-sm">Tools: {active?.tool_permissions.length ? active.tool_permissions.map((t) => <code key={t} className="mr-2 text-xs">{t}</code>) : "none"}</p>
            {canEdit && active && (
              <button className="btn-secondary" onClick={() => setDraft({ text: active.role_instructions, tools: active.tool_permissions, notes: "" })}>Edit (creates a new version)</button>
            )}
            {(versions.data?.length ?? 0) > 1 && (
              <ul className="text-sm text-slate-600">
                {versions.data!.map((v) => (
                  <li key={v.id} className="flex items-center gap-2">
                    v{v.version} · {formatDateTime(v.created_at)} · {v.created_by}{v.notes ? ` · ${v.notes}` : ""}
                    {canEdit && v.version !== agent.active_version && (
                      <button className="text-brand-700 underline" onClick={() => void action.run(() => q(supabase.from("agents").update({ active_version: v.version }).eq("id", agent.id)), `Version ${v.version} activated.`, onChange)}>activate</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </LoadState>
    </Card>
  );
}
