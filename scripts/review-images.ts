// 看圖審核：獨立於爬蟲的審核程式。把還沒看過圖的商品一張一張交給模型判定分級，
// 判完直接定案（一般／性感系／18+）並放行，不需要人工。
// 用法：npx tsx scripts/review-images.ts [--limit=5000] [--rescore=6000] [--minutes=300] [--shard=0/2] [--threads=4]
// 新商品都看完之後，才用剩下的時間替舊版分數的既有商品補新標籤（每次最多 --rescore 件，0＝不補）
//
// 模型：SmilingWolf/wd-vit-tagger-v3（開源的動漫圖片標籤器，約 380MB，在 CPU 上跑、不花錢）。
// 第一次執行會自動下載到 .cache/image-review/（可用 IMAGE_REVIEW_MODEL_DIR 改位置），並核對檔案雜湊。
// 判定規則在 lib/image-review.ts。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as ort from "onnxruntime-node";
import sharp from "sharp";
import {
  getDb,
  isWriteBlocked,
  selectImageReviewQueue,
  countImageReviewQueue,
  countOutdatedImageScores,
  hideBlockedListings,
  applyImageReview,
  approveImagelessPending,
  markImageReviewFailed,
  type ImageReviewTarget,
} from "../lib/db/client";
import { KEPT_TAGS, parseScores, serializeScores } from "../lib/image-review";
import { rateListingImage } from "../lib/rerate";
import { USER_AGENT } from "../lib/scrapers/fetch";
import { exitJob, refreshSite } from "../lib/job-finish";

// 看門狗認這個名字（lib/watchdog.ts 的 JOB_MAX_HOURS）
const JOB = "image-review";

// 固定在某一版（commit），不跟著 main 跑：作者改了檔案也不會讓雜湊核對突然失敗、審核整個停擺
const MODEL_REPO =
  "https://huggingface.co/SmilingWolf/wd-vit-tagger-v3/resolve/7f6b584d0bd3f55c4531f14ba3d4761b2bccdc0f";
const MODEL_SHA256 = "35f23693620b668f4d53fd3c62bf65e40af739bc52c7eb0fbc49258b58d065b6";
const MODEL_DIR = process.env.IMAGE_REVIEW_MODEL_DIR ?? path.join(process.cwd(), ".cache", "image-review");
const MODEL_DOWNLOAD_RETRIES = 3;
const SIZE = 448;
// 同時下載幾張圖（推論本身一次一張，CPU 已經吃滿）。圖片都在各家的圖床（CDN）上，不是店家自己的主機。
// 下載時和爬蟲一樣表明身分（lib/scrapers/fetch.ts）：2026-12-31 五個圖床各測過一張，都正常回應
const DOWNLOADS = 6;
function arg(name: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
}

async function download(file: string): Promise<void> {
  const target = path.join(MODEL_DIR, file);
  if (fs.existsSync(target) && fs.statSync(target).size > 0) return;
  console.log(`下載模型檔 ${file}…`);
  fs.mkdirSync(MODEL_DIR, { recursive: true });
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${MODEL_REPO}/${file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.writeFileSync(`${target}.part`, Buffer.from(await res.arrayBuffer()));
      fs.renameSync(`${target}.part`, target);
      return;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (attempt > MODEL_DOWNLOAD_RETRIES) throw new Error(`模型檔下載失敗：${file} ${reason}`);
      console.log(`  下載失敗（${reason}），${10 * attempt} 秒後重試`);
      await new Promise((r) => setTimeout(r, 10_000 * attempt));
    }
  }
}

async function loadModel(threads: number): Promise<{ session: ort.InferenceSession; tagIndex: Map<string, number> }> {
  await download("selected_tags.csv");
  await download("model.onnx");
  const modelPath = path.join(MODEL_DIR, "model.onnx");
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(modelPath)) hash.update(chunk as Buffer);
  if (hash.digest("hex") !== MODEL_SHA256) {
    throw new Error("模型檔的雜湊不符（檔案損壞或被換過），已停止。請刪除 .cache/image-review 後重跑");
  }
  const names = fs
    .readFileSync(path.join(MODEL_DIR, "selected_tags.csv"), "utf8")
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split(",")[1]);
  // 前四個輸出依序是分級：general、sensitive、questionable、explicit
  if (names.slice(0, 4).join(",") !== "general,sensitive,questionable,explicit") {
    throw new Error("標籤檔格式不是預期的（前四列應為四個分級）");
  }
  const tagIndex = new Map(KEPT_TAGS.map((t) => [t, names.indexOf(t)] as const).filter(([, i]) => i >= 0));
  return {
    session: await ort.InferenceSession.create(modelPath, threads > 0 ? { intraOpNumThreads: threads } : {}),
    tagIndex,
  };
}

// 模型要的輸入：448×448、白底補成正方形、BGR、0–255 浮點、NHWC
async function preprocess(image: Buffer): Promise<Float32Array> {
  const { data } = await sharp(image)
    .flatten({ background: "#ffffff" })
    .resize(SIZE, SIZE, { fit: "contain", background: "#ffffff" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const input = new Float32Array(SIZE * SIZE * 3);
  for (let i = 0; i < SIZE * SIZE; i++) {
    input[i * 3] = data[i * 3 + 2];
    input[i * 3 + 1] = data[i * 3 + 1];
    input[i * 3 + 2] = data[i * 3];
  }
  return input;
}

type Fetched = { kind: "ok"; input: Float32Array } | { kind: "gone" } | { kind: "error"; message: string };

async function fetchImage(url: string): Promise<Fetched> {
  try {
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(30_000) });
    // 圖片已經不存在：頁面上也顯示不出來，沒有東西可看
    if (res.status === 404 || res.status === 410) return { kind: "gone" };
    if (!res.ok) return { kind: "error", message: `HTTP ${res.status}` };
    return { kind: "ok", input: await preprocess(Buffer.from(await res.arrayBuffer())) };
  } catch (err) {
    return { kind: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

// 資料庫連線偶爾會被網路切斷（ECONNRESET）。存檔是可以重做的，所以等一下再試，別讓整次審核中斷。
async function retry<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      if (attempt >= 4) throw err;
      console.log(`  資料庫連線中斷，${5 * (attempt + 1)} 秒後重試：${err instanceof Error ? err.message.slice(0, 60) : err}`);
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
    }
  }
}

async function main(): Promise<{ ok: boolean; summary: string }> {
  const limit = Number(arg("limit") ?? 5000);
  const rescoreLimit = Number(arg("rescore") ?? 6000);
  const deadline = Date.now() + Number(arg("minutes") ?? 300) * 60_000;
  // --shard=0/2：同時開兩個時，這個只看 id 為偶數的（另一個開 --shard=1/2）
  const [shardIndex, shardOf] = (arg("shard") ?? "0/1").split("/").map(Number);
  const shard = { index: shardIndex || 0, of: shardOf || 1 };
  // --threads=N：限制模型用幾個 CPU 執行緒（同時開好幾個時用）
  const threads = Number(arg("threads") ?? 0);
  const db = await getDb();
  if (isWriteBlocked(db)) {
    console.error("資料庫是唯讀狀態，審核結果存不進去，直接以失敗結束。");
    process.exit(1);
  }

  const imageless = await approveImagelessPending(db);
  if (imageless > 0) console.log(`沒有圖片的待審商品 ${imageless} 件：照名稱分級放行`);
  const rehidden = await hideBlockedListings(db);
  if (rehidden > 0) console.log(`不收錄的商品 ${rehidden} 件被改回公開或待審，已重新隱藏`);

  const waiting = await countImageReviewQueue(db);
  const outdated = rescoreLimit > 0 ? await countOutdatedImageScores(db) : 0;
  console.log(`等待看圖的商品：${waiting} 件（本次最多處理 ${limit} 件）`);
  if (outdated > 0) console.log(`分數是舊版、要補新標籤的：${outdated} 件（本次最多 ${rescoreLimit} 件，排在新商品之後）`);
  if (waiting === 0 && outdated === 0) return { ok: true, summary: "沒有需要看的圖" };

  const { session, tagIndex } = await loadModel(threads);
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const tally = { general: 0, suggestive: 0, adult: 0, blocked: 0, gone: 0, failed: 0 };
  const seen = () => tally.general + tally.suggestive + tally.adult + tally.blocked + tally.gone;
  const startedAt = new Date().toISOString();
  const started = Date.now();
  let firstErrors = 0;
  const attempted = new Set<number>();

  // 看完一批，回傳有結果的件數
  async function reviewBatch(batch: ImageReviewTarget[]): Promise<number> {
    const before = seen();
    for (let i = 0; i < batch.length && Date.now() < deadline; i += DOWNLOADS) {
      const group = batch.slice(i, i + DOWNLOADS);
      const fetched = await Promise.all(group.map((t) => fetchImage(t.imageUrl)));
      for (let k = 0; k < group.length; k++) {
        const target = group[k];
        const got = fetched[k];
        const now = new Date().toISOString();
        if (got.kind === "error") {
          tally.failed++;
          if (firstErrors++ < 5) console.log(`  看不了 #${target.id}：${got.message.slice(0, 80)}`);
          await retry(() => markImageReviewFailed(db, target.id, now));
          continue;
        }
        if (got.kind === "gone") {
          await retry(() => applyImageReview(db, { id: target.id, imageUrl: target.imageUrl, imageRating: null, scores: null, now }));
          tally.gone++;
          continue;
        }
        const output = await session.run({ [inputName]: new ort.Tensor("float32", got.input, [1, SIZE, SIZE, 3]) });
        const p = output[outputName].data as Float32Array;
        const tags: Record<string, number> = {};
        for (const [tag, index] of tagIndex) tags[tag] = p[index];
        const stored = serializeScores({ general: p[0], sensitive: p[1], questionable: p[2], explicit: p[3], tags });
        // 用「存進去的」分數判定，之後 scripts/rerate.ts 重算才會得到同樣的結果
        const rating = rateListingImage(target.name, parseScores(stored)!.scores);
        await retry(() =>
          applyImageReview(db, { id: target.id, imageUrl: target.imageUrl, imageRating: rating, scores: stored, now }),
        );
        tally[rating]++;
      }
    }
    const rate = seen() / ((Date.now() - started) / 1000);
    console.log(
      `已看 ${seen()} 件（一般 ${tally.general}、性感系 ${tally.suggestive}、18+ ${tally.adult}、不收錄 ${tally.blocked}、圖片不存在 ${tally.gone}、失敗 ${tally.failed}）｜每秒 ${rate.toFixed(1)} 件`,
    );
    return seen() - before;
  }

  let processed = 0;
  while (processed < limit && Date.now() < deadline) {
    // 這次已經試過的（失敗的會留在佇列裡）不重複試
    const batch = (
      await retry(() => selectImageReviewQueue(db, Math.min(200, limit - processed), shard, { startedAt }))
    ).filter((t) => !attempted.has(t.id));
    if (batch.length === 0) break;
    for (const t of batch) attempted.add(t.id);
    processed += batch.length;
    // 整批都失敗（例如圖床整個連不上）：別空轉，留給下次
    if ((await reviewBatch(batch)) === 0) break;
  }

  // 新商品全部看完才補舊的；總件數與時間都算在同一個上限裡
  const rescoreCount = Math.min(rescoreLimit, limit - processed);
  if (outdated > 0 && rescoreCount > 0 && Date.now() < deadline) {
    // 補舊的要跑好幾個小時：剛放行的新商品先讓網站看得到，不必等到整支程式結束
    if (seen() > 0) console.log(await refreshSite(db));
    // 一次取完整份名單：這個查詢要掃過整張表，不必每 200 件重查一次
    const targets = (
      await retry(() => selectImageReviewQueue(db, rescoreCount, shard, { startedAt, includeOutdated: true }))
    ).filter((t) => !attempted.has(t.id));
    for (let i = 0; i < targets.length && Date.now() < deadline; i += 200) {
      if ((await reviewBatch(targets.slice(i, i + 200))) === 0) break;
    }
    console.log(`舊版分數還剩 ${await retry(() => countOutdatedImageScores(db))} 件，下次繼續`);
  }

  const remaining = await retry(() => countImageReviewQueue(db));
  console.log(`本次結束。還在等待看圖：${remaining} 件`);
  if (seen() === 0 && tally.failed > 0) {
    console.error("本次一件都沒看成，以失敗結束。");
    return { ok: false, summary: `一件都沒看成（失敗 ${tally.failed} 件），還在等待 ${remaining} 件` };
  }
  return {
    ok: true,
    summary: `看了 ${seen()} 件（不收錄 ${tally.blocked}、失敗 ${tally.failed}），還在等待 ${remaining} 件`,
  };
}

main().then(
  ({ ok, summary }) => exitJob(JOB, ok, summary),
  (err) => {
    console.error(err);
    return exitJob(JOB, false, err instanceof Error ? err.message : String(err));
  },
);
