// Built-in demo content, used only when Supabase is not configured (for
// example the first Cloudflare Pages preview). Brands and products are
// fictional and every page shows a "demo content" banner.
import type { SiteContent } from "@aip/shared";

const DISCLOSURE = "> This page contains affiliate links; we may earn a commission if you buy through them.";

export function demoContent(): SiteContent {
  const now = new Date().toISOString();
  return {
    demo: true,
    builtAt: now,
    site: { brandName: "Affiliate Intelligence", tagline: "Evidence-backed product research" },
    categories: [
      { id: "c-office", name: "Home office", slug: "home-office", description: "Chairs, desks and accessories for working from home.", riskClass: "standard", sortOrder: 1 },
      { id: "c-audio", name: "Audio", slug: "audio", description: "Headphones and speakers.", riskClass: "standard", sortOrder: 2 },
    ],
    products: [
      {
        id: "p-chair", categoryId: "c-office", brand: "Acme", name: "ErgoChair Pro", slug: "acme-ergochair-pro",
        summary: "Adjustable office chair with lumbar support.", description: null, imageUrl: null,
        lastVerifiedAt: now, publishedAt: now,
        offers: [{ id: "o-1", merchantName: "Example Retailer", price: 249, currency: "GBP", availability: "in_stock", lastCheckedAt: now, linkSlug: null, url: "https://shop.example.com/acme-ergochair-pro" }],
      },
      {
        id: "p-desk", categoryId: "c-office", brand: "Acme", name: "StandDesk 2", slug: "acme-standdesk-2",
        summary: "Electric sit-stand desk with memory presets.", description: null, imageUrl: null,
        lastVerifiedAt: now, publishedAt: now,
        offers: [{ id: "o-2", merchantName: "Example Retailer", price: 399, currency: "GBP", availability: "in_stock", lastCheckedAt: now, linkSlug: null, url: "https://shop.example.com/acme-standdesk-2" }],
      },
      {
        id: "p-headphones", categoryId: "c-audio", brand: "Sonora", name: "Quiet 300", slug: "sonora-quiet-300",
        summary: "Over-ear headphones with active noise cancelling.", description: null, imageUrl: null,
        lastVerifiedAt: now, publishedAt: now, offers: [],
      },
    ],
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
