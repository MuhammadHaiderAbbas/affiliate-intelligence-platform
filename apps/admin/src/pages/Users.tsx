import { Fragment, useState, type FormEvent } from "react";
import { formatDateTime } from "@aip/shared";
import { ActionStatus, Badge, Card, Field, LoadState, Page, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { rpc } from "../lib/supabase";

interface Staff { user_id: string; email: string; display_name: string | null; roles: string[]; last_sign_in_at: string | null }
interface Found { user_id: string; email: string; created_at: string; last_sign_in_at: string | null }

const ROLES = [
  { role: "owner", description: "Everything, including roles and billing." },
  { role: "admin", description: "Settings, catalogue, publishing, refunds and the emergency stop." },
  { role: "editor", description: "Edit and submit articles; cannot change live pages." },
  { role: "viewer", description: "Read-only access to the dashboard." },
];

export function Users() {
  const { isOwner, session } = useAuth();
  const staff = useLoad("staff", () => rpc<Staff[]>("admin_list_staff"));
  const [found, setFound] = useState<Found | null>(null);
  const action = useAction();

  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "");
    setFound(null);
    void action.run(async () => {
      const [user] = await rpc<Found[]>("admin_find_user", { p_email: email });
      if (!user) throw new Error("No account with that email. Create it first in Supabase (Authentication → Users → Invite) or with scripts/create-admin.mjs.");
      setFound(user);
    });
  }

  const grant = (userId: string, role: string) =>
    action.run(() => rpc("admin_grant_role", { target_user: userId, target_role: role }), `Granted ${role}.`, () => { staff.reload(); setFound(null); });
  const revoke = (userId: string, role: string) =>
    confirm(`Remove the ${role} role?`) && action.run(() => rpc("admin_revoke_role", { target_user: userId, target_role: role }), `Removed ${role}.`, staff.reload);

  return (
    <Page title="Users" description="Access is private: public sign-up is off, and only accounts with a staff role can use this dashboard. Customers (subscribers) need no role.">
      <ActionStatus action={action} />
      <Card title="Staff">
        <LoadState loading={staff.loading} error={staff.error}>
          <Table rows={staff.data} rowKey={(r) => r.user_id} columns={[
            { header: "Email", render: (r) => <>{r.email}{r.user_id === session?.user.id && <span className="ml-1 text-xs text-slate-500">(you)</span>}</> },
            { header: "Roles", render: (r) => (
              <span className="flex flex-wrap gap-1">
                {r.roles.map((role) => (
                  <span key={role} className="inline-flex items-center gap-1">
                    <Badge tone={role === "owner" ? "red" : role === "admin" ? "amber" : "blue"}>{role}</Badge>
                    {isOwner && !(role === "owner" && r.user_id === session?.user.id) && (
                      <button className="text-xs text-slate-500 hover:text-red-700" aria-label={`Remove ${role} from ${r.email}`} onClick={() => void revoke(r.user_id, role)}>×</button>
                    )}
                  </span>
                ))}
              </span>
            ) },
            { header: "Last sign-in", render: (r) => <span className="text-xs">{formatDateTime(r.last_sign_in_at)}</span> },
          ]} />
        </LoadState>
      </Card>
      {isOwner ? (
        <Card title="Grant a role">
          <form className="flex flex-wrap items-end gap-3" onSubmit={find}>
            <Field label="Account email"><input name="email" type="email" className="input w-80" required /></Field>
            <button className="btn-secondary" disabled={action.busy}>Find account</button>
          </form>
          {found && (
            <div className="mt-4 space-y-2 rounded-md border border-slate-200 p-3 text-sm">
              <p><strong>{found.email}</strong> · created {formatDateTime(found.created_at)} · last sign-in {formatDateTime(found.last_sign_in_at)}</p>
              <div className="flex flex-wrap gap-2">
                {ROLES.map((r) => (
                  <button key={r.role} className={r.role === "owner" ? "btn-danger" : "btn-secondary"} title={r.description} disabled={action.busy}
                    onClick={() => (r.role !== "owner" || confirm("Owners can do everything, including removing you. Continue?")) && void grant(found.user_id, r.role)}>
                    Grant {r.role}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
      ) : <p className="text-sm text-slate-500">Only owners can grant or remove roles.</p>}
      <Card title="Roles">
        <dl className="grid gap-2 text-sm sm:grid-cols-[8rem_1fr]">
          {ROLES.map((r) => <Fragment key={r.role}><dt className="font-medium">{r.role}</dt><dd className="text-slate-600">{r.description}</dd></Fragment>)}
        </dl>
      </Card>
    </Page>
  );
}
