import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv.ts";
import { mapAmazonItem } from "./networks/amazon.ts";
import { feedUrl, mapAwinRow, parseSpecString } from "./networks/awin.ts";
import { mapCjProduct } from "./networks/cj.ts";
import { ebayCredentials, mapEbayItem } from "./networks/ebay.ts";
import { blockedTerm, checkListing } from "./rules.ts";
import { nameWithoutBrand, productSlug, summarise } from "./store.ts";
import { htmlToText, toAvailability, uniqueImages } from "./text.ts";
import type { ImportedProduct } from "./types.ts";
import { channelMatchesBrand, modelTokens, videoMatchesProduct, videosFromValues } from "./video.ts";

const good = (): ImportedProduct => ({
  network: "ebay",
  sourceId: "v1|123|0",
  title: "Sony WH-1000XM5 Wireless Noise Cancelling Headphones",
  brand: "Sony",
  description: "Industry-leading noise cancellation with two processors and eight microphones. Up to 30 hours of battery life with quick charging.",
  features: [],
  specs: { Colour: "Black", Connectivity: "Bluetooth 5.2", "Battery life": "30 hours" },
  images: ["https://i.ebayimg.com/1.jpg", "https://i.ebayimg.com/2.jpg", "https://i.ebayimg.com/3.jpg"],
  videos: [],
  price: 279,
  currency: "GBP",
  availability: "in_stock",
  affiliateUrl: "https://www.ebay.co.uk/itm/123?campid=5338",
  sourceUrl: "https://www.ebay.co.uk/itm/123",
  merchantName: "eBay",
  merchantUrl: null,
  identifiers: {},
});

describe("listing rules", () => {
  it("accepts a complete product", () => {
    expect(checkListing(good())).toEqual({ ok: true, reasons: [] });
  });

  it("needs three photos, specs, a description and a price", () => {
    const p = { ...good(), images: ["https://a/1.jpg", "https://a/2.jpg"], specs: {}, description: "Short.", price: null };
    expect(checkListing(p).reasons).toEqual(["only 2 images", "description too short", "only 0 specs", "no price"]);
  });

  it("blocks political, religious and adult products", () => {
    expect(blockedTerm({ ...good(), title: "Election campaign flag" })).toBe("election");
    expect(blockedTerm({ ...good(), title: "Leather Bible cover" })).toBe("bible");
    expect(blockedTerm({ ...good(), title: "Rechargeable vape pen" })).toBe("vape");
    expect(blockedTerm(good())).toBeNull();
  });
});

describe("text helpers", () => {
  it("turns seller HTML into clean paragraphs", () => {
    const html = `<style>.x{}</style><div><h2>Features</h2><ul><li>Fast &amp; quiet</li><li>Long battery</li></ul></div><script>alert(1)</script><p>Made in&nbsp;Japan</p>`;
    expect(htmlToText(html)).toBe("Features\n\n• Fast & quiet\n• Long battery\n\nMade in Japan");
  });

  it("keeps distinct https images only", () => {
    expect(uniqueImages(["http://x.com/a.jpg", "https://x.com/a.jpg", "javascript:alert(1)", "https://x.com/spacer.gif", null, "https://x.com/b.jpg"]))
      .toEqual(["https://x.com/a.jpg", "https://x.com/b.jpg"]);
  });

  it("reads stock values", () => {
    expect(toAvailability("1")).toBe("in_stock");
    expect(toAvailability("Out of stock")).toBe("out_of_stock");
    expect(toAvailability("in stock")).toBe("in_stock");
    expect(toAvailability("")).toBe("unknown");
  });
});

describe("CSV", () => {
  it("handles quotes, escaped quotes and newlines", () => {
    const rows = [...parseCsv('a,b\n"1, one","say ""hi""\nthere"\r\n2,two\n')];
    expect(rows).toEqual([{ a: "1, one", b: 'say "hi"\nthere' }, { a: "2", b: "two" }]);
  });
});

describe("network mapping", () => {
  it("maps an eBay item", () => {
    const p = mapEbayItem({
      itemId: "v1|1|0", title: "Dyson V15 Detect", brand: "Dyson", description: "<p>Laser reveals dust.</p>",
      image: { imageUrl: "https://i.ebayimg.com/a/s-l1600.jpg" },
      additionalImages: [{ imageUrl: "https://i.ebayimg.com/b/s-l1600.jpg" }, { imageUrl: "https://i.ebayimg.com/c/s-l1600.jpg" }],
      price: { value: "549.99", currency: "GBP" },
      itemAffiliateWebUrl: "https://www.ebay.co.uk/itm/1?mkcid=1&campid=5",
      localizedAspects: [{ name: "Brand", value: "Dyson" }, { name: "Type", value: "Cordless" }],
      estimatedAvailabilities: [{ estimatedAvailabilityStatus: "IN_STOCK" }],
    });
    expect(p).toMatchObject({ brand: "Dyson", price: 549.99, availability: "in_stock", description: "Laser reveals dust.", specs: { Type: "Cordless" } });
    expect(p.images).toHaveLength(3);
  });

  it("maps an Amazon item", () => {
    const p = mapAmazonItem({
      asin: "B0ABCDEFGH",
      detailPageURL: "https://www.amazon.co.uk/dp/B0ABCDEFGH?tag=me-21",
      images: { primary: { large: { url: "https://m.media-amazon.com/images/I/1.jpg" } }, variants: [{ large: { url: "https://m.media-amazon.com/images/I/2.jpg" } }] },
      itemInfo: {
        title: { displayValue: "Kindle Paperwhite" },
        byLineInfo: { brand: { displayValue: "Amazon", label: "Brand" } },
        features: { displayValues: ["6.8 inch display", "Waterproof"] },
        productInfo: { color: { displayValue: "Black", label: "Color" }, itemDimensions: { weight: { displayValue: 205, unit: "grams", label: "Weight" } } },
      },
      offersV2: { listings: [{ price: { money: { amount: 149.99, currency: "GBP" } }, availability: { type: "IN_STOCK" } }] },
    }, "www.amazon.co.uk");
    expect(p).toMatchObject({ sourceId: "B0ABCDEFGH", brand: "Amazon", price: 149.99, availability: "in_stock", specs: { Color: "Black", Weight: "205 grams" } });
    expect(p.features).toEqual(["6.8 inch display", "Waterproof"]);
    expect(p.affiliateUrl).toContain("tag=me-21");
  });

  it("maps an Awin feed row and finds a feed video", () => {
    const p = mapAwinRow({
      aw_product_id: "42", product_name: "Ninja AF100 Air Fryer", brand_name: "Ninja", description: "Fry with little oil.",
      search_price: "99.00", currency: "gbp", aw_deep_link: "https://www.awin1.com/pclick.php?p=42", merchant_name: "Ninja Kitchen",
      large_image: "https://img/1.jpg", alternate_image: "https://img/2.jpg", alternate_image_two: "https://img/3.jpg",
      specifications: "Capacity: 3.8 L; Power: 1500 W", in_stock: "1", custom_1: "https://youtu.be/dQw4w9WgXcQ",
    });
    expect(p).toMatchObject({ currency: "GBP", availability: "in_stock", specs: { Capacity: "3.8 L", Power: "1500 W" } });
    expect(p.videos[0]?.embedUrl).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(parseSpecString("A=1|B=2")).toEqual([["A", "1"], ["B", "2"]]);
    expect(feedUrl("KEY", "1, 2")).toContain("/apikey/KEY/language/en/fid/1,2/");
  });

  it("maps a CJ product", () => {
    const p = mapCjProduct({
      id: "9", title: "Garmin Forerunner 265", brand: "Garmin", imageLink: "https://g/1.jpg", additionalImageLink: ["https://g/2.jpg", "https://g/3.jpg"],
      price: { amount: "349.99", currency: "usd" }, linkCode: { clickUrl: "https://www.anrdoezrs.net/click-1" }, availability: "in stock",
    });
    expect(p).toMatchObject({ brand: "Garmin", currency: "USD", price: 349.99, availability: "in_stock", affiliateUrl: "https://www.anrdoezrs.net/click-1" });
    expect(p.images).toHaveLength(3);
  });
});

describe("official video matching", () => {
  it("only accepts the brand's own channel", () => {
    expect(channelMatchesBrand("Sony", "Sony")).toBe(true);
    expect(channelMatchesBrand("Sony UK", "Sony")).toBe(true);
    expect(channelMatchesBrand("SonyElectronics", "Sony")).toBe(true);
    expect(channelMatchesBrand("Tech Reviews Daily", "Sony")).toBe(false);
  });

  it("needs the model in the video title", () => {
    expect(modelTokens("Sony WH-1000XM5 Wireless Headphones", "Sony")).toEqual(["1000xm5"]);
    expect(videoMatchesProduct("Introducing the WH-1000XM5 | Sony", good())).toBe(true);
    expect(videoMatchesProduct("WH-1000XM4 overview", good())).toBe(false);
  });

  it("reads YouTube, Vimeo and mp4 links from feed values", () => {
    const v = videosFromValues(["https://www.youtube.com/watch?v=abcdefghijk, https://vimeo.com/123456789", "https://cdn.x.com/v.mp4"], "T", "feed");
    expect(v.map((x) => x.embedUrl)).toEqual([
      "https://www.youtube-nocookie.com/embed/abcdefghijk",
      "https://player.vimeo.com/video/123456789",
      "https://cdn.x.com/v.mp4",
    ]);
  });
});

describe("storing", () => {
  it("makes stable unique slugs and short summaries", () => {
    expect(productSlug(good())).toMatch(/^sony-wh-1000xm5-wireless-noise-cancelling-headphones-[0-9a-f]{6}$/);
    expect(productSlug(good())).toBe(productSlug(good()));
    expect(nameWithoutBrand("Sony WH-1000XM5 Headphones", "Sony")).toBe("WH-1000XM5 Headphones");
    expect(nameWithoutBrand("Sonyx Pro", "Sony")).toBe("Sonyx Pro");
    expect(summarise(good())).toBe("Industry-leading noise cancellation with two processors and eight microphones. Up to 30 hours of battery life with quick charging.");
  });
});

describe("ebayCredentials", () => {
  it("cleans stray whitespace and quotes and un-swaps the keys", () => {
    const out = ebayCredentials({ EBAY_CLIENT_ID: " PRD-abc123-def\n", EBAY_CLIENT_SECRET: '"Shop-App-PRD-1a2b-3c4d"' } as never);
    expect(out.id).toBe("Shop-App-PRD-1a2b-3c4d");
    expect(out.secret).toBe("PRD-abc123-def");
    expect(out.notes).toHaveLength(2);
  });
});
