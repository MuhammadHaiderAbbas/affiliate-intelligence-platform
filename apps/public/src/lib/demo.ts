// Built-in demo content, used only when Supabase is not configured (for
// example the first Cloudflare Pages preview). Brands and products are
// fictional and every page shows a "demo content" banner.
import type { SiteContent } from "@aip/shared";

const DISCLOSURE = "> This page contains affiliate links; we may earn a commission if you buy through them.";

// Fictional retailers: every link points at a reserved example domain.
const RETAILERS = [
  { name: "Example Retailer", host: "shop.example.com" },
  { name: "Sample Store", host: "store.example.org" },
  { name: "Demo Direct", host: "direct.example.net" },
];

// [id, category, brand, name, summary, prices at each retailer]
const DEMO_PRODUCTS: Array<[string, string, string, string, string, number[]]> = [
  ["p-chair", "c-office", "Acme", "ErgoChair Pro", "Adjustable office chair with lumbar support.", [249, 279, 265]],
  ["p-desk", "c-office", "Acme", "StandDesk 2", "Electric sit-stand desk with memory presets.", [399, 429]],
  ["p-headphones", "c-audio", "Sonora", "Quiet 300", "Over-ear headphones with active noise cancelling.", [179, 199, 189]],
  ["p-monitor-arm", "c-office", "Northwind", "FlexArm Dual", "Gas-spring arm for two monitors up to 32 inches.", [89, 99]],
  ["p-lamp", "c-office", "Fabrikam", "TaskLight LED", "Dimmable desk lamp with adjustable colour temperature.", [45, 49, 52]],
  ["p-earbuds", "c-audio", "Contoso", "BudsAir 3", "Wireless earbuds with a charging case and USB-C.", [69, 79]],
  ["p-speaker", "c-audio", "Northwind", "BassBox Mini", "Portable Bluetooth speaker, splash resistant.", [39, 45, 42]],
  ["p-coffee", "c-kitchen", "Contoso", "BrewMaster 5", "Bean-to-cup coffee machine with a milk frother.", [329, 359, 349]],
  ["p-kettle", "c-kitchen", "Fabrikam", "QuickBoil 2", "1.7 litre kettle with temperature presets.", [35, 39]],
  ["p-blender", "c-kitchen", "Acme", "BlendPro 900", "900 W blender with a 1.5 litre jug.", [59, 65, 62]],
  ["p-purifier", "c-home", "Fabrikam", "PureAir 300", "Air purifier for rooms up to 40 square metres.", [149, 169]],
  ["p-bulbs", "c-home", "Contoso", "GlowSmart 4-pack", "Colour smart bulbs controlled from your phone.", [29, 34, 32]],
];

export function demoContent(): SiteContent {
  const now = new Date().toISOString();
  return {
    demo: true,
    builtAt: now,
    site: { brandName: "Affiliate Intelligence", tagline: "Compare prices on products we have checked" },
    categories: [
      { id: "c-office", name: "Home office", slug: "home-office", description: "Chairs, desks and accessories for working from home.", riskClass: "standard", sortOrder: 1 },
      { id: "c-audio", name: "Audio", slug: "audio", description: "Headphones, earbuds and speakers.", riskClass: "standard", sortOrder: 2 },
      { id: "c-kitchen", name: "Kitchen", slug: "kitchen", description: "Coffee machines, kettles and blenders.", riskClass: "standard", sortOrder: 3 },
      { id: "c-home", name: "Smart home", slug: "smart-home", description: "Air purifiers, lighting and home tech.", riskClass: "standard", sortOrder: 4 },
    ],
    products: DEMO_PRODUCTS.map(([id, categoryId, brand, name, summary, prices]) => {
      const slug = `${brand} ${name}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      return {
        id, categoryId, brand, name, slug, summary, description: null, imageUrl: null,
        images: [], videos: [], specs: {}, features: [], imageCredit: null,
        lastVerifiedAt: now, publishedAt: now,
        offers: prices.map((price, i) => ({
          id: `${id}-o${i}`,
          merchantName: RETAILERS[i]!.name,
          price,
          currency: "GBP",
          availability: i === 2 ? "unknown" : "in_stock",
          lastCheckedAt: now,
          linkSlug: null,
          url: `https://${RETAILERS[i]!.host}/${slug}`,
        })),
      };
    }),
    articles: [
      {
        id: "a-1", type: "review", title: "Acme ErgoChair Pro review", slug: "acme-ergochair-pro-review",
        excerpt: "What independent sources confirm about the Acme ErgoChair Pro, and what they do not.",
        bodyMd: `${DISCLOSURE}

This is demo content. Connect Supabase to replace it with reviews produced by the research pipeline.

The Acme ErgoChair Pro is an adjustable office chair. This review is limited to what independent sources confirm (source 1, source 2).

## What we verified

- Adjustable lumbar support (source 1).
- Seat height range suits most desks (source 2).

## Things to consider

Check the seat depth and the returns policy before you buy.

## Verdict

A reasonable option to shortlist.`,
        seoTitle: "Acme ErgoChair Pro review", seoDescription: "Evidence-backed review of the Acme ErgoChair Pro.",
        authorLabel: "Editorial team", publishedAt: now, updatedAt: now,
        products: [{ productId: "p-chair", position: 1, verdict: "Worth shortlisting" }],
        sources: [
          { position: 1, url: "https://docs.example.com/ergochair-pro-spec", title: "Manufacturer specification (demo)" },
          { position: 2, url: "https://reviews.example.org/ergochair-pro", title: "Independent review (demo)" },
        ],
      },
      {
        id: "a-2", type: "guide", title: "How we choose home office gear", slug: "how-we-choose-home-office-gear",
        excerpt: "The criteria we use when we research chairs and desks.",
        bodyMd: `${DISCLOSURE}

This is demo content.

## Fit comes first

Measure your desk height and your seat height before comparing models.

## Evidence over marketing

We only repeat claims that independent sources confirm.`,
        seoTitle: null, seoDescription: null, authorLabel: "Editorial team", publishedAt: now, updatedAt: now,
        products: [{ productId: "p-chair", position: 1, verdict: null }, { productId: "p-desk", position: 2, verdict: null }],
        sources: [],
      },
      {
        id: "a-3", type: "insight", title: "Five small changes for a more comfortable home office", slug: "five-small-changes-for-a-more-comfortable-home-office",
        excerpt: "Simple tweaks to your desk set-up that make long working days easier.",
        bodyMd: `This is demo content, shaped like the articles the AI writer publishes.

## Set your chair height first

Feet flat, knees level with your hips: everything else follows from the chair.

[[product:acme-ergochair-pro]]

## Bring the screen to eye level

See [how we choose home office gear](/guides/how-we-choose-home-office-gear/) for the measurements we use.

## The bottom line

Small adjustments add up over a working week.`,
        seoTitle: "Five changes for a comfortable home office",
        seoDescription: "Five simple changes to your chair, screen and desk that make a home office more comfortable for long working days.",
        authorLabel: "Editorial team", publishedAt: now, updatedAt: now,
        products: [{ productId: "p-chair", position: 1, verdict: null }],
        sources: [],
        origin: "ai",
        tags: ["home office", "comfort", "desk set-up"],
        faq: [
          { question: "How high should my desk be?", answer: "High enough that your elbows rest at about 90 degrees while typing." },
          { question: "Do I need a standing desk?", answer: "Not necessarily. Changing position regularly matters more than the desk type." },
          { question: "Where should my screen sit?", answer: "About an arm's length away, with the top of the screen near eye level." },
        ],
        readingMinutes: 2,
      },
    ],
    disclosures: [
      {
        key: "affiliate",
        title: "Affiliate disclosure",
        bodyMd: "Some links on this site are affiliate links. If you buy through them we may earn a commission, at no extra cost to you. Commissions never change our verdicts: products are scored on verified evidence, and we say clearly when something could not be verified.",
      },
    ],
  };
}
