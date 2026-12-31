import { describe, it, expect } from "vitest";
import { buildVersionTable } from "../app/item/[id]/version-rows";

const v = (label: string, price: number) => ({ label, price });
const simple = (t: ReturnType<typeof buildVersionTable>) =>
  t.rows.map((r) => [r.name, r.deposit?.amount ?? null, r.full?.amount ?? null]);

describe("版本與價格表：同一版本的訂金與全款放同一列", () => {
  it("夢迴玩物的「版本, 優惠價, 訂金／全款」", () => {
    const t = buildVersionTable([
      v("1/6, 優惠價, 訂金", 900),
      v("1/6, 優惠價, 全款", 2000),
      v("1/4, 優惠價, 訂金", 1500),
      v("1/4, 優惠價, 全款", 3000),
    ]);
    expect(simple(t)).toEqual([
      ["1/6, 優惠價", 900, 2000],
      ["1/4, 優惠價", 1500, 3000],
    ]);
    expect(t.others).toEqual([]);
  });

  it("玩驛的「預購訂金／預購總價」，運費說明另外保留", () => {
    const t = buildVersionTable([
      v("預購訂金(需補尾款+國際運費)原色藍粉色", 1470),
      v("預購總價(需補國際運費)原色藍粉色", 12250),
    ]);
    expect(simple(t)).toEqual([["原色藍粉色", 1470, 12250]]);
    expect(t.rows[0].deposit?.note).toBe("需補尾款+國際運費");
    expect(t.rows[0].full?.note).toBe("需補國際運費");
  });

  it("付款字樣寫在前面、用斜線分隔", () => {
    const t = buildVersionTable([
      v("全款(補運費) / 正裝版", 15580),
      v("訂金(補尾款+運費) / 正裝版", 5580),
      v("龍貓 / 補尾款+國際運費", 10650),
    ]);
    expect(simple(t)).toEqual([["正裝版", 5580, 15580]]);
    // 只寫「補尾款」、沒有訂金字樣的是尾款本身（lib/pricing 的 classifyPayment），照原文列出
    expect(t.others).toEqual([{ label: "龍貓 / 補尾款+國際運費", amount: 10650, tag: null }]);
  });

  it("名稱寫明全款金額時（版本價是佔位），全款欄用寫明的金額、不列佔位訂金", () => {
    const t = buildVersionTable([v("全款13000", 9999), v("國際運費610", 610)]);
    expect(simple(t)).toEqual([["", null, 13000]]);
    expect(t.others).toEqual([{ label: "國際運費610", amount: 610, tag: "尾款" }]);
  });

  it("訂金版本名稱裡的全款金額不能蓋掉訂金", () => {
    const t = buildVersionTable([v("標準版訂金｜全款8360（需補尾款＋國際運費）", 900), v("標準版全款8360（需補國際運費）", 8360)]);
    expect(simple(t)).toEqual([["標準版", 900, 8360]]);
  });

  it("「原付定金者補尾款」是尾款，不是訂金", () => {
    const t = buildVersionTable([v("原付定金者補尾款及國際運費", 2260), v("全款-須補國際運費", 4160)]);
    expect(simple(t)).toEqual([["", null, 4160]]);
    expect(t.others).toEqual([{ label: "原付定金者補尾款及國際運費", amount: 2260, tag: null }]);
  });

  it("去掉付款字樣後撞名但價格不同：分成兩列，一筆都不能少", () => {
    const t = buildVersionTable([v("A款全款", 100), v("A款總價", 200), v("A款訂金", 30)]);
    expect(simple(t)).toEqual([
      ["A款", 30, 100],
      ["A款", null, 200],
    ]);
  });

  it("完全沒寫訂金／全款的版本：沒有欄位表，原樣列出", () => {
    const t = buildVersionTable([v("X噴", 8000), v("Y噴", 8000)]);
    expect(t.rows).toEqual([]);
    expect(t.others).toEqual([
      { label: "X噴", amount: 8000, tag: null },
      { label: "Y噴", amount: 8000, tag: null },
    ]);
  });

  it("完全重複的版本只列一次", () => {
    const t = buildVersionTable([v("全款", 100), v("全款", 100)]);
    expect(t.rows).toHaveLength(1);
  });
});

describe("版本表：拿全部商品資料跑過後補上的情形", () => {
  it("版本名稱開頭的年份不能被當成金額吃掉", () => {
    const t = buildVersionTable([
      v("預購訂金(需補尾款+國際運費)2021 Ver.", 100),
      v("預購訂金(需補尾款+國際運費)2022 Ver.", 100),
      v("預購總價(需補國際運費)2021 Ver.", 500),
      v("預購總價(需補國際運費)2022 Ver.", 600),
    ]);
    expect(simple(t)).toEqual([
      ["2021 Ver.", 100, 500],
      ["2022 Ver.", 100, 600],
    ]);
  });

  it("全款和優惠價並列時，優惠價要留在版本名稱裡", () => {
    const t = buildVersionTable([v("全款", 5940), v("訂金", 2550), v("優惠價", 5440)]);
    expect(simple(t)).toEqual([
      ["", 2550, 5940],
      ["優惠價", null, 5440],
    ]);
  });

  it("「原付全款者補國際運費」是補款，不是全款", () => {
    const t = buildVersionTable([v("舞獅, 定金-須補尾款", 1000), v("舞獅, 原付全款者補國際運費", 2290)]);
    expect(simple(t)).toEqual([["舞獅", 1000, null]]);
    expect(t.others).toEqual([{ label: "舞獅, 原付全款者補國際運費", amount: 2290, tag: "尾款" }]);
  });

  it("寫「全款」卻同時寫「補尾款」的矛盾版本，不放進訂金欄", () => {
    const t = buildVersionTable([v("全款(補尾款+運費)", 42700), v("訂金(補尾款)", 17700)]);
    // 價格組用全部資料比對後的結論：「全款(補尾款+運費)」是全款
    expect(simple(t)).toEqual([["", 17700, 42700]]);
    expect(t.others).toEqual([]);
    const stated = buildVersionTable([v("訂金｜全款4070（需補尾款）", 1810), v("全款4070（需補尾款）", 4070)]);
    expect(simple(stated)).toEqual([["", 1810, 4070]]);
  });

  it("尺寸名稱結尾的「-」要保留，不能和另一個尺寸混在一起", () => {
    const t = buildVersionTable([v("全款 / S-", 2090), v("訂金 / S-", 690), v("全款 / S", 7120), v("訂金 / S\u200b", 2120)]);
    expect(simple(t)).toEqual([
      ["S-", 690, 2090],
      ["S", 2120, 7120],
    ]);
  });

  it("只有一邊多了括號備註時仍併成一列", () => {
    const t = buildVersionTable([v("PA-A, 訂金(待補尾款)", 2000), v("PA-A, 全額(請選宅配)", 7400)]);
    expect(simple(t)).toEqual([["PA-A, (請選宅配)", 2000, 7400]]);
  });

  it("兩邊的括號備註不同時不能硬併", () => {
    const t = buildVersionTable([v("A款(含底座)訂金", 100), v("A款(不含底座)全款", 900)]);
    expect(t.rows).toHaveLength(2);
  });

  it("括號裡提到訂金的說明文字不能被挖掉", () => {
    const t = buildVersionTable([v("全款", 100), v("預留金(可折抵訂金使用)", 50)]);
    expect(t.rows.map((r) => r.name)).toContain("預留金(可折抵訂金使用)");
  });
});
