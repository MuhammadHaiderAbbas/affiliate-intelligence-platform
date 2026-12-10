# AI articles

Two articles a day are written, reviewed and published by AI using the
Claude API: one in the **morning** (from 08:00 UK time) and one at **noon**
(from 12:00 UK time). Code in `packages/article-engine`, schedule in
`.github/workflows/publish-articles.yml`.

## How a run works

1. **Slot.** The workflow fires at several UTC times (GitHub cron is UTC and
   can be late). Each run maps itself to the UK morning (08:00-11:00) or noon
   (12:00-15:00) window, or does nothing. The database allows one article per
   slot per day, so repeat runs are no-ops; a failed slot is retried by the
   later runs in its window, up to 4 attempts.
2. **Topics.** Claude proposes six topics tied to published products. Code
   then drops any topic that touches a blocked subject, repeats an existing
   topic (normalised key, unique in the database) or is too similar to an
   earlier title, or has no matching product.
3. **Writing.** Claude writes a 1,200-2,000 word article in British English
   with an SEO title, meta description, FAQ, tags, 2-5 internal links and
   `[[product:slug]]` markers where product cards should go. Product facts
   may only come from the catalogue data it is given.
4. **Checks (code).** Length, structure, SEO lengths, FAQ, banned phrases,
   blocked topics, only known products, only internal links to pages that
   exist, no external links, no raw HTML.
5. **AI review.** A separate Claude call with a strict fact-checker prompt
   compares every claim with the product data and scores accuracy,
   helpfulness, originality, readability, SEO and monetisation. It publishes
   only with no factual or safety issues, accuracy at least 8 and every other
   score at least 7. Otherwise the writer revises (up to 2 rounds), and if it
   still fails the next topic is tried (up to 3).
6. **Publish.** The article, its checks and the review are saved, the page is
   recorded as live and the public site is rebuilt straight away.

## Content rules

Articles are informative and creative only. Politics, religion (including
religious festivals, so "holiday season" is used instead of their names) and
ethnicity are blocked, as are war and violence, divisive social issues,
drugs, gambling, adult content, conspiracy theories and investment advice.
The rules are enforced three times: in the prompts, by a word list in code
(`src/safety.ts`) on topics and finished articles, and by the AI reviewer.
No medical, legal or financial claims and no price claims in the text
(prices on product cards come live from retailers).

## SEO and monetisation

Each article page has its title tag and meta description, canonical URL,
Open Graph and Twitter tags with the cover photo, `BlogPosting`,
`BreadcrumbList` and `FAQPage` structured data, tags, related articles and
internal links. Articles are in `sitemap.xml` and the new `rss.xml` feed.
Product cards inside the article show the product photo and live retailer
prices with tracked affiliate links, and every article with products carries
an affiliate disclosure. A note says the article was written with AI and
reviewed before publication.

## Setup

GitHub: **Settings → Secrets and variables → Actions**.

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `ANTHROPIC_API_KEY` | A Claude API key from console.anthropic.com (API Keys) |
| Secret | `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → `service_role` key |
| Variable | `PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` (already set if the site uses live data) |
| Variable (optional) | `ANTHROPIC_MODEL` | Defaults to `claude-opus-5-5` |

The database migration `20261210001300_ai_articles.sql` is applied by the
*Deploy Supabase* workflow when this is merged (or `npx supabase db push`).

Try it once from **Actions → Publish AI articles → Run workflow** with slot
`manual` (an extra article now) or tick *dry run* to write and review without
saving.

## Controls

- **Dashboard → AI articles**: every article with its review and checks,
  every scheduled run with its result, skipped topics, token use and a link to
  the GitHub log. Publish waiting articles or take any AI article offline.
- **Dashboard → Settings**: `articles.enabled` (switch runs off) and
  `articles.autopublish` (set to false to approve each article yourself).
  `emergency.stop` also stops AI articles.

## Cost

Each article takes about 4-6 Claude calls (plan, write, review, sometimes a
revision). With Claude Opus 5.5 that is roughly $0.20-0.60 per article, so
about $15-35 a month for 60 articles. The dashboard shows the tokens used.
