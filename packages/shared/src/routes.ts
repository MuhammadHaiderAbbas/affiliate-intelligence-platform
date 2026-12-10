export type ArticleType = "review" | "comparison" | "guide" | "alternatives" | "deal" | "insight";

export interface Section {
  type: ArticleType;
  path: string;
  label: string;
  description: string;
}

export const SECTIONS: Section[] = [
  { type: "review", path: "reviews", label: "Reviews", description: "Evidence-backed reviews of individual products." },
  { type: "comparison", path: "comparisons", label: "Comparisons", description: "Products compared side by side on verified features." },
  { type: "guide", path: "guides", label: "Guides", description: "How to choose, with the criteria we use ourselves." },
  { type: "alternatives", path: "alternatives", label: "Alternatives", description: "Verified alternatives to popular products." },
  { type: "deal", path: "deals", label: "Deals", description: "Current offers from retailers we work with." },
  { type: "insight", path: "articles", label: "Articles", description: "Practical ideas, explainers and tips to get more from what you buy." },
];

export const sectionForType = (type: string): Section => SECTIONS.find((s) => s.type === type) ?? SECTIONS[0]!;
export const sectionForPath = (path: string): Section | undefined => SECTIONS.find((s) => s.path === path);

export const articlePath = (type: string, slug: string) => `/${sectionForType(type).path}/${slug}/`;
export const productPath = (slug: string) => `/products/${slug}/`;
export const categoryPath = (slug: string) => `/categories/${slug}/`;
/** Tracked outbound link; Cloudflare Pages redirects /go/* to the track-click function. */
export const goPath = (linkSlug: string) => `/go/${linkSlug}/`;
