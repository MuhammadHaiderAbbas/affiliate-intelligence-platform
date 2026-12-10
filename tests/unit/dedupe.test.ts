import { describe, expect, it } from "vitest";
import { canonicalKey, dedupeBatch, findDuplicate, isDuplicate, similarity, slugify } from "../../supabase/functions/_shared/core/dedupe.ts";

describe("product identity", () => {
  it("normalises brand and name into a canonical key", () => {
    expect(canonicalKey("Acme", "Acme ErgoChair Pro (New Edition)")).toBe("acme ergochair pro");
    expect(canonicalKey("Café & Co", "Crème Kettle")).toBe("cafe co creme kettle");
  });

  it("makes URL-safe slugs", () => {
    expect(slugify("Northwind PostureSeat 2 — review!")).toBe("northwind-postureseat-2-review");
    expect(slugify("!!!")).toBe("item");
    expect(slugify("a".repeat(100), 10)).toHaveLength(10);
  });

  it("measures trigram similarity", () => {
    expect(similarity("acme ergochair pro", "acme ergochair pro")).toBe(1);
    expect(similarity("acme ergochair pro", "acme ergo chair pro")).toBeGreaterThan(0.6);
    expect(similarity("", "x")).toBe(0);
  });
});

describe("duplicate detection", () => {
  it("matches shared identifiers regardless of name", () => {
    expect(isDuplicate(
      { brand: "Acme", name: "Chair", identifiers: [{ kind: "ean", value: "5012345678900" }] },
      { brand: "Other", name: "Something", identifiers: [{ kind: "ean", value: " 5012345678900 " }] },
    )).toBe(true);
  });

  it("treats different model numbers as different products", () => {
    expect(isDuplicate({ brand: "Fabrikam", name: "PureAir 300" }, { brand: "Fabrikam", name: "PureAir 400" })).toBe(false);
  });

  it("treats different brands as different products", () => {
    expect(isDuplicate({ brand: "Acme", name: "BudsAir" }, { brand: "Contoso", name: "BudsAir" })).toBe(false);
  });

  it("matches the same product written differently", () => {
    expect(isDuplicate({ brand: "Acme", name: "ErgoChair Pro" }, { brand: "acme", name: "The Acme ErgoChair Pro" })).toBe(true);
  });

  it("finds and removes duplicates in a batch, keeping the first", () => {
    const items = [
      { id: "1", brand: "Acme", name: "ErgoChair Pro" },
      { id: "2", brand: "Acme", name: "ErgoChair Pro UK" },
      { id: "3", brand: "Northwind", name: "PostureSeat 2" },
    ];
    expect(dedupeBatch(items).map((i) => i.id)).toEqual(["1", "3"]);
    expect(findDuplicate({ brand: "Northwind", name: "PostureSeat 2" }, items)?.id).toBe("3");
  });
});
