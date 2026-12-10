import type { Sql } from "../db.ts";
import { AGENT_DEFINITIONS, type ToolPermission } from "../core/instructions.ts";
import { PermanentError, type AgentKey } from "../core/types.ts";

export interface AgentRole {
  agentId: string;
  key: AgentKey;
  version: number;
  enabled: boolean;
  roleInstructions: string;
  toolPermissions: string[];
}

/** Daily budget reached: the job should wait until tomorrow, not fail. */
export class BudgetExceededError extends Error {
  override name = "BudgetExceededError";
}

let registered = false;

/** Record version 1 of each agent's role from code, once per database. */
export async function ensureAgentRegistry(sql: Sql): Promise<void> {
  if (registered) return;
  for (const def of Object.values(AGENT_DEFINITIONS)) {
    await sql`
      insert into public.agent_versions (agent_id, version, role_instructions, tool_permissions, created_by, notes)
      select a.id, 1, ${def.roleInstructions}, ${sql.array(def.toolPermissions)}::text[], 'system', 'Default role from code.'
      from public.agents a where a.key = ${def.key}
      on conflict (agent_id, version) do nothing`;
  }
  registered = true;
}

export async function agentRole(sql: Sql, key: AgentKey): Promise<AgentRole> {
  await ensureAgentRegistry(sql);
  const rows = await sql<
    { id: string; enabled: boolean; active_version: number; role_instructions: string | null; tool_permissions: string[] | null }[]
  >`
    select a.id, a.enabled, a.active_version, v.role_instructions, v.tool_permissions
    from public.agents a
    left join public.agent_versions v on v.agent_id = a.id and v.version = a.active_version
    where a.key = ${key}`;
  const row = rows[0];
  if (!row) throw new PermanentError(`Agent ${key} is not registered.`);
  const fallback = AGENT_DEFINITIONS[key];
  return {
    agentId: row.id,
    key,
    version: row.active_version,
    enabled: row.enabled,
    roleInstructions: row.role_instructions ?? fallback.roleInstructions,
    toolPermissions: row.tool_permissions ?? fallback.toolPermissions,
  };
}

/** Layer 4 of the instruction architecture: enforced here, never by the model. */
export function requireTool(role: AgentRole, tool: ToolPermission): void {
  if (!role.toolPermissions.includes(tool)) {
    throw new PermanentError(`Agent "${role.key}" (version ${role.version}) is not permitted to use ${tool}.`);
  }
}

export function requireEnabled(role: AgentRole): void {
  if (!role.enabled) throw new PermanentError(`Agent "${role.key}" is disabled in the dashboard.`);
}

export async function startRun(
  sql: Sql,
  role: AgentRole,
  task: string,
  jobId: string | null,
  input: Record<string, unknown>,
  provider: string | null = null,
  model: string | null = null,
): Promise<string> {
  const rows = await sql<{ id: string }[]>`
    insert into public.aip_agent_runs (agent_id, agent_version, job_id, task, provider, model, input)
    values (${role.agentId}, ${role.version}, ${jobId}, ${task}, ${provider}, ${model}, ${sql.json(input as never)})
    returning id`;
  return rows[0]!.id;
}

export async function finishRun(
  sql: Sql,
  runId: string,
  result: { ok: boolean; output?: unknown; error?: string; tokensIn?: number; tokensOut?: number },
): Promise<void> {
  await sql`
    update public.aip_agent_runs
       set status = ${result.ok ? "succeeded" : "failed"},
           output = ${result.output === undefined ? null : sql.json(result.output as never)},
           error = ${result.error ?? null},
           tokens_in = ${result.tokensIn ?? null},
           tokens_out = ${result.tokensOut ?? null},
           finished_at = now()
     where id = ${runId}`;
}

export async function logTask(sql: Sql, runId: string, kind: string, detail: Record<string, unknown>, status: "done" | "skipped" | "failed" = "done") {
  await sql`insert into public.agent_tasks (agent_run_id, kind, status, detail)
            values (${runId}, ${kind}, ${status}, ${sql.json(detail as never)})`;
}

export async function checkAiBudget(sql: Sql): Promise<void> {
  const rows = await sql<{ used: number; limit: number }[]>`
    select (select count(*)::int from public.aip_agent_runs
             where provider is not null and provider <> 'mock' and started_at >= date_trunc('day', now())) as used,
           coalesce((select (value #>> '{}')::int from public.system_settings where key = 'ai.daily_call_limit'), 150) as limit`;
  const { used, limit } = rows[0]!;
  if (used >= limit) throw new BudgetExceededError(`Daily AI call limit reached (${used}/${limit}).`);
}

export async function checkSearchBudget(sql: Sql): Promise<void> {
  const rows = await sql<{ used: number; limit: number }[]>`
    select (select count(*)::int from public.search_queries
             where provider <> 'mock' and executed_at >= date_trunc('day', now())) as used,
           coalesce((select (value #>> '{}')::int from public.system_settings where key = 'search.daily_query_limit'), 30) as limit`;
  const { used, limit } = rows[0]!;
  if (used >= limit) throw new BudgetExceededError(`Daily search query limit reached (${used}/${limit}).`);
}
