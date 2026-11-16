import { describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { ensureSchema, isWriteBlocked } from "../../lib/db/client";

function fakeClient(opts: { blocked: boolean; hasListings: boolean }): Client {
  return {
    executeMultiple: async () => {
      if (opts.blocked) throw Object.assign(new Error("writes are blocked"), { code: "BLOCKED" });
    },
    execute: async () => ({ rows: opts.hasListings ? [{ name: "listings" }] : [] }),
  } as unknown as Client;
}

describe("isWriteBlocked", () => {
  it("建表被擋但資料表已存在：唯讀繼續並標記為寫入被擋", async () => {
    const client = fakeClient({ blocked: true, hasListings: true });
    await ensureSchema(client);
    expect(isWriteBlocked(client)).toBe(true);
  });

  it("建表被擋且資料表不存在：直接拋錯", async () => {
    const client = fakeClient({ blocked: true, hasListings: false });
    await expect(ensureSchema(client)).rejects.toThrow("writes are blocked");
  });
});
