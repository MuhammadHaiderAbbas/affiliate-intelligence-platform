import { useState, type FormEvent } from "react";
import { ActionStatus, Card, Field, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, supabase } from "../lib/supabase";
import { slugify } from "../lib/catalogue";

interface Category {
  id: string; parent_id: string | null; name: string; slug: string; description: string | null;
  risk_class: string; status: string; sort_order: number; products: Array<{ count: number }> | null;
}

const RISK = [
  ["standard", "Standard"],
  ["sensitive", "Sensitive (extra care, e.g. baby products)"],
  ["regulated", "Regulated (health or finance claims)"],
  ["restricted", "Restricted (never published automatically)"],
] as const;

export function Categories() {
  const { isAdmin } = useAuth();
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const categories = useLoad("categories:all", () =>
    q<Category[]>(supabase.from("categories").select("id, parent_id, name, slug, description, risk_class, status, sort_order, products(count)").order("sort_order").order("name")));
  const action = useAction();
  const byId = new Map((categories.data ?? []).map((c) => [c.id, c]));
  const done = () => { setEditing(null); categories.reload(); };

  const remove = (c: Category) => {
    if (!window.confirm(`Delete the category "${c.name}"? Its products stay, without a category.`)) return;
    void action.run(() => q(supabase.from("categories").delete().eq("id", c.id)), "Category deleted.", done);
  };

  return (
    <Page
      title="Categories"
      description="The shop's departments. Published categories appear in the site's menu, in this order."
      actions={isAdmin && <button className="btn-primary" onClick={() => setEditing("new")}>New category</button>}
    >
      <ActionStatus action={action} />
      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <Card>
          <LoadState loading={categories.loading} error={categories.error}>
            <Table
              rows={categories.data}
              rowKey={(r) => r.id}
              selectedKey={editing && editing !== "new" ? editing.id : null}
              onRowClick={isAdmin ? setEditing : undefined}
              columns={[
                { header: "Order", render: (r) => r.sort_order, className: "text-right" },
                { header: "Category", render: (r) => <><span className="font-medium">{r.name}</span> <code className="text-xs text-slate-500">/categories/{r.slug}/</code></> },
                { header: "Parent", render: (r) => (r.parent_id && byId.get(r.parent_id)?.name) || "–" },
                { header: "Products", render: (r) => r.products?.[0]?.count ?? 0, className: "text-right" },
                { header: "Care", render: (r) => r.risk_class },
                { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                { header: "", render: (r) => isAdmin && (
                  <button className="btn-secondary px-2 py-1 text-xs" onClick={(e) => { e.stopPropagation(); remove(r); }}>Delete</button>
                ) },
              ]}
            />
          </LoadState>
        </Card>
        {editing && isAdmin && (
          <CategoryForm
            key={editing === "new" ? "new" : editing.id}
            category={editing === "new" ? null : editing}
            categories={categories.data ?? []}
            onSubmit={(row) => action.run(
              () => editing === "new" ? q(supabase.from("categories").insert(row)) : q(supabase.from("categories").update(row).eq("id", editing.id)),
              editing === "new" ? "Category added." : "Category saved.", done)}
            onCancel={() => setEditing(null)}
          />
        )}
      </div>
    </Page>
  );
}

function CategoryForm({ category, categories, onSubmit, onCancel }: {
  category: Category | null; categories: Category[];
  onSubmit: (row: Record<string, unknown>) => void; onCancel: () => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [slug, setSlug] = useState(category?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(Boolean(category));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const v = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    onSubmit({
      name: name.trim(),
      slug: slugify(slug || name),
      parent_id: v.parent_id || null,
      description: v.description?.trim() || null,
      risk_class: v.risk_class,
      status: v.status,
      sort_order: Number(v.sort_order || 0),
    });
  };
  return (
    <Card title={category ? "Edit category" : "New category"} actions={<button className="btn-secondary" onClick={onCancel}>Cancel</button>}>
      <form className="space-y-3" onSubmit={submit}>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Name">
            <input className="input" required value={name} onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(slugify(e.target.value)); }} />
          </Field>
          <Field label="Web address" hint={`/categories/${slugify(slug || name || "item")}/`}>
            <input className="input" value={slug} pattern="[a-z0-9]+(-[a-z0-9]+)*" onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); }} />
          </Field>
          <Field label="Parent">
            <select name="parent_id" className="input" defaultValue={category?.parent_id ?? ""}>
              <option value="">None (top level)</option>
              {categories.filter((c) => c.id !== category?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Menu order"><input name="sort_order" type="number" className="input" defaultValue={category?.sort_order ?? 0} /></Field>
          <Field label="Status">
            <select name="status" className="input" defaultValue={category?.status ?? "published"}>
              <option value="published">Published</option>
              <option value="draft">Draft (hidden)</option>
            </select>
          </Field>
          <Field label="Care level">
            <select name="risk_class" className="input" defaultValue={category?.risk_class ?? "standard"}>
              {RISK.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Description" hint="Shown at the top of the category page.">
          <textarea name="description" className="input" rows={3} defaultValue={category?.description ?? ""} />
        </Field>
        <button className="btn-primary">{category ? "Save category" : "Add category"}</button>
      </form>
    </Card>
  );
}
