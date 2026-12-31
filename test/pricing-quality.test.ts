import { describe, it, expect } from "vitest";
import {
  classifyPayment,
  cleanVariants,
  derivePrices,
  isNonProductListing,
  isUnlistable,
  priceDisplay,
  toListingPrices,
} from "../lib/pricing";

const v = (label: string, price: number) => ({ label, price });

describe("加購品不當商品價", () => {
  it("40918：加購配件包、單購配件包都略過", () => {
    expect(
      derivePrices(1000, [
        v("1/6, 優惠價, 訂金", 3500),
        v("1/6, 優惠價, 全款", 7530),
        v("1/6, 單購配件包, 全款", 1500),
        v("1/6, 加購配件包（需購買本體）, 訂金", 500),
        v("1/6, 加購配件包（需購買本體）, 全款", 1000),
      ]),
    ).toEqual({ fullPrice: 7530, depositPrice: 3500 });
  });

  it("43610：加購底座", () => {
    expect(
      derivePrices(150, [
        v("小比例, 全款", 2400),
        v("加購小比例底座, 全款", 150),
        v("大比例, 全款", 6200),
        v("加購大比例底座, 全款", 290),
      ]).fullPrice,
    ).toBe(2400);
  });

  it("9617、72981、8037、14231：配件類的名詞結尾且遠低於本體", () => {
    expect(
      derivePrices(110, [v("預購總價(需補國際運費)加購水流特效件 ( 一件 )", 110), v("預購總價(需補國際運費)原色藍粉色", 2540)])
        .fullPrice,
    ).toBe(2540);
    expect(derivePrices(60, [v("全款(補運費) / A款", 730), v("全款(補運費) / 高配配件包", 60)]).fullPrice).toBe(730);
    expect(
      derivePrices(1020, [
        v("預購總價(需補國際運費)胸像（含俯視替換頭）配件包", 1020),
        v("預購總價(需補國際運費)A版本（浮空款）", 6570),
      ]).fullPrice,
    ).toBe(6570);
    expect(derivePrices(1280, [v("女帝, 全額(待補國際運費)", 8180), v("動漫頭雕, 全額(待補國際運費)", 1280)]).fullPrice).toBe(
      8180,
    );
  });

  it("遠低於本體的胸像配件不算；品名本身賣胸像時照算", () => {
    const variants = [v("全款, 共鳴版", 12420), v("全款, A開懷臉胸像", 2390)];
    expect(derivePrices(2390, variants, "航海王 奈美 1/6 雕像").fullPrice).toBe(12420);
    expect(derivePrices(2390, variants, "航海王 奈美 胸像&全身像").fullPrice).toBe(2390);
  });

  it("本體名稱裡也有「地台」、配件包後面接款式或比例時，一樣認得出配件", () => {
    expect(derivePrices(1780, [v("版本A星條旗地台, 全額", 16580), v("DLC配件包, 全額", 1780)]).fullPrice).toBe(16580);
    expect(derivePrices(1530, [v("A款", 3060), v("DLC配件包A款", 1530)]).fullPrice).toBe(3060);
    expect(derivePrices(1980, [v("A比例1/6, 全額", 8180), v("配件包A比例1/6, 全額", 1980)]).fullPrice).toBe(8180);
    expect(derivePrices(2940, [v("A款低配版", 8320), v("單購下半身配件包+地台", 2940)]).fullPrice).toBe(8320);
  });

  it("另外單購的胸像不算本體價", () => {
    expect(derivePrices(1980, [v("全額", 4780), v("鷹佐半胸像單購全額", 1980)], "宇智波鼬 雕像").fullPrice).toBe(4780);
  });

  it("版本分成胸像與全身像時，胸像是正式的一款", () => {
    expect(derivePrices(28730, [v("1/1胸像", 28730), v("1/1全身像", 95070)], "七龍珠 超二悟飯 雕像").fullPrice).toBe(28730);
  });

  it("本體加配件的組合、不加購、價格相近的版本都不受影響", () => {
    expect(derivePrices(3000, [v("不加購配件包", 3000), v("加購配件包", 3600)]).fullPrice).toBe(3000);
    expect(derivePrices(3000, [v("本體+配件包", 3600), v("一般版", 3000)]).fullPrice).toBe(3000);
    expect(derivePrices(5000, [v("雙頭雕", 5200), v("單頭雕", 5000)]).fullPrice).toBe(5000);
    expect(derivePrices(2000, [v("無特典", 2000), v("豪華版", 8000)]).fullPrice).toBe(2000);
    expect(derivePrices(900, [v("高配版（需購買前兩彈）", 900), v("豪華版", 3000)]).fullPrice).toBe(900);
  });

  it("品名本身就在賣底座時，底座是商品", () => {
    const variants = [v("中間開孔", 500), v("那美剋星地台", 500), v("雙場景組", 2150)];
    expect(derivePrices(500, variants, "七龍珠 場景地台").fullPrice).toBe(500);
  });

  it("全部都是配件時，才用配件價", () => {
    expect(derivePrices(500, [v("加購地台", 500), v("加購配件包", 800)]).fullPrice).toBe(500);
  });

  it("本體只有訂金、加購品有全款：全款未知，不拿加購價頂替", () => {
    expect(derivePrices(500, [v("本體, 訂金", 3000), v("加購配件, 全款", 500)])).toEqual({
      fullPrice: null,
      depositPrice: 3000,
    });
  });

  it("配件版本不算進「起」的價格種類", () => {
    expect(
      priceDisplay({
        price: 7530,
        fullPrice: 7530,
        depositPrice: null,
        variants: [v("本體, 全款", 7530), v("加購配件包, 全款", 1000)],
      }).from,
    ).toBe(false);
  });
});

describe("離譜的價格不採用", () => {
  it("38260：全款填成五千多萬 → 全款未知，price 改用訂金", () => {
    expect(
      toListingPrices({
        name: "《預購》Bunny_逆兔芽衣｜",
        price: 53004970,
        variants: [v("定金-須補尾款及國際運費", 2470), v("全款-須補國際運費", 53004970)],
        description: null,
      }),
    ).toEqual({ price: 2470, fullPrice: null, depositPrice: 2470 });
  });

  it("3 元這種版本不採用；60 元的正常小物照舊", () => {
    expect(derivePrices(3, [v("紅色款", 3), v("雙入", 2500)]).fullPrice).toBe(2500);
    expect(derivePrices(60, null).fullPrice).toBe(60);
    expect(derivePrices(3, null).fullPrice).toBeNull();
  });
});

describe("補尾款不是訂金", () => {
  it.each([
    ["補尾款＋運費", "balance"],
    ["正版授權 佐助 / (補尾款+國際運費)", "balance"],
    ["代購總價(需補尾款+國際運費)粉髮版全新未拆", "full"],
    ["全款(補尾款+運費)", "full"],
    ["訂金(補尾款)", "deposit"],
    ["大教堂場景補充包", "unspecified"],
  ])("%s → %s", (label, kind) => {
    expect(classifyPayment(label)).toBe(kind);
  });
});

describe("吉Toys 的「原付定金者／原付全款者」", () => {
  it("全款較高時，它就是商品的全款價", () => {
    expect(derivePrices(2270, [v("皮卡丘, 原付定金者補尾款及國際運費", 1170), v("皮卡丘, 原付全款者補國際運費", 2270)])).toEqual({
      fullPrice: 2270,
      depositPrice: null,
    });
  });

  it("全款不比定金高時，兩個都是要補的款項", () => {
    expect(derivePrices(300, [v("原付定金者補尾款及國際運費", 1300), v("原付全款者補國際運費", 300)])).toEqual({
      fullPrice: null,
      depositPrice: null,
    });
  });

  it("59708：3 元與顛倒的雙入價都不當商品價", () => {
    expect(
      derivePrices(3, [
        v("紅色款, 原付定金者補尾款及國際運費", 3),
        v("紅色款, 原付全款者補國際運費", 3),
        v("雙入優惠, 原付定金者補尾款及國際運費", 2500),
        v("雙入優惠, 原付全款者補國際運費", 450),
      ]),
    ).toEqual({ fullPrice: null, depositPrice: null });
  });
});

describe("客人專屬的補款版本", () => {
  const personal = [
    "需補國際運費-王*明全新未拆",
    "補尾款+國際運費(陳*美)泳裝版",
    "需補國際運費-林*拆檢無損",
    "預購訂金(需補尾款+國際運費)/李*華專拍標準版",
    "補款專拍(張*玲)",
    "何＊鴻",
    "訂金預留者優先專拍（Amy.林o文）",
    "需補國際運費-王小明全新未拆",
    "訂金（陳o明）",
    "原價（林o華.張o文）, 補尾款＋運費",
    "王小明補運費（一金一銀）",
    "需補尾款+國際運費-萬*明全新未拆",
  ];
  it.each(personal)("丟掉：%s", (label) => {
    expect(cleanVariants([v(label, 100), v("全款", 3000)])).toEqual([v("全款", 3000)]);
  });

  it("作品名裡的星號、一般的補款版本不受影響", () => {
    const keep = [v("千戀*萬花 叢雨", 3000), v("全款-須補國際運費", 3000), v("補國際運費", 300)];
    expect(cleanVariants(keep)).toEqual(keep);
  });

  it("不參與價格推導；全部都是客人專屬時全款與訂金都未知", () => {
    expect(
      derivePrices(250, [v("代購總價(需補尾款+國際運費)全新未拆", 3800), v("需補國際運費-王*明全新未拆", 250)]),
    ).toEqual({ fullPrice: 3800, depositPrice: null });
    expect(derivePrices(450, [v("林*明 高透藍", 450), v("何*華 高配", 3170)])).toEqual({
      fullPrice: null,
      depositPrice: null,
    });
    // 爬蟲先清過版本、清到一個不剩時也一樣
    expect(derivePrices(450, [])).toEqual({ fullPrice: null, depositPrice: null });
  });
});

describe("不是商品的頁面", () => {
  it.each([
    "【 轉單專用憑證 】 星原工作室 喜多川海夢2.0   #Ky9757 訂金單",
    "〖轉單專用憑證〗ThreeArtisan Studio－TACT系列 咒術迴戰  #ky8618 訂金單",
    "手續費",
    "轉單請幫我點這個",
    "【代購】專用連結",
    "【轉單】專用連結",
    "【活動限定】玩具給庫父親節專屬-庫爸爸券",
    "【預購】PIJI否極 活動專屬連結 (請詳閱內文)",
    "閒魚代購",
    "抽獎用",
    "【現貨代購】下單前請私訊官方line (海外現貨代購)",
    " 〘不二GK〙現貨 ｜海外現貨 到貨7~14個工作天 不含國際運費",
    "〘 不二GK 代購 Panda 普烏 補國際運費",
    "〘 不二GK 〙代購尾款 海賊王 SNAIL STUDIO｜海賊王 四皇 凱多電話蟲",
    "〘 不二GK 〙 尾款 代購請聊聊 鬥羅大陸 否極 PIJI ｜ 第二彈",
    "〘 代購 〙 奶糖1:1皮 專拍",
    "《預購》Last sleep－《出征one piece》｜三階段尾款",
    "《預購》Last sleep－《出征one piece》｜二階訂金",
  ])("擋掉：%s", (name) => {
    expect(isNonProductListing(name)).toBe(true);
    expect(isUnlistable(name)).toBe(true);
  });

  it.each([
    "【預購含運】阿喵畫社《哪吒》哪吒之魔童降世",
    "【海外現貨】（含運）櫻花 studio 阿尼亞",
    "【運費減免優惠】龍工作室 1/4國風甘雨",
    "【限預留全套下單】G5 WCF草帽海賊團羅賓",
    "【僅限預留下單】Kitsune Statue 1/6波羅斯",
    "【正版授權】SSF 公主連結！Re:Dive 凱露",
    "【雙11活動贈品】蠟筆小新屁屁桌燈",
    "〘 受鑿 代購請聊聊 〙 遊戲王 青眼究極龍 雕像 GK",
    "【預購】TT 1/4 初代假面騎士 (送專用底盤)",
    "某雕像（訂金1000，尾款到貨再補）",
    "【GK預購】尾款免手續費優惠中 海賊王 魯夫",
  ])("保留：%s", (name) => {
    expect(isUnlistable(name)).toBe(false);
  });
});
