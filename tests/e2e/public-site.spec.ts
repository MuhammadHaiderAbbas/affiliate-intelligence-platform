import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

// Routes the specification requires on the public site.
const ROUTES = [
  "/", "/categories/", "/products/", "/reviews/", "/comparisons/", "/guides/", "/articles/", "/alternatives/", "/deals/",
  "/search/", "/about/", "/methodology/", "/affiliate-disclosure/", "/pricing/", "/login/", "/register/",
  "/account/", "/billing/", "/privacy/", "/cookies/", "/terms/",
];

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  return errors;
}

test.describe("public routes", () => {
  for (const route of ROUTES) {
    test(`${route} renders without errors`, async ({ page }) => {
      const errors = trackErrors(page);
      const response = await page.goto(route);
      expect(response?.status()).toBe(200);
      await expect(page.locator("h1").first()).toBeVisible();
      await expect(page.getByRole("contentinfo")).toContainText(/affiliate/i);
      expect(errors).toEqual([]);
    });
  }
});

test("home page shows the brand and labels demo content", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Affiliate Intelligence/);
  await expect(page.getByText(/Demo content/)).toBeVisible();
});

test("a review discloses affiliate links, cites sources and marks offer links as sponsored", async ({ page }) => {
  await page.goto("/reviews/acme-ergochair-pro-review/");
  // The page's own article; related-reading cards below it are articles too.
  await expect(page.locator("main > article")).toContainText(/affiliate links/i);
  await expect(page.getByRole("heading", { name: /Sources/i })).toBeVisible();
  // Offer links go through /go/<slug>/ (click tracking) or, for demo offers, straight to the merchant.
  const offerLinks = page.locator('[aria-labelledby="where-to-buy"] a[target="_blank"]');
  expect(await offerLinks.count()).toBeGreaterThan(0);
  for (const rel of await offerLinks.evaluateAll((links) => links.map((a) => a.getAttribute("rel") ?? ""))) {
    expect(rel).toContain("sponsored");
  }
  const jsonLd = await page.locator('script[type="application/ld+json"]').allTextContents();
  expect(jsonLd.length).toBeGreaterThan(0);
  for (const block of jsonLd) expect(() => JSON.parse(block)).not.toThrow();
});

test("pricing lists the three plans and switches to yearly prices", async ({ page }) => {
  await page.goto("/pricing/");
  await expect(page.locator('[aria-labelledby="plan-free"]')).toContainText("£0");
  await expect(page.locator('[aria-labelledby="plan-pro"]')).toContainText("£19.99");
  await expect(page.locator('[aria-labelledby="plan-business"]')).toContainText("£49.99");
  await page.getByText(/Yearly/).click();
  await expect(page.locator('[aria-labelledby="plan-pro"]')).toContainText("£199.90");
  await expect(page.locator('[aria-labelledby="plan-business"]')).toContainText("£499.90");
});

test("search finds published content", async ({ page }) => {
  await page.goto("/search/");
  await page.locator("#q").fill("ergochair");
  await page.locator("#q").press("Enter");
  await expect(page.locator("#search-results li").first()).toContainText(/ErgoChair/i);
});

test("unknown pages return the 404 page", async ({ page }) => {
  const response = await page.goto("/no-such-page/");
  expect(response?.status()).toBe(404);
});

test("sitemap and robots are generated", async ({ request }) => {
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.ok()).toBe(true);
  expect(await sitemap.text()).toContain("/reviews/acme-ergochair-pro-review/");
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Sitemap:");
  expect(robots).toMatch(/Disallow: \/account\//);
});

test("Cloudflare Pages files set a strict CSP and route /go/ links", async () => {
  const headers = await readFile("apps/public/dist/_headers", "utf8");
  expect(headers).toMatch(/Content-Security-Policy: [^\n]*script-src 'self'/);
  expect(headers).not.toMatch(/unsafe-eval/);
  const redirects = await readFile("apps/public/dist/_redirects", "utf8");
  expect(redirects).toMatch(/^\/go\/:slug\/ \S+ 302$/m);
});

test("no secret keys are shipped to the browser", async () => {
  const { readdir } = await import("node:fs/promises");
  for (const dir of ["apps/public/dist", "apps/admin/dist"]) {
    const files = (await readdir(dir, { recursive: true })).filter((f) => /\.(js|html|json)$/.test(String(f)));
    for (const file of files) {
      const text = await readFile(`${dir}/${file}`, "utf8");
      expect(text, `${dir}/${file}`).not.toMatch(/sk_(test|live)_[A-Za-z0-9]{8,}|service_role|SUPABASE_SERVICE_ROLE_KEY|whsec_[A-Za-z0-9]{8,}/);
    }
  }
});

test("product page shows the best price with a sponsored buy button", async ({ page }) => {
  await page.goto("/products/acme-ergochair-pro/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("ErgoChair Pro");
  const buy = page.getByRole("link", { name: /^Buy at .+ for £/ });
  await expect(buy).toBeVisible();
  await expect(buy).toHaveAttribute("rel", /sponsored/);
  await expect(buy).toHaveAttribute("target", "_blank");
  for (const link of await page.locator('a[target="_blank"][href^="http"]').all()) {
    await expect(link).toHaveAttribute("rel", /sponsored/);
  }
});

test("shop page filters by category and sorts by price", async ({ page }) => {
  await page.goto("/products/");
  const cards = page.locator("[data-product]:visible");
  const total = await cards.count();
  expect(total).toBeGreaterThan(4);
  await page.getByRole("button", { name: "Audio" }).click();
  await expect(page.getByRole("button", { name: "Audio" })).toHaveAttribute("aria-pressed", "true");
  const audio = await cards.count();
  expect(audio).toBeGreaterThan(0);
  expect(audio).toBeLessThan(total);
  await page.getByRole("button", { name: "All" }).click();
  await page.getByLabel("Sort by").selectOption("price-asc");
  const prices = (await cards.evaluateAll((els) => els.map((e) => e.getAttribute("data-price")))).map(Number);
  expect(prices).toEqual([...prices].sort((a, b) => a - b));
});

test("an AI article shows inline product cards, an FAQ and structured data", async ({ page }) => {
  await page.goto("/articles/five-small-changes-for-a-more-comfortable-home-office/");
  await expect(page.locator("main > article")).toContainText(/affiliate links/i);
  await expect(page.getByText("Featured product")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Frequently asked questions/i })).toBeVisible();
  await expect(page.getByText(/written with AI/i)).toBeVisible();
  const types = (await page.locator('script[type="application/ld+json"]').allTextContents())
    .flatMap((block) => (JSON.parse(block)["@graph"] ?? []).map((node: { "@type": string }) => node["@type"]));
  expect(types).toEqual(expect.arrayContaining(["BlogPosting", "BreadcrumbList", "FAQPage"]));
});
