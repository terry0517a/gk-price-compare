import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const invalidate = vi.fn();
vi.mock("@/lib/cached-listings", () => ({ invalidateListingsCache: () => invalidate() }));
vi.mock("@/lib/db/client", () => ({
  getDb: async () => ({}),
  getPendingForReview: vi.fn(async () => []),
  applyReviewBatch: vi.fn(async () => 1),
}));

import { POST } from "../app/api/admin/review/route";

describe("admin review route", () => {
  it("invalidates the listings cache after a review write", async () => {
    const request = new NextRequest("http://localhost/api/admin/review", {
      method: "POST",
      body: JSON.stringify({ id: 5, action: "approve" }),
    });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
