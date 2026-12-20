import { describe, it, expect } from "vitest";
import {
  PAGE_SIZE,
  parseListingsParams,
  listingsSearchString,
  parseContentRating,
} from "../lib/listings-query";

describe("parseListingsParams", () => {
  it("defaults when params missing", () => {
    expect(parseListingsParams({}, "general")).toEqual({
      contentRating: "general",
      q: "",
      distributor: "",
      stock: "",
      series: "",
      sort: "popular",
      includeUnavailable: false,
      offset: 0,
      limit: PAGE_SIZE,
    });
    expect(PAGE_SIZE).toBe(24);
    expect(parseListingsParams({ all: "1" }, "general").includeUnavailable).toBe(true);
  });

  it("ignores invalid stock and sort", () => {
    const query = parseListingsParams({ stock: "xxx", sort: "hack" }, "general");
    expect(query.stock).toBe("");
    expect(query.sort).toBe("popular");
    expect(parseListingsParams({ stock: "constructor" }, "general").stock).toBe("");
    expect(parseListingsParams({ stock: "preorder", sort: "newest" }, "general")).toMatchObject({
      stock: "preorder",
      sort: "newest",
    });
  });

  it("clamps offset", () => {
    expect(parseListingsParams({ offset: "-5" }, "general").offset).toBe(0);
    expect(parseListingsParams({ offset: "abc" }, "general").offset).toBe(0);
    expect(parseListingsParams({ offset: "999999" }, "general").offset).toBe(10000);
    expect(parseListingsParams({ offset: "48" }, "general").offset).toBe(48);
    expect(parseListingsParams({ offset: "2.5" }, "general").offset).toBe(2);
  });

  it("takes first value of array params", () => {
    expect(parseListingsParams({ q: ["悟空", "魯夫"] }, "general").q).toBe("悟空");
  });

  it("trims and caps q at 100 chars", () => {
    expect(parseListingsParams({ q: "  悟空  " }, "general").q).toBe("悟空");
    expect(parseListingsParams({ q: "字".repeat(150) }, "general").q).toHaveLength(100);
  });
});

describe("parseContentRating", () => {
  it("accepts the three public ratings", () => {
    expect(parseContentRating("general")).toBe("general");
    expect(parseContentRating("suggestive")).toBe("suggestive");
    expect(parseContentRating("adult")).toBe("adult");
  });

  it("rejects pending and unknown", () => {
    expect(parseContentRating("pending")).toBeNull();
    expect(parseContentRating("approved")).toBeNull();
    expect(parseContentRating(null)).toBeNull();
  });
});

describe("listingsSearchString", () => {
  it("omits defaults and offset", () => {
    expect(listingsSearchString(parseListingsParams({ offset: "48" }, "general"))).toBe("");
  });

  it("round-trips through parseListingsParams", () => {
    const query = parseListingsParams(
      { q: "1/4 100% 悟空", distributor: "toyer", stock: "in_stock", series: "七龍珠", sort: "newest" },
      "general",
    );
    const search = listingsSearchString(query);
    expect(search.startsWith("?")).toBe(true);
    const params = Object.fromEntries(new URLSearchParams(search.slice(1)));
    expect(parseListingsParams(params, "general")).toEqual(query);
  });
});
