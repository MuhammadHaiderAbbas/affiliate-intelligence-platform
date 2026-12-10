import { useState, type FormEvent } from "react";
import { formatDateTime, formatGbp } from "@aip/shared";
import { ActionStatus, Card, Field, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, supabase } from "../lib/supabase";

interface Network { id: string; name: string; slug: string; status: string; website_url: string | null }
interface Merchant { id: string; name: string; slug: string; website_url: string | null; status: string }
interface Programme { id: string; name: string; commission_type: string; commission_value: number; cookie_days: number | null; status: string; network_id: string | null; merchant_id: string | null; affiliate_networks: { name: string } | null; merchants: { name: string } | null }
interface Offer { id: string; url: string; price: number | null; availability: string; status: string; last_checked_at: string | null; products: { brand: string | null; name: string } | null; merchants: { name: string } | null; affiliate_programmes: { name: string; status: string } | null }
interface Link { id: string; slug: string; destination_url: string; status: string; last_checked_at: string | null; last_status_code: number | null }

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function Affiliates() {
  const { isAdmin } = useAuth();
  const networks = useLoad("networks", () => q<Network[]>(supabase.from("affiliate_networks").select("*").order("name")));
  const merchants = useLoad("merchants", () => q<Merchant[]>(supabase.from("merchants").select("*").order("name")));
  const programmes = useLoad("programmes", () => q<Programme[]>(supabase.from("affiliate_programmes").select("*, affiliate_networks(name), merchants(name)").order("name")));
  const offers = useLoad("offers", () => q<Offer[]>(supabase.from("product_offers").select("id, url, price, availability, status, last_checked_at, products(brand, name), merchants(name), affiliate_programmes(name, status)").order("updated_at", { ascending: false }).limit(200)));
  const links = useLoad("links", () => q<Link[]>(supabase.from("affiliate_links").select("*").order("created_at", { ascending: false }).limit(200)));
  const products = useLoad("product-options", () => q<Array<{ id: string; brand: string | null; name: string }>>(supabase.from("products").select("id, brand, name").in("status", ["verified", "published"]).order("name")));
  const action = useAction();
  const reloadAll = () => { programmes.reload(); offers.reload(); merchants.reload(); links.reload(); networks.reload(); };

  return (
    <Page title="Affiliates" description="Networks, merchants, programmes, offers and tracked links. Only approved programmes produce tracked /go/ links when an article is published.">
      <ActionStatus action={action} />
      <Card title="Networks">
        <LoadState loading={networks.loading} error={networks.error}>
          <Table rows={networks.data} rowKey={(r) => r.id} columns={[
            { header: "Network", render: (r) => r.name },
            { header: "Status", render: (r) => isAdmin ? (
              <select className="input w-40" value={r.status} aria-label={`${r.name} status`} onChange={(e) => action.run(() => q(supabase.from("affiliate_networks").update({ status: e.target.value }).eq("id", r.id)), "Network updated.", networks.reload)}>
                {["not_applied", "pending", "active", "inactive"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
              </select>
            ) : <StatusBadge status={r.status} /> },
            { header: "Website", render: (r) => r.website_url ? <a className="text-brand-700 hover:underline" href={r.website_url} target="_blank" rel="noopener noreferrer">{r.website_url}</a> : "–" },
          ]} />
        </LoadState>
      </Card>

      {isAdmin && (
        <div className="grid gap-6 lg:grid-cols-3">
          <MerchantForm onSubmit={(row) => action.run(() => q(supabase.from("merchants").insert(row)), "Merchant added.", reloadAll)} />
          <ProgrammeForm networks={networks.data ?? []} merchants={merchants.data ?? []} onSubmit={(row) => action.run(() => q(supabase.from("affiliate_programmes").insert(row)), "Programme added.", reloadAll)} />
          <OfferForm products={products.data ?? []} merchants={merchants.data ?? []} programmes={programmes.data ?? []} onSubmit={(row) => action.run(() => q(supabase.from("product_offers").upsert(row, { onConflict: "product_id,merchant_id" })), "Offer saved.", reloadAll)} />
        </div>
      )}

      <Card title="Programmes">
        <LoadState loading={programmes.loading} error={programmes.error}>
          <Table rows={programmes.data} rowKey={(r) => r.id} empty="No programmes yet. Add one after a network approves you." columns={[
            { header: "Programme", render: (r) => r.name },
            { header: "Network", render: (r) => r.affiliate_networks?.name ?? "–" },
            { header: "Merchant", render: (r) => r.merchants?.name ?? "–" },
            { header: "Commission", render: (r) => r.commission_type === "percent" ? `${Number(r.commission_value)}%` : formatGbp(r.commission_value) },
            { header: "Status", render: (r) => isAdmin ? (
              <select className="input w-32" value={r.status} aria-label={`${r.name} status`} onChange={(e) => action.run(() => q(supabase.from("affiliate_programmes").update({ status: e.target.value }).eq("id", r.id)), "Programme updated.", programmes.reload)}>
                {["applied", "approved", "rejected", "paused"].map((s) => <option key={s}>{s}</option>)}
              </select>
            ) : <StatusBadge status={r.status} /> },
          ]} />
        </LoadState>
      </Card>

      <Card title="Offers">
        <LoadState loading={offers.loading} error={offers.error}>
          <Table rows={offers.data} rowKey={(r) => r.id} columns={[
            { header: "Product", render: (r) => [r.products?.brand, r.products?.name].filter(Boolean).join(" ") },
            { header: "Merchant", render: (r) => r.merchants?.name ?? "–" },
            { header: "Programme", render: (r) => r.affiliate_programmes ? <>{r.affiliate_programmes.name} <StatusBadge status={r.affiliate_programmes.status} /></> : "none" },
            { header: "Price", render: (r) => formatGbp(r.price) },
            { header: "Checked", render: (r) => <span className="text-xs">{formatDateTime(r.last_checked_at)}</span> },
            { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </LoadState>
      </Card>

      <Card title="Tracked links" actions={<span className="text-xs text-slate-500">Checked by the monitoring agent twice a day</span>}>
        <LoadState loading={links.loading} error={links.error}>
          <Table rows={links.data} rowKey={(r) => r.id} empty="Links are created automatically when an article with an approved offer is published." columns={[
            { header: "Slug", render: (r) => <code className="text-xs">/go/{r.slug}/</code> },
            { header: "Destination", render: (r) => <span className="break-all text-xs">{r.destination_url}</span> },
            { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
            { header: "Last check", render: (r) => <span className="text-xs">{formatDateTime(r.last_checked_at)} {r.last_status_code ? `(${r.last_status_code})` : ""}</span> },
            { header: "", render: (r) => isAdmin && (
              <button className="btn-secondary" onClick={() => action.run(() => q(supabase.from("affiliate_links").update({ status: r.status === "disabled" ? "active" : "disabled" }).eq("id", r.id)), "Link updated.", links.reload)}>
                {r.status === "disabled" ? "Enable" : "Disable"}
              </button>
            ) },
          ]} />
        </LoadState>
      </Card>
    </Page>
  );
}

function formValues(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
  form.reset();
  return values;
}

function MerchantForm({ onSubmit }: { onSubmit: (row: Record<string, unknown>) => void }) {
  return (
    <Card title="Add merchant">
      <form className="space-y-3" onSubmit={(e) => {
        const v = formValues(e);
        onSubmit({ name: v.name, slug: slugify(v.name ?? ""), website_url: v.website_url || null });
      }}>
        <Field label="Name"><input name="name" className="input" required /></Field>
        <Field label="Website"><input name="website_url" type="url" className="input" placeholder="https://" /></Field>
        <button className="btn-primary">Add</button>
      </form>
    </Card>
  );
}

function ProgrammeForm({ networks, merchants, onSubmit }: { networks: Network[]; merchants: Merchant[]; onSubmit: (row: Record<string, unknown>) => void }) {
  return (
    <Card title="Add programme">
      <form className="space-y-3" onSubmit={(e) => {
        const v = formValues(e);
        onSubmit({
          name: v.name, network_id: v.network_id || null, merchant_id: v.merchant_id || null, commission_type: v.commission_type,
          commission_value: Number(v.commission_value), cookie_days: v.cookie_days ? Number(v.cookie_days) : null, status: v.status,
        });
      }}>
        <Field label="Name"><input name="name" className="input" required /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Network"><select name="network_id" className="input"><option value="">–</option>{networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></Field>
          <Field label="Merchant"><select name="merchant_id" className="input"><option value="">–</option>{merchants.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
          <Field label="Type"><select name="commission_type" className="input"><option value="percent">Percent</option><option value="flat">Flat (GBP)</option></select></Field>
          <Field label="Value"><input name="commission_value" type="number" step="0.001" min="0" className="input" required /></Field>
          <Field label="Cookie days"><input name="cookie_days" type="number" min="0" className="input" /></Field>
          <Field label="Status"><select name="status" className="input">{["applied", "approved", "rejected", "paused"].map((s) => <option key={s}>{s}</option>)}</select></Field>
        </div>
        <button className="btn-primary">Add</button>
      </form>
    </Card>
  );
}

function OfferForm({ products, merchants, programmes, onSubmit }: {
  products: Array<{ id: string; brand: string | null; name: string }>; merchants: Merchant[]; programmes: Programme[];
  onSubmit: (row: Record<string, unknown>) => void;
}) {
  const [merchantId, setMerchantId] = useState("");
  return (
    <Card title="Add or update offer">
      <form className="space-y-3" onSubmit={(e) => {
        const v = formValues(e);
        onSubmit({
          product_id: v.product_id, merchant_id: v.merchant_id, programme_id: v.programme_id || null, url: v.url,
          price: v.price ? Number(v.price) : null, availability: v.availability, last_checked_at: new Date().toISOString(), status: "active",
        });
        setMerchantId("");
      }}>
        <Field label="Product"><select name="product_id" className="input" required><option value="">Choose…</option>{products.map((p) => <option key={p.id} value={p.id}>{[p.brand, p.name].filter(Boolean).join(" ")}</option>)}</select></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Merchant"><select name="merchant_id" className="input" required value={merchantId} onChange={(e) => setMerchantId(e.target.value)}><option value="">Choose…</option>{merchants.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
          <Field label="Programme"><select name="programme_id" className="input"><option value="">None</option>{programmes.filter((p) => !merchantId || p.merchant_id === merchantId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Price (GBP)"><input name="price" type="number" step="0.01" min="0" className="input" /></Field>
          <Field label="Availability"><select name="availability" className="input">{["in_stock", "out_of_stock", "preorder", "unknown"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select></Field>
        </div>
        <Field label="Affiliate URL" hint="The tracking URL from your network (https only)."><input name="url" type="url" pattern="https://.*" className="input" required /></Field>
        <button className="btn-primary">Save offer</button>
      </form>
    </Card>
  );
}
