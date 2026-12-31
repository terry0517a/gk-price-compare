import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const invalidate = vi.fn();
const apply = vi.fn(async (...[, ids]: [db: unknown, ids: number[], action: string]) => ids.length);
vi.mock("@/lib/cached-listings", () => ({ invalidateListingsCache: () => invalidate() }));
vi.mock("@/lib/db/client", () => ({
  getDb: async () => ({}),
  getPendingForReview: vi.fn(async () => [
    { id: 11, name: "【GK】海賊王 魯夫 - 某某工作室" },
    { id: 12, name: "【GK】七龍珠 悟空 - 別的工作室" },
  ]),
  applyReviewBatch: (db: unknown, ids: number[], action: string) => apply(db, ids, action),
}));

import { POST } from "../app/api/admin/review/route";

const ADMIN = `Basic ${Buffer.from("boss:correct-horse").toString("base64")}`;

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new NextRequest("http://localhost/api/admin/review", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: ADMIN, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

describe("後台審核 API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ADMIN_USER = "boss";
    process.env.ADMIN_PASSWORD = "correct-horse";
  });

  it("寫入後讓列表快取失效", async () => {
    const response = await post({ id: 5, action: "approve" });
    expect(response.status).toBe(200);
    expect(apply).toHaveBeenCalledWith({}, [5], "approve");
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("自己再驗一次後台帳密：沒帶、帶錯、或根本沒設定後台帳密，一律當作不存在", async () => {
    expect((await post({ id: 5, action: "approve" }, { authorization: "" })).status).toBe(404);
    const wrong = `Basic ${Buffer.from("boss:guess").toString("base64")}`;
    expect((await post({ id: 5, action: "approve" }, { authorization: wrong })).status).toBe(404);
    delete process.env.ADMIN_PASSWORD;
    expect((await post({ id: 5, action: "approve" })).status).toBe(404);
    expect(apply).not.toHaveBeenCalled();
  });

  it("只收 JSON：別的網站能偷偷送出的表單格式一律拒絕", async () => {
    const response = await post("id=5&action=hide", { "content-type": "application/x-www-form-urlencoded" });
    expect(response.status).toBe(415);
    expect(apply).not.toHaveBeenCalled();
  });

  it("不合理的 id 與動作回 400，不會送進資料庫", async () => {
    for (const body of [
      { id: "5; DROP TABLE listings", action: "approve" },
      { id: 99999999999, action: "approve" },
      { id: -1, action: "approve" },
      { id: 1.5, action: "approve" },
      { id: 5, action: "delete-everything" },
      { action: "approve" },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect((await post("[1,2,3]")).status).toBe(400);
    expect((await post("{not json")).status).toBe(400);
    expect(apply).not.toHaveBeenCalled();
  });
});
