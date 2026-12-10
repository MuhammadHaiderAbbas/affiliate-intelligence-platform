import { useState, type FormEvent } from "react";
import { formatDate, formatDateTime, formatGbp } from "@aip/shared";
import { ActionStatus, Card, Field, LoadState, Notice, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, rpc, supabase } from "../lib/supabase";
import { canonicalKey, SITE_REBUILD_URL, slugify } from "../lib/catalogue";

interface OfferSummary { id: string; price: number | null; status: string }
interface ProductRow {
  id: string; brand: string | null; name: string; slug: string; status: string; verification_status: string;
  status_reason: string | null; category_id: string | null; summary: string | null; description: string | null;
  image_url: string | null; features: string[] | null; source_network: string | null;
  discovered_at: string; updated_at: string; published_at: string | null;
  categories: { name: string } | null; product_offers: OfferSummary[] | null;
}
interface Category { id: string; name: string }
interface Merchant { id: string; name: string; slug: string; status: string }
interface Programme { id: string; name: string; merchant_id: string | null; status: string }
interface Offer {
  id: string; merchant_id: string; programme_id: string | null; url: string; price: number | null; currency: string;
  availability: string; status: string; last_checked_at: string | null;
  merchants: { name: string } | null; affiliate_links: Array<{ slug: string; status: string }> | null;
}
interface Media { id: string; url: string; position: number; provider: string }

// Product statuses, in the words the dashboard uses. Only "published"
// products appear on the site.
const STATUS_LABELS: Record<string, string> = {
  candidate: "Draft",
  researching: "Researching",
  verified: "Ready (not live)",
  published: "Published (live)",
  rejected: "Rejected",
  archived: "Archived",
};
const AVAILABILITY = ["in_stock", "out_of_stock", "preorder", "unknown"];

const PRODUCT_COLUMNS = "id, brand, name, slug, status, verification_status, status_reason, category_id, summary, description, image_url, features, source_network, discovered_at, updated_at, published_at, categories(name), product_offers(id, price, status)";

function bestPrice(offers: OfferSummary[] | null): number | null {
  const prices = (offers ?? []).filter((o) => o.status === "active" && o.price != null).map((o) => Number(o.price));
  return prices.length ? Math.min(...prices) : null;
}

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

export function Products() {
  const { isAdmin } = useAuth();
  const [status, setStatus] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null);
  const products = useLoad(`products:${status}:${categoryId}`, () => {
    let query = supabase.from("products").select(PRODUCT_COLUMNS).order("updated_at", { ascending: false }).limit(500);
    if (status) query = query.eq("status", status);
    if (categoryId) query = query.eq("category_id", categoryId);
    return q<ProductRow[]>(query);
  });
  const categories = useLoad("categories", () => q<Category[]>(supabase.from("categories").select("id, name").order("name")));
  const action = useAction();

  const needle = search.trim().toLowerCase();
  const rows = products.data?.filter((p) => !needle || `${p.brand ?? ""} ${p.name} ${p.slug}`.toLowerCase().includes(needle));
  const selected = selectedId && selectedId !== "new" ? products.data?.find((p) => p.id === selectedId) ?? null : null;

  return (
    <Page
      title="Products"
      description="Your affiliate catalogue: add products, set their category and photos, and list the retailers that sell them with your affiliate links and prices. Only published products appear on the site."
      actions={isAdmin && <button className="btn-primary" onClick={() => setSelectedId("new")}>New product</button>}
    >
      <Notice tone="slate">
        The site is rebuilt from these records every 6 hours. To show changes straight away, run{" "}
        <a className="font-medium text-brand-700 underline" href={SITE_REBUILD_URL} target="_blank" rel="noopener noreferrer">Deploy public site</a>{" "}
        on GitHub.
      </Notice>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-64" type="search" placeholder="Search name, brand or slug" aria-label="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input w-48" value={status} aria-label="Status" onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select className="input w-48" value={categoryId} aria-label="Category" onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">All categories</option>
          {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className="btn-secondary" onClick={products.reload}>Refresh</button>
      </div>
      <ActionStatus action={action} />
      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <Card>
          <LoadState loading={products.loading} error={products.error}>
            <Table
              rows={rows}
              rowKey={(r) => r.id}
              selectedKey={selectedId}
              onRowClick={(r) => setSelectedId(r.id)}
              empty="No products yet. Use New product to add your first one."
              columns={[
                { header: "", render: (r) => r.image_url ? <img src={r.image_url} alt="" className="h-10 w-10 rounded object-cover" loading="lazy" /> : <span className="block h-10 w-10 rounded bg-slate-100" /> },
                { header: "Product", render: (r) => (
                  <div>
                    <span className="font-medium">{[r.brand, r.name].filter(Boolean).join(" ")}</span>
                    {r.source_network && <span className="ml-2 text-xs text-slate-500">imported ({r.source_network})</span>}
                  </div>
                ) },
                { header: "Category", render: (r) => r.categories?.name ?? "–" },
                { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                { header: "Retailers", render: (r) => (r.product_offers ?? []).filter((o) => o.status === "active").length, className: "text-right" },
                { header: "From", render: (r) => { const p = bestPrice(r.product_offers); return p == null ? "–" : formatGbp(p); }, className: "text-right" },
                { header: "Updated", render: (r) => <span className="text-xs">{formatDate(r.updated_at)}</span> },
              ]}
            />
          </LoadState>
        </Card>
        {selectedId === "new" && isAdmin && (
          <ProductEditor
            key="new"
            product={null}
            categories={categories.data ?? []}
            onSaved={(id) => { products.reload(); setSelectedId(id); }}
            onCancel={() => setSelectedId(null)}
          />
        )}
        {selected && (
          <div className="space-y-6">
            {isAdmin ? (
              <ProductEditor
                key={selected.id}
                product={selected}
                categories={categories.data ?? []}
                onSaved={() => products.reload()}
                onDeleted={() => { setSelectedId(null); products.reload(); }}
              />
            ) : (
              <Card title={[selected.brand, selected.name].filter(Boolean).join(" ")}>
                <p className="text-sm text-slate-600">{selected.summary ?? "No summary."}</p>
              </Card>
            )}
            <OffersEditor key={`offers:${selected.id}`} product={selected} canEdit={isAdmin} onChanged={products.reload} />
            <ResearchPanel key={`research:${selected.id}`} product={selected} canEdit={isAdmin} />
          </div>
        )}
      </div>
    </Page>
  );
}

// -----------------------------------------------------------------------------
// Product details
// -----------------------------------------------------------------------------
function ProductEditor({ product, categories, onSaved, onDeleted, onCancel }: {
  product: ProductRow | null;
  categories: Category[];
  onSaved: (id: string) => void;
  onDeleted?: () => void;
  onCancel?: () => void;
}) {
  const action = useAction();
  const [name, setName] = useState(product?.name ?? "");
  const [slug, setSlug] = useState(product?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(Boolean(product));
  const media = useLoad(`media:${product?.id ?? "new"}`, () =>
    product ? q<Media[]>(supabase.from("product_media").select("id, url, position, provider").eq("product_id", product.id).eq("kind", "image").order("position")) : Promise.resolve([]));
  const imported = Boolean(product?.source_network);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const v = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const images = lines(v.images ?? "").filter((u) => /^https:\/\//.test(u));
    const brand = v.brand?.trim() || null;
    const row: Record<string, unknown> = {
      name: name.trim(),
      brand,
      slug: slugify(slug || name),
      canonical_key: canonicalKey(brand, name),
      category_id: v.category_id || null,
      status: v.status,
      summary: v.summary?.trim() || null,
      description: v.description?.trim() || null,
      features: lines(v.features ?? ""),
      image_url: images[0] ?? null,
      status_reason: null,
    };
    if (v.status === "published" && !product?.published_at) row.published_at = new Date().toISOString();
    if (v.status === "published" || v.status === "verified") {
      row.verification_status = "verified";
      row.last_verified_at = new Date().toISOString();
    }
    void action.run(async () => {
      let id = product?.id;
      if (id) {
        await q(supabase.from("products").update(row).eq("id", id));
      } else {
        const created = await q<Array<{ id: string }>>(supabase.from("products").insert(row).select("id"));
        id = created[0]!.id;
      }
      if (!imported) {
        // Photos added here are stored as product media (first one is the main image).
        await q(supabase.from("product_media").delete().eq("product_id", id).eq("kind", "image").eq("provider", "manual"));
        if (images.length) {
          await q(supabase.from("product_media").insert(images.map((url, position) => ({
            product_id: id, kind: "image", url, position, provider: "manual", alt: name.trim(),
          }))));
        }
      }
      onSaved(id);
    }, product ? "Product saved." : "Product created. Now add the retailers that sell it.");
  };

  const remove = () => {
    if (!product || !window.confirm(`Delete "${product.name}" with its offers and links? This cannot be undone. Archive it instead to just hide it.`)) return;
    void action.run(() => q(supabase.from("products").delete().eq("id", product.id)), "Product deleted.", onDeleted);
  };

  return (
    <Card title={product ? "Edit product" : "New product"} actions={onCancel && <button className="btn-secondary" onClick={onCancel}>Cancel</button>}>
      <form className="space-y-3" onSubmit={submit}>
        <ActionStatus action={action} />
        {product?.status_reason && <p className="text-sm text-amber-800">{product.status_reason}</p>}
        {imported && <p className="text-xs text-slate-500">Imported from {product?.source_network}: price, stock and photos are refreshed by the importer.</p>}
        <div className="grid grid-cols-2 gap-2">
          <Field label="Brand"><input name="brand" className="input" defaultValue={product?.brand ?? ""} /></Field>
          <Field label="Product name">
            <input className="input" required value={name} onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(slugify(e.target.value)); }} />
          </Field>
          <Field label="Web address" hint={`/products/${slugify(slug || name || "item")}/`}>
            <input className="input" value={slug} pattern="[a-z0-9]+(-[a-z0-9]+)*" onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); }} />
          </Field>
          <Field label="Category">
            <select name="category_id" className="input" defaultValue={product?.category_id ?? ""}>
              <option value="">No category</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select name="status" className="input" defaultValue={product?.status ?? "candidate"}>
              {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Summary" hint="One or two sentences shown on product cards.">
          <textarea name="summary" className="input" rows={2} defaultValue={product?.summary ?? ""} />
        </Field>
        <Field label="Description" hint="Markdown is supported.">
          <textarea name="description" className="input" rows={6} defaultValue={product?.description ?? ""} />
        </Field>
        <Field label="Key features" hint="One per line.">
          <textarea name="features" className="input" rows={4} defaultValue={(product?.features ?? []).join("\n")} />
        </Field>
        {!imported && (
          <LoadState loading={media.loading} error={media.error}>
            <Field label="Photo links" hint="One https image address per line. The first is the main photo.">
              <textarea
                key={media.data ? "loaded" : "loading"}
                name="images"
                className="input font-mono text-xs"
                rows={3}
                defaultValue={(media.data?.length ? media.data.map((m) => m.url) : product?.image_url ? [product.image_url] : []).join("\n")}
              />
            </Field>
          </LoadState>
        )}
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" disabled={action.busy}>{product ? "Save product" : "Create product"}</button>
          {product && <button type="button" className="btn-secondary" onClick={remove} disabled={action.busy}>Delete</button>}
        </div>
      </form>
    </Card>
  );
}

// -----------------------------------------------------------------------------
// Retailers selling the product: affiliate link, price, stock
// -----------------------------------------------------------------------------
function OffersEditor({ product, canEdit, onChanged }: { product: ProductRow; canEdit: boolean; onChanged: () => void }) {
  const action = useAction();
  const [editing, setEditing] = useState<Offer | "new" | null>(null);
  const offers = useLoad(`offers:${product.id}`, () =>
    q<Offer[]>(supabase.from("product_offers")
      .select("id, merchant_id, programme_id, url, price, currency, availability, status, last_checked_at, merchants(name), affiliate_links(slug, status)")
      .eq("product_id", product.id).order("price", { ascending: true, nullsFirst: false })));
  const merchants = useLoad("merchants", () => q<Merchant[]>(supabase.from("merchants").select("id, name, slug, status").order("name")));
  const programmes = useLoad("programmes", () => q<Programme[]>(supabase.from("affiliate_programmes").select("id, name, merchant_id, status").order("name")));
  const done = () => { setEditing(null); offers.reload(); merchants.reload(); onChanged(); };

  const toggle = (o: Offer) => action.run(
    () => q(supabase.from("product_offers").update({ status: o.status === "active" ? "inactive" : "active" }).eq("id", o.id)),
    o.status === "active" ? "Retailer hidden." : "Retailer shown.", done);
  const remove = (o: Offer) => {
    if (!window.confirm(`Remove ${o.merchants?.name ?? "this retailer"} from this product? Its tracked link and click history go too.`)) return;
    void action.run(() => q(supabase.from("product_offers").delete().eq("id", o.id)), "Retailer removed.", done);
  };

  return (
    <Card title="Where to buy" actions={canEdit && <button className="btn-secondary" onClick={() => setEditing("new")}>Add retailer</button>}>
      <div className="space-y-3">
        <ActionStatus action={action} />
        <LoadState loading={offers.loading} error={offers.error}>
          <Table
            rows={offers.data}
            rowKey={(r) => r.id}
            empty="No retailers yet. Add one with your affiliate link and its price."
            columns={[
              { header: "Retailer", render: (r) => (
                <div>
                  <span className="font-medium">{r.merchants?.name ?? "–"}</span>
                  <a className="block max-w-[16rem] truncate text-xs text-brand-700 hover:underline" href={r.url} target="_blank" rel="noopener noreferrer">{r.url}</a>
                </div>
              ) },
              { header: "Price", render: (r) => r.price == null ? "–" : formatGbp(r.price) },
              { header: "Stock", render: (r) => <StatusBadge status={r.availability} /> },
              { header: "Link", render: (r) => {
                const link = r.affiliate_links?.find((l) => l.status === "active") ?? r.affiliate_links?.[0];
                return link ? <span className="text-xs"><code>/go/{link.slug}/</code> <StatusBadge status={link.status} /></span> : <span className="text-xs text-slate-500">direct</span>;
              } },
              { header: "Shown", render: (r) => <StatusBadge status={r.status} /> },
              { header: "", render: (r) => canEdit && (
                <div className="flex gap-1">
                  <button className="btn-secondary px-2 py-1 text-xs" onClick={() => setEditing(r)}>Edit</button>
                  <button className="btn-secondary px-2 py-1 text-xs" onClick={() => void toggle(r)}>{r.status === "active" ? "Hide" : "Show"}</button>
                  <button className="btn-secondary px-2 py-1 text-xs" onClick={() => remove(r)}>Remove</button>
                </div>
              ) },
            ]}
          />
        </LoadState>
        <p className="text-xs text-slate-500">
          Saving an https affiliate link creates a tracked <code>/go/</code> link, so every click is counted before the visitor goes to the retailer.
          Prices are shown for 7 days after they were last checked.
        </p>
        {editing && (
          <OfferForm
            key={editing === "new" ? "new" : editing.id}
            productId={product.id}
            offer={editing === "new" ? null : editing}
            merchants={merchants.data ?? []}
            programmes={programmes.data ?? []}
            takenMerchantIds={(offers.data ?? []).filter((o) => editing === "new" || o.id !== editing.id).map((o) => o.merchant_id)}
            onDone={done}
            onCancel={() => setEditing(null)}
          />
        )}
      </div>
    </Card>
  );
}

function OfferForm({ productId, offer, merchants, programmes, takenMerchantIds, onDone, onCancel }: {
  productId: string; offer: Offer | null; merchants: Merchant[]; programmes: Programme[]; takenMerchantIds: string[];
  onDone: () => void; onCancel: () => void;
}) {
  const action = useAction();
  const [merchantId, setMerchantId] = useState(offer?.merchant_id ?? "");
  const choices = merchants.filter((m) => m.id === offer?.merchant_id || !takenMerchantIds.includes(m.id));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const v = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    void action.run(async () => {
      let mId = merchantId;
      if (mId === "__new") {
        const retailer = (v.new_merchant ?? "").trim();
        if (!retailer) throw new Error("Enter the new retailer's name.");
        const slug = slugify(retailer, 60);
        const existing = merchants.find((m) => m.slug === slug);
        if (existing) {
          mId = existing.id;
        } else {
          const created = await q<Array<{ id: string }>>(supabase.from("merchants")
            .insert({ name: retailer, slug, website_url: v.new_merchant_url || null, status: "active" }).select("id"));
          mId = created[0]!.id;
        }
      }
      if (!mId) throw new Error("Choose a retailer.");
      const row = {
        product_id: productId,
        merchant_id: mId,
        programme_id: v.programme_id || null,
        url: (v.url ?? "").trim(),
        price: v.price === "" ? null : Number(v.price),
        currency: v.currency || "GBP",
        availability: v.availability,
        status: v.shown === "on" ? "active" : "inactive",
        last_checked_at: new Date().toISOString(),
      };
      if (offer) await q(supabase.from("product_offers").update(row).eq("id", offer.id));
      else await q(supabase.from("product_offers").insert(row));
    }, offer ? "Retailer updated." : "Retailer added.", onDone);
  };

  return (
    <form className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3" onSubmit={submit}>
      <ActionStatus action={action} />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Retailer">
          <select className="input" required value={merchantId} onChange={(e) => setMerchantId(e.target.value)}>
            <option value="">Choose…</option>
            {choices.map((m) => <option key={m.id} value={m.id}>{m.name}{m.status !== "active" ? " (inactive)" : ""}</option>)}
            <option value="__new">+ New retailer…</option>
          </select>
        </Field>
        <Field label="Affiliate programme">
          <select name="programme_id" className="input" defaultValue={offer?.programme_id ?? ""}>
            <option value="">None</option>
            {programmes.filter((p) => !merchantId || merchantId === "__new" || !p.merchant_id || p.merchant_id === merchantId)
              .map((p) => <option key={p.id} value={p.id}>{p.name} ({p.status})</option>)}
          </select>
        </Field>
        {merchantId === "__new" && (
          <>
            <Field label="New retailer name"><input name="new_merchant" className="input" required /></Field>
            <Field label="Retailer website"><input name="new_merchant_url" type="url" className="input" placeholder="https://" /></Field>
          </>
        )}
        <Field label="Price">
          <input name="price" type="number" step="0.01" min="0" className="input" defaultValue={offer?.price ?? ""} />
        </Field>
        <Field label="Currency">
          <select name="currency" className="input" defaultValue={offer?.currency ?? "GBP"}>
            {["GBP", "USD", "EUR"].map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Stock">
          <select name="availability" className="input" defaultValue={offer?.availability ?? "in_stock"}>
            {AVAILABILITY.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
          </select>
        </Field>
        <label className="mt-6 flex items-center gap-2 text-sm">
          <input type="checkbox" name="shown" defaultChecked={offer ? offer.status === "active" : true} /> Show on the site
        </label>
      </div>
      <Field label="Affiliate link" hint="The tracking link from your affiliate network or the retailer (https).">
        <input name="url" type="url" className="input" required defaultValue={offer?.url ?? ""} placeholder="https://" />
      </Field>
      {offer?.last_checked_at && <p className="text-xs text-slate-500">Price last checked {formatDateTime(offer.last_checked_at)}. Saving marks it as checked now.</p>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={action.busy}>{offer ? "Save retailer" : "Add retailer"}</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// -----------------------------------------------------------------------------
// Research collected by the agents (read-only, with re-run buttons)
// -----------------------------------------------------------------------------
interface Evidence { id: string; claim: string; source_url: string; source_domain: string | null; source_provider: string; status: string }
interface Report { id: string; status: string; confidence: number | null; created_at: string; summary: string | null }

function ResearchPanel({ product, canEdit }: { product: ProductRow; canEdit: boolean }) {
  const action = useAction();
  const reports = useLoad(`reports:${product.id}`, () =>
    q<Report[]>(supabase.from("research_reports").select("id, status, confidence, created_at, summary").eq("product_id", product.id).order("created_at", { ascending: false }).limit(5)));
  const latest = reports.data?.[0];
  const evidence = useLoad(`evidence:${latest?.id ?? "none"}`, () =>
    latest ? q<Evidence[]>(supabase.from("evidence").select("id, claim, source_url, source_domain, source_provider, status").eq("research_report_id", latest.id)) : Promise.resolve([]));
  const enqueue = (jobType: string, message: string) =>
    action.run(() => rpc("admin_enqueue", { p_job_type: jobType, p_payload: { product_id: product.id } }), message, reports.reload);

  return (
    <Card title="Research">
      <details className="text-sm">
        <summary className="cursor-pointer text-slate-600">
          Evidence: <StatusBadge status={product.verification_status} /> · {latest ? `latest report ${formatDate(latest.created_at)}` : "no research yet"}
        </summary>
        <div className="mt-3 space-y-3">
          <ActionStatus action={action} />
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary" onClick={() => void enqueue("research.collect", "Research queued.")}>Research again</button>
              <button className="btn-secondary" onClick={() => void enqueue("scoring.score", "Scoring queued.")}>Score again</button>
            </div>
          )}
          <LoadState loading={reports.loading} error={reports.error}>
            {latest ? (
              <p><StatusBadge status={latest.status} /> confidence {latest.confidence == null ? "–" : `${Math.round(Number(latest.confidence) * 100)}%`} · {latest.summary ?? ""}</p>
            ) : <p className="text-slate-500">No research yet.</p>}
          </LoadState>
          {latest && (
            <LoadState loading={evidence.loading} error={evidence.error}>
              <ul className="space-y-2">
                {evidence.data?.map((e) => (
                  <li key={e.id} className="rounded-md border border-slate-200 p-2">
                    <div className="flex items-center gap-2"><StatusBadge status={e.status} />{e.source_provider === "mock" && <span className="text-xs text-amber-700">mock evidence</span>}</div>
                    <p className="mt-1">{e.claim}</p>
                    <a className="break-all text-xs text-brand-700 hover:underline" href={e.source_url} target="_blank" rel="noopener noreferrer">{e.source_domain ?? e.source_url}</a>
                  </li>
                ))}
              </ul>
            </LoadState>
          )}
        </div>
      </details>
    </Card>
  );
}
