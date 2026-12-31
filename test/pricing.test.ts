import { describe, it, expect } from "vitest";
import { classifyPayment, derivePrices, toListingPrices, priceComparison, priceDisplay } from "../lib/pricing";
import { normalizeVariants } from "../lib/scrapers/types";

const v = (label: string, price: number) => ({ label, price });

describe("classifyPayment", () => {
  it.each([
    ["訂金", "deposit"],
    ["定金", "deposit"],
    ["全款", "full"],
    ["標準版, 訂金", "deposit"],
    ["標準版, 全額", "full"],
    ["小比例訂金｜全款17744", "deposit"],
    ["小比例全款17744", "full"],
    ["訂金（到貨需補尾款及國際運費）", "deposit"],
    ["全款（到貨需補國際運費）", "full"],
    ["綾波零, 定金-須補尾款及國際運費", "deposit"],
    ["綾波零, 全款-須補國際運費", "full"],
    ["預購訂金(需補尾款+國際運費)1/6", "deposit"],
    ["預購總價(需補國際運費)1/6", "full"],
    ["全款(補運費)", "full"],
    ["訂金(補尾款+運費)", "deposit"],
    ["全款（未含國際運費）", "full"],
    ["訂金（未含國際運費）", "deposit"],
    ["雙頭款, 全款", "full"],
    ["邪笑頭款, 定金", "deposit"],
    ["A白鳳頭款", "unspecified"],
    ["全 款", "full"],
    ["全˙款", "full"],
    ["全塊", "full"],
    ["黛朵, 全砍", "full"],
    ["紅色, 全欵", "full"],
    ["全蒯", "full"],
    ["Saber 雕像本體 售價", "full"],
    ["優惠價", "full"],
    ["售價, 訂金", "deposit"],
    ["一次付清", "full"],
    ["EX版本 / 補尾款+國際運費", "balance"],
    ["全額(待補尾款+國際運費)", "full"],
    ["尾款+國際運費", "balance"],
    ["尾款", "balance"],
    ["補款", "balance"],
    ["1/6", "unspecified"],
  ])("%s → %s", (label, kind) => {
    expect(classifyPayment(label)).toBe(kind);
  });
});

describe("derivePrices", () => {
  it("夢迴：訂金與全款分開", () => {
    expect(derivePrices(4320, [v("訂金", 4320), v("全款", 9120)])).toEqual({ fullPrice: 9120, depositPrice: 4320 });
  });

  it("無人島：款式＋付款", () => {
    expect(derivePrices(3500, [v("標準版, 訂金", 3500), v("標準版, 全額", 9200)])).toEqual({
      fullPrice: 9200,
      depositPrice: 3500,
    });
  });

  it("玩驛：兩個比例各有訂金與總價，全款取全款版本中最低者", () => {
    expect(
      derivePrices(2830, [
        v("預購訂金(需補尾款+國際運費)1/6", 2830),
        v("預購總價(需補國際運費)1/6", 5660),
        v("預購訂金(需補尾款+國際運費)1/4", 4800),
        v("預購總價(需補國際運費)1/4", 9600),
      ]),
    ).toEqual({ fullPrice: 5660, depositPrice: 2830 });
  });

  it("玩購：三款", () => {
    expect(
      derivePrices(2590, [
        v("綾波零, 定金-須補尾款及國際運費", 2590),
        v("綾波零, 全款-須補國際運費", 5090),
        v("明日香, 定金-須補尾款及國際運費", 2590),
        v("明日香, 全款-須補國際運費", 5090),
        v("真希波, 定金-須補尾款及國際運費", 2590),
        v("真希波, 全款-須補國際運費", 5090),
      ]),
    ).toEqual({ fullPrice: 5090, depositPrice: 2590 });
  });

  it("不二：版本價 9999 佔位時以名稱內「全款N」為準，佔位訂金不採用", () => {
    expect(
      derivePrices(9999, [v("大比例訂金｜全款6490", 9999), v("大比例全款6490", 9999), v("小比例全款2580", 9999)]),
    ).toEqual({ fullPrice: 2580, depositPrice: null });
  });

  it("不二：訂金名稱內的全款N 也算全款候選", () => {
    expect(derivePrices(8000, [v("小比例訂金｜全款17744", 8000)])).toEqual({ fullPrice: 17744, depositPrice: 8000 });
  });

  it("訂金只跟同一款的全款配對，不拿 A 款訂金配 B 款全款", () => {
    expect(
      derivePrices(1000, [v("A款, 訂金", 1000), v("A款, 全款", 5000), v("B款, 訂金", 3000), v("B款, 全款", 4000)]),
    ).toEqual({ fullPrice: 4000, depositPrice: 3000 });
  });

  it("最便宜的全款版本沒有訂金時，訂金未知", () => {
    expect(
      derivePrices(510, [
        v("1/6比例版, 全款", 8610),
        v("1/6比例版, 訂金", 3610),
        v("1/4比例版, 全款", 11670),
        v("1/4比例版, 訂金", 4670),
        v("1/6簡配版, 全款", 510),
      ]),
    ).toEqual({ fullPrice: 510, depositPrice: null });
  });

  it("同一款的總價低於訂金＝店家標錯，全款不採用", () => {
    expect(
      derivePrices(760, [v("預購訂金(需補尾款+國際運費)", 1520), v("預購總價(需補國際運費)", 760)]),
    ).toEqual({ fullPrice: null, depositPrice: 1520 });
  });

  it("錯字「全砍」照樣與同款訂金配對", () => {
    expect(
      derivePrices(4000, [v("黛朵, 定金", 4000), v("黛朵, 全砍", 9260), v("雙入, 定金", 8000), v("雙入, 全砍", 17730)]),
    ).toEqual({ fullPrice: 9260, depositPrice: 4000 });
  });

  it("「售價」與同款訂金配對", () => {
    expect(
      derivePrices(530, [v("Saber 雕像本體 售價", 6530), v("Saber 雕像本體 訂金", 3030), v("替換上半身（成人向配件）", 530)]),
    ).toEqual({ fullPrice: 6530, depositPrice: 3030 });
  });

  it("「頭款」是頭部款式不是訂金：每個頭款各自配對", () => {
    expect(
      derivePrices(2700, [
        v("全款（到貨需補國際運費）, A閉嘴頭款", 7220),
        v("全款（到貨需補國際運費）, B張嘴頭款", 7220),
        v("訂金（到貨需補尾款及國際運費）, A閉嘴頭款", 2700),
        v("訂金（到貨需補尾款及國際運費）, B張嘴頭款", 2700),
      ]),
    ).toEqual({ fullPrice: 7220, depositPrice: 2700 });
  });

  it("只有訂金 → 全款未知，不可退回訂金", () => {
    expect(derivePrices(500, [v("訂金", 500), v("訂金(含運)", 600)])).toEqual({ fullPrice: null, depositPrice: 500 });
  });

  it("吉Toys：「補尾款」「補國際運費」都是後續款項，不是全款也不是訂金", () => {
    expect(derivePrices(360, [v("EX版本 / 補尾款+國際運費", 2060), v("EX版本 / 補國際運費", 360)])).toEqual({
      fullPrice: null,
      depositPrice: null,
    });
  });

  it("有尾款版本時，未標付款方式的版本不當全款", () => {
    expect(derivePrices(1350, [v("木葉君麻呂 / 補國際運費", 1350), v("木葉君麻呂 / 尾款+國際運費", 6150)])).toEqual({
      fullPrice: null,
      depositPrice: null,
    });
  });

  it("不二：「全新現貨」是一次買斷的全款，尾款版本忽略", () => {
    expect(derivePrices(1940, [v("尾款1720+國際運220", 1940), v("全新現貨", 2940)])).toEqual({
      fullPrice: 2940,
      depositPrice: null,
    });
    expect(
      derivePrices(7610, [v("1/6 熾天使｜尾款＋國際運費", 7610), v("1/6 傳統 ｜全新含運", 14080), v("1/4 傳統 ｜全新含運", 25000)]),
    ).toEqual({ fullPrice: 14080, depositPrice: null });
  });

  it("不二：「全款N（需補尾款）」仍讀得到名稱裡的全款價", () => {
    expect(derivePrices(3000, [v("訂金", 3000), v("全款7480（需補尾款＋國際運費）", 9999)])).toEqual({
      fullPrice: 7480,
      depositPrice: 3000,
    });
  });

  it("只有尾款 → 全款與訂金都未知", () => {
    expect(derivePrices(3000, [v("尾款", 3000), v("補款", 3200)])).toEqual({ fullPrice: null, depositPrice: null });
  });

  it("無版本 → 全款＝標價", () => {
    expect(derivePrices(4500, null)).toEqual({ fullPrice: 4500, depositPrice: null });
  });

  it("只有比例版本（無付款字樣）→ 全款取最低版本價", () => {
    expect(derivePrices(3000, [v("1/6", 3000), v("1/4", 5000)])).toEqual({ fullPrice: 3000, depositPrice: null });
  });
});

describe("toListingPrices", () => {
  const base = { name: "x", description: null };

  it("標價改存全款價", () => {
    expect(toListingPrices({ ...base, price: 4320, variants: [v("訂金", 4320), v("全款", 9120)] })).toEqual({
      price: 9120,
      fullPrice: 9120,
      depositPrice: 4320,
    });
  });

  it("全款未知時標價保留原值（訂金），但 fullPrice 為 null", () => {
    expect(toListingPrices({ ...base, price: 500, variants: [v("訂金", 500), v("訂金(含運)", 600)] })).toEqual({
      price: 500,
      fullPrice: null,
      depositPrice: 500,
    });
  });
});

describe("priceComparison", () => {
  const item = (id: number, fullPrice: number | null, available = true) => ({ id, fullPrice, available });

  it("買得到的排前面（全款低到高、沒標全款的殿後），已售完的排最後；最低價只標買得到的裡面最便宜的", () => {
    const r = priceComparison([item(1, 5000), item(2, 4800, false), item(3, null), item(4, 4900), item(5, 4000, false), item(6, null, false)]);
    // 已售完的 5（4000）、2（4800）雖然比較便宜，仍排在所有買得到的後面
    expect(r.rows.map((m) => m.id)).toEqual([4, 1, 3, 5, 2, 6]);
    expect(r.rows.filter((m) => m.isLowest).map((m) => m.id)).toEqual([4]);
    expect(r).toMatchObject({ sellers: 3, minPrice: 4900 });
    // 最低價那一家一定在第一列
    expect(r.rows[0].isLowest).toBe(true);
  });

  it("都買不到：不標最低價", () => {
    const r = priceComparison([item(1, 3510, false), item(2, 3440, false)]);
    expect(r.rows.map((m) => m.id)).toEqual([2, 1]);
    expect(r.rows.some((m) => m.isLowest)).toBe(false);
    expect(r).toMatchObject({ sellers: 0, minPrice: null });
  });

  it("買得到的只標訂金：算一家，但沒有最低價", () => {
    expect(priceComparison([item(1, null), item(2, null)])).toMatchObject({ sellers: 2, minPrice: null });
  });
});

describe("priceDisplay", () => {
  it("全款已知：主價為全款，附訂金；全款版本只有一種價格時不加「起」", () => {
    expect(
      priceDisplay({ price: 9120, fullPrice: 9120, depositPrice: 4320, variants: [v("訂金", 4320), v("全款", 9120)] }),
    ).toEqual({ kind: "full", amount: 9120, from: false, deposit: 4320 });
  });

  it("全款版本有兩種以上價格才加「起」", () => {
    expect(
      priceDisplay({
        price: 5660,
        fullPrice: 5660,
        depositPrice: 2830,
        variants: [v("預購訂金1/6", 2830), v("預購總價1/6", 5660), v("預購訂金1/4", 4800), v("預購總價1/4", 9600)],
      }).from,
    ).toBe(true);
    expect(priceDisplay({ price: 3000, fullPrice: 3000, depositPrice: null, variants: [v("1/6", 3000), v("1/4", 5000)] }).from).toBe(true);
  });

  it("只有訂金：主價顯示訂金並標明", () => {
    expect(priceDisplay({ price: 500, fullPrice: null, depositPrice: 500, variants: [v("訂金", 500), v("訂金(含運)", 600)] })).toEqual({
      kind: "deposit",
      amount: 500,
      from: false,
      deposit: null,
    });
  });

  it("全款與訂金都未知（尚未重新解析或名稱無法判斷）：顯示標價，標未確認", () => {
    expect(priceDisplay({ price: 820, fullPrice: null, depositPrice: null, variants: null })).toEqual({
      kind: "unknown",
      amount: 820,
      from: false,
      deposit: null,
    });
  });
});

describe("normalizeVariants keeps a lone payment variant", () => {
  it("唯一版本是訂金 → 保留，讓訂金不會被當成售價", () => {
    expect(normalizeVariants([{ label: "訂金", price: 4320 }])).toEqual([{ label: "訂金", price: 4320 }]);
    expect(derivePrices(4320, normalizeVariants([{ label: "訂金", price: 4320 }]))).toEqual({
      fullPrice: null,
      depositPrice: 4320,
    });
  });

  it("唯一版本沒有付款字樣 → 仍視為單一版本（null）", () => {
    expect(normalizeVariants([{ label: "預設", price: 1000 }])).toBeNull();
  });
});

describe("審查修正：補運費、補款賣場、標價是訂金", () => {
  it("C1 玩驛個別客人的補運費版本（含「全新」）不是全款", () => {
    expect(classifyPayment("需補國際運費-楊*崴全新未拆")).toBe("balance");
    expect(classifyPayment("國際運費套入全新未拆")).toBe("balance");
    expect(classifyPayment("需補國際運費(何*祐)全新未拆")).toBe("balance");
    expect(classifyPayment("現貨尾款")).toBe("balance");
    expect(classifyPayment("全新現貨含運")).toBe("full");
    expect(classifyPayment("全新現貨含運費")).toBe("full");
    expect(classifyPayment("貴重球小火龍 ｜ 不含國際運費")).toBe("unspecified");
    expect(classifyPayment("代購不含運")).toBe("unspecified");
    expect(
      derivePrices(150, [v("代購總價(需補國際運費)全新未拆", 2950), v("需補國際運費-楊*崴全新未拆", 150)]),
    ).toEqual({ fullPrice: 2950, depositPrice: null });
    // 只有補運費版本 → 全款未知
    expect(derivePrices(150, [v("需補國際運費-楊*崴全新未拆", 150), v("1/6", 9000)])).toEqual({
      fullPrice: null,
      depositPrice: null,
    });
  });

  it("I1 【補款】賣場：全款與訂金一律未知", () => {
    expect(
      toListingPrices({ name: "【補款專用】海外發貨", price: 325, variants: null, description: null }),
    ).toEqual({ price: 325, fullPrice: null, depositPrice: null });
    expect(
      toListingPrices({ name: "【補款】進擊的巨人", price: 1600, variants: [v("原預購總價", 1900), v("原預購訂金", 1600)], description: null }),
    ).toEqual({ price: 1600, fullPrice: null, depositPrice: null });
  });

  it("I2 沒有版本但說明寫明更高的全款：標價是訂金，不當全款", () => {
    expect(
      toListingPrices({ name: "【GK預購】某商品", price: 1090, variants: null, description: "規格：1/6\n全款2190（未含運）" }),
    ).toEqual({ price: 1090, fullPrice: null, depositPrice: null });
    expect(
      toListingPrices({ name: "代購", price: 500, variants: null, description: "代購費500 全款：8,000" }),
    ).toEqual({ price: 500, fullPrice: null, depositPrice: null });
  });

  it("I2 說明寫明訂金金額等於標價：標價是訂金", () => {
    expect(
      toListingPrices({ name: "x", price: 730, variants: null, description: "預購訂金：730" }),
    ).toEqual({ price: 730, fullPrice: null, depositPrice: 730 });
  });

  it("I2 說明的全款等於標價（或只是條款文字）→ 照常當全款", () => {
    expect(toListingPrices({ name: "x", price: 2190, variants: null, description: "全款2190" })).toEqual({
      price: 2190,
      fullPrice: 2190,
      depositPrice: null,
    });
    expect(
      toListingPrices({ name: "x", price: 3000, variants: null, description: "請於收到補款通知五日內進行補款，定金不予退還。" }),
    ).toEqual({ price: 3000, fullPrice: 3000, depositPrice: null });
  });
});
