// 全站資料體檢：找出資料層的漏洞與錯誤分類，供人工複核與修正。
// 用法：npx tsx scripts/audit.ts
import { getDb, getAllListings, listFeedback, listBackfillProgress } from "../lib/db/client";
import { detectRating, computeMatches } from "../lib/matching";
import { extractStudio } from "../lib/studio";
import { isBalancePaymentListing } from "../lib/scrapers/uninhabitedisland";

type Listing = Awaited<ReturnType<typeof getAllListings>>[number];

function section(title: string) {
  console.log(`\n── ${title} ──`);
}

async function main() {
  const db = await getDb();
  const all = await getAllListings(db);

  section("總覽");
  const live = all.filter((l) => l.reviewStatus === "approved" && l.contentRating === "general");
  const pending = all.filter((l) => l.reviewStatus === "pending");
  const zones = all.filter((l) => l.reviewStatus === "approved" && l.contentRating !== "general");
  console.log(`入庫 ${all.length} ＝ 首頁 ${live.length} ＋ 待審 ${pending.length} ＋ 專區 ${zones.length}`);
  const byDist = new Map<string, number>();
  for (const l of all) byDist.set(l.distributor, (byDist.get(l.distributor) ?? 0) + 1);
  console.log("各店:", [...byDist].map(([k, v]) => `${k}=${v}`).join(" "));

  const problems: string[] = [];
  const flag = (label: string, items: Listing[], show = 5) => {
    if (items.length === 0) return;
    problems.push(`${label}: ${items.length} 件`);
    console.log(`\n⚠️  ${label}（${items.length} 件）`);
    for (const l of items.slice(0, show)) {
      console.log(`   #${l.id} [${l.distributor}] ${l.name.slice(0, 46)}`);
    }
  };

  section("資料完整性");
  flag("價格異常（<=0）", all.filter((l) => !(l.price > 0)));
  flag("缺圖片且已上架（無法確認內容）", all.filter((l) => !l.imageUrl && l.reviewStatus === "approved"));
  flag("缺描述", all.filter((l) => !l.description));
  flag("名稱過短（可能解析錯誤）", all.filter((l) => l.name.trim().length < 6));
  flag(
    "補款賣場仍可見（應永久隱藏）",
    all.filter((l) => isBalancePaymentListing(l.name) && l.reviewStatus === "approved"),
  );

  // 同一 URL 重複入庫
  const byUrl = new Map<string, Listing[]>();
  for (const l of all) {
    const list = byUrl.get(l.sourceUrl) ?? [];
    list.push(l);
    byUrl.set(l.sourceUrl, list);
  }
  flag("重複網址", [...byUrl.values()].filter((v) => v.length > 1).map((v) => v[1]));

  section("分級正確性");
  // 關鍵字判為成人/擦邊，但從未經人工確認（可能誤判把正常商品關進專區）
  // 自動判 18+ 直接上架是刻意設計（最嚴格分級無低估風險）；
  // 自動判「性感系」卻已上架才是漏洞——可能實際全裸卻只擋在較寬鬆的閘門後
  flag(
    "自動判性感系卻已上架（未經人工看圖）",
    all.filter(
      (l) =>
        l.contentRating === "suggestive" &&
        l.ratingSource === "auto" &&
        l.reviewStatus === "approved",
    ),
    10,
  );
  const autoAdult = all.filter(
    (l) => l.contentRating === "adult" && l.ratingSource === "auto" && l.reviewStatus === "approved",
  );
  console.log(`（設計如此）自動判 18+ 直接進專區: ${autoAdult.length} 件`);

  // 人工判過、但現在關鍵字判法不同（代表關鍵字規則與人工判斷不一致，僅供參考）
  const disagree = all.filter(
    (l) => l.ratingSource === "manual" && detectRating(l.name) !== l.contentRating,
  );
  console.log(`（參考）人工分級與關鍵字判斷不同: ${disagree.length} 件——人工為準，正常現象`);

  section("同款配對");
  const pairs = computeMatches(
    // 和每晚整理傳一樣的欄位（價格也是判斷同款的依據），兩邊算出來才會一致
    all.map((l) => ({ id: l.id, distributor: l.distributor, name: l.name, fullPrice: l.fullPrice })),
  );
  const stored = await db.execute("SELECT COUNT(*) AS n FROM listing_matches");
  console.log(`演算法算出 ${pairs.length / 2} 組 / 資料庫存 ${Number(stored.rows[0].n) / 2} 組`);
  if (pairs.length !== Number(stored.rows[0].n)) {
    problems.push("配對表與演算法結果不一致（需重算）");
    console.log("⚠️  不一致——需執行 enrichAndMatch 重算");
  }
  // 配對中是否牽涉未審核或專區商品（不該出現在公開比價）
  const idMap = new Map(all.map((l) => [l.id, l]));
  const badPairs = pairs.filter((p) => {
    const a = idMap.get(p.listingId);
    const b = idMap.get(p.matchedListingId);
    return !a || !b || a.reviewStatus !== "approved" || b.reviewStatus !== "approved";
  });
  console.log(`配對含未審核商品: ${badPairs.length / 2} 組（頁面會過濾，僅供參考）`);

  section("工作室辨識");
  const noStudio = all.filter((l) => !extractStudio(l.name));
  console.log(`抽不出工作室: ${noStudio.length} / ${all.length}`);
  for (const l of noStudio.slice(0, 5)) console.log(`   #${l.id} ${l.name.slice(0, 46)}`);

  section("價格歷史");
  const hist = await db.execute(
    "SELECT COUNT(*) AS n, COUNT(DISTINCT listing_id) AS listings, MIN(recorded_at) AS first, MAX(recorded_at) AS last FROM price_history",
  );
  const h = hist.rows[0];
  console.log(
    `快照 ${Number(h.n)} 筆 / 涵蓋 ${Number(h.listings)} 件商品 / ${String(h.first).slice(0, 10)} ~ ${String(h.last).slice(0, 10)}`,
  );
  const missing = all.length - Number(h.listings);
  if (missing > 0) console.log(`⚠️  ${missing} 件尚無價格快照（下次抓取會補）`);

  section("回填進度");
  for (const p of await listBackfillProgress(db)) {
    const ingested = byDist.get(p.distributor) ?? 0;
    console.log(
      `${p.distributor}: ${ingested} / ${p.siteTotal} (${((ingested / p.siteTotal) * 100).toFixed(1)}%)`,
    );
  }

  section("回報信箱");
  console.log(`${(await listFeedback(db)).length} 則`);

  section("結論");
  if (problems.length === 0) console.log("✅ 未發現資料層問題");
  else problems.forEach((p) => console.log(`• ${p}`));
  process.exit(0);
}

main();
