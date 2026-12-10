// Start a discovery run from the admin dashboard (admins and owners only).
import { requireRole } from "../_shared/auth.ts";
import { audit, db, rateLimit } from "../_shared/db.ts";
import { handler, HttpError, json, readJson } from "../_shared/http.ts";
import { enqueue } from "../_shared/queue.ts";
import { emergencyStop, rememberWorkerUrl } from "../_shared/settings.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(handler(["POST"], async (req) => {
  const sql = db();
  const { user } = await requireRole(req, sql, ["owner", "admin"]);
  await rememberWorkerUrl(sql);
  const body = await readJson(req);

  const query = typeof body.query === "string" ? body.query.replace(/\s+/g, " ").trim() : "";
  if (query.length < 2 || query.length > 300) throw new HttpError(400, "query must be 2 to 300 characters.");
  const categoryId = typeof body.category_id === "string" && body.category_id ? body.category_id : null;
  if (categoryId && !UUID.test(categoryId)) throw new HttpError(400, "category_id must be a UUID.");
  if (categoryId) {
    const [category] = await sql`select 1 from public.categories where id = ${categoryId}`;
    if (!category) throw new HttpError(404, "Category not found.");
  }
  if (await emergencyStop(sql)) throw new HttpError(409, "Emergency stop is active.");

  if (!(await rateLimit(sql, `discovery-start:${user.id}`, 20, 3600))) throw new HttpError(429, "Too many discovery runs this hour.");

  const [dj] = await sql<{ id: string }[]>`
    insert into public.discovery_jobs (query, category_id, requested_by)
    values (${query}, ${categoryId}, ${`user:${user.id}`}) returning id`;
  const jobId = await enqueue(sql, "discovery", "discovery.run", { discovery_job_id: dj!.id }, `discovery:${dj!.id}`);
  await audit(sql, user.id, "discovery.start", "discovery_job", dj!.id, { query, category_id: categoryId });
  return json(req, { discovery_job_id: dj!.id, job_id: jobId }, 202);
}));
