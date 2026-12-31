import { describe, it, expect } from "vitest";
import { cleanText, clientIp, parseId, readJsonObject, MAX_DB_INT } from "../lib/http";

function jsonRequest(body: string, headers: Record<string, string> = { "content-type": "application/json" }) {
  return new Request("http://localhost/api/x", { method: "POST", body, headers });
}

describe("parseId", () => {
  it("只接受資料庫整數範圍內的正整數", () => {
    expect(parseId(5)).toBe(5);
    expect(parseId("42")).toBe(42);
    expect(parseId(MAX_DB_INT)).toBe(MAX_DB_INT);
    // 超過 PostgreSQL integer 上限的 id 會讓查詢報錯（變成 500）：一律當成無效
    expect(parseId(MAX_DB_INT + 1)).toBeNull();
    expect(parseId("99999999999")).toBeNull();
    for (const bad of [0, -1, 1.5, "1e3", "abc", "", null, undefined, {}, [], true, NaN, Infinity]) {
      expect(parseId(bad)).toBeNull();
    }
  });
});

describe("cleanText", () => {
  it("去掉 NUL 與其他控制字元，保留換行與一般文字", () => {
    expect(cleanText("五條\u0000悟")).toBe("五條悟");
    expect(cleanText("a\u0001b\u007fc")).toBe("abc");
    expect(cleanText("第一行\n第二行\t內容")).toBe("第一行\n第二行\t內容");
  });
});

describe("clientIp", () => {
  it("優先用平台設定的 x-real-ip，其次取 x-forwarded-for 的第一個", () => {
    expect(clientIp(new Headers({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }))).toBe("198.51.100.1");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("readJsonObject", () => {
  it("讀出 JSON 物件", async () => {
    const result = await readJsonObject(jsonRequest('{"id":5}'), 1024);
    expect(result).toEqual({ ok: true, body: { id: 5 } });
  });

  it("Content-Type 不是 application/json 就拒絕（擋掉別的網站用表單偷送的請求）", async () => {
    const result = await readJsonObject(jsonRequest('{"id":5}', { "content-type": "text/plain" }), 1024);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(415);
    const none = await readJsonObject(new Request("http://localhost/api/x", { method: "POST" }), 1024);
    expect(none.ok).toBe(false);
  });

  it("接受帶 charset 的 application/json", async () => {
    const result = await readJsonObject(jsonRequest("{}", { "content-type": "application/json; charset=utf-8" }), 1024);
    expect(result.ok).toBe(true);
  });

  it.each(["null", "[1,2]", '"text"', "12", "{bad"])("內容不是 JSON 物件（%s）回 400，不丟例外", async (body) => {
    const result = await readJsonObject(jsonRequest(body), 1024);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(400);
  });

  it("超過大小上限回 413：看標頭，也看實際讀到的長度", async () => {
    const big = JSON.stringify({ message: "x".repeat(5000) });
    const declared = await readJsonObject(jsonRequest(big, { "content-type": "application/json", "content-length": String(big.length) }), 1024);
    expect(declared.ok).toBe(false);
    if (!declared.ok) expect(declared.response.status).toBe(413);
    // 沒有（或謊報）Content-Length 也要擋得住
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const undeclared = await readJsonObject(
      new Request("http://localhost/api/x", {
        method: "POST",
        body: stream,
        headers: { "content-type": "application/json" },
        // @ts-expect-error Node 的 fetch 送串流內容時需要這個選項，型別定義還沒有
        duplex: "half",
      }),
      1024,
    );
    expect(undeclared.ok).toBe(false);
    if (!undeclared.ok) expect(undeclared.response.status).toBe(413);
  });
});
