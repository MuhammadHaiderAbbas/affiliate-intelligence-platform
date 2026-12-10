# Automatic product import and admin login

The storefront lists real products from the affiliate networks you join.
A GitHub Action (`Import affiliate products`) runs four times a day
(00:17, 06:17, 12:17 and 18:17 UTC). For each search you set up on the
dashboard it:

1. reads products from the network's **official API or product feed**:
   eBay Browse API, Amazon Creators API, Awin product feeds, CJ product
   search. Nothing is scraped from brand websites.
2. keeps a product only if it has **at least 3 photos**, a full description
   (or at least 3 feature bullets), at least 3 specifications, a brand, a live
   price, a commission-tracked link, and is in stock.
3. finds **one official video**. It uses the video in the merchant's feed if
   there is one. Otherwise it searches YouTube for a video from the
   **brand's own channel** whose title names the product's model. Products
   without a video are not listed. Videos are shown with YouTube's embedded
   player (privacy-enhanced mode), which YouTube's terms allow.
4. skips adult, weapons, tobacco and vaping, drugs, gambling, political,
   religious and ethnic products, and anything in a category marked
   *restricted*.
5. lists new products, and refreshes the price, stock, photos, description
   and specs of products already listed. Each price change is kept in the
   price history. When the same product comes from two retailers, both prices
   appear on its page.
6. takes products down when they stop qualifying, or when they have not been
   refreshed for 24 hours (Amazon, as its licence requires) or 3 days (other
   networks).
7. rebuilds the website if anything changed.

The database enforces the media rule too: an imported product cannot be set
to *published* without 3 photos and a video.

## Step 1: Supabase (once)

If you have not done it yet, follow steps 1 and 5 of
[FREE_SETUP.md](FREE_SETUP.md): create the free Supabase project, then add the
repository settings `SUPABASE_PROJECT_ID`, `PUBLIC_SUPABASE_URL` and
`PUBLIC_SUPABASE_ANON_KEY` (variables) and `SUPABASE_ACCESS_TOKEN` and
`SUPABASE_DB_PASSWORD` (secrets). The *Deploy Supabase* action then creates
the tables.

Then add one more **secret**:

| Secret | Where to find it |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API keys → `service_role` (secret). Never put it in code. |

All settings go in GitHub: **Settings → Secrets and variables → Actions**.
Secrets are on the *Secrets* tab, variables on the *Variables* tab.

## Step 2: your admin login

You choose the email and password; they are never written to the
repository or printed in logs.

1. In Supabase → **Authentication → Sign In / Providers**, turn off
   *Allow new users to sign up*.
2. Add two repository **secrets**:
   - `ADMIN_EMAIL`: the email you will sign in with.
   - `ADMIN_PASSWORD`: at least 12 characters, with upper case, lower case
     and a number. Keep it in a password manager.
3. Open **Actions → Create admin account → Run workflow**.
4. Sign in at **https://muhammadhaiderabbas.github.io/affiliate-intelligence-platform/admin/**
   with that email and password.

Forgot the password? Change the `ADMIN_PASSWORD` secret and run the workflow
again. To add staff later, invite them in Supabase (Authentication → Users →
Invite) and give them a role on the dashboard's **Users** page.

## Step 3: affiliate accounts and keys

You only need one network to start. **eBay plus YouTube** is the quickest:
both are free and approve you straight away.

### YouTube Data API (needed for videos)

1. Go to <https://console.cloud.google.com>, create a project.
2. **APIs & Services → Library → YouTube Data API v3 → Enable**.
3. **APIs & Services → Credentials → Create credentials → API key**. Restrict
   the key to *YouTube Data API v3*.
4. Secret: `YOUTUBE_API_KEY`.

The free quota is 10,000 units a day, and one search costs 100. The importer
uses at most 20 searches per run (80 a day). Set the variable
`YOUTUBE_MAX_SEARCHES_PER_RUN` to change that. A product without a video is
not searched again for a week.

### eBay Partner Network

1. Join at <https://partnernetwork.ebay.com> (free). Create a **campaign**
   and copy its **Campaign ID** (10 digits).
2. Join the eBay Developers Program at <https://developer.ebay.com> (free).
   Under **Application Keys**, create a **Production** keyset.
3. Secrets: `EBAY_CLIENT_ID` (App ID), `EBAY_CLIENT_SECRET` (Cert ID),
   `EBAY_CAMPAIGN_ID`.
4. Optional variable `EBAY_MARKETPLACE`: `EBAY_GB` (default), `EBAY_US`,
   `EBAY_DE`, and so on.

Only new, fixed-price items from sellers with at least 98% positive
feedback are imported.

### Amazon Associates (Creators API)

1. Join Associates for your country, for example
   <https://affiliate-program.amazon.co.uk>. Your **tracking ID**
   (for example `yourname-21`) is the partner tag.
2. Amazon only gives API access to accounts that have made qualifying sales
   recently. Check the current rule in Associates Central. Once eligible:
   **Tools → Creators API → Create application → Create credential**.
3. Secrets: `AMAZON_CREDENTIAL_ID`, `AMAZON_CREDENTIAL_SECRET`,
   `AMAZON_PARTNER_TAG`.
4. Variables: `AMAZON_CREDENTIAL_VERSION` (shown with the credential: `3.1`
   North America, `3.2` Europe (default), `3.3` Far East) and
   `AMAZON_MARKETPLACE` (default `www.amazon.co.uk`).

Amazon's API has no long description. The feature bullets are used instead,
and the brand's YouTube video is still required.

### Awin

1. Join as a publisher at <https://www.awin.com>. Some regions take a small
   deposit, which is refunded with your first payment. Apply to the
   advertisers you want, such as electronics or home retailers.
2. **Toolbox → Create-a-Feed**: once an advertiser approves you, its product
   feed is listed with a **feed ID**. The download link shown there contains
   your key after `/apikey/`.
3. Secret: `AWIN_API_KEY`.
4. On the dashboard, add a source with settings `{"feedIds": "12345,67890"}`.

### CJ Affiliate

1. Join as a publisher at <https://www.cj.com> and apply to advertisers.
2. At <https://developers.cj.com>, create a **personal access token**.
3. Secrets: `CJ_ACCESS_TOKEN`, `CJ_COMPANY_ID` (your publisher company ID,
   top right in the CJ account), `CJ_WEBSITE_ID` (the PID of your website
   under Account → Websites).

The CJ connector uses CJ's Product Feed GraphQL API. If CJ renames a field,
the run summary shows CJ's error message, and the other networks carry on.

## Step 4: choose what to import

On the dashboard, go to **Product import → Add source**:

| Network | Search words | Settings (JSON) |
| --- | --- | --- |
| eBay | `noise cancelling headphones` | `{"marketplace": "EBAY_GB"}` or `{}` |
| Amazon | `air fryer` (or empty) | `{"asins": "B0ABCDEFGH,B0IJKLMNOP"}` for exact products |
| Awin | optional words the product must contain | `{"feedIds": "12345"}` |
| CJ | `running watch` | `{"advertiserIds": "1234567"}` or `{}` |

Pick the category the products belong in, the maximum number to list, and
optionally a price range. Then run **Actions → Import affiliate products →
Run workflow** to import now, or wait for the next scheduled run. Each run's
results, and the reason each product was skipped, are on the same dashboard
page and in the action's summary.

## Running it yourself

```bash
SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
EBAY_CLIENT_ID=... EBAY_CLIENT_SECRET=... EBAY_CAMPAIGN_ID=... YOUTUBE_API_KEY=... \
  node packages/importer/src/cli.ts [--source <source id>]
```

The code is in `packages/importer`: one file per network in `src/networks`,
the listing rules in `src/rules.ts`, and video matching in `src/video.ts`.
