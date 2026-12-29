// 看圖審核：獨立於爬蟲的審核程式。把還沒看過圖的商品一張一張交給模型判定分級，
// 判完直接定案（一般／性感系／18+）並放行，不需要人工。
// 用法：npx tsx scripts/review-images.ts [--limit=5000] [--minutes=300] [--shard=0/2] [--threads=4]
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
  applyImageReview,
  approveImagelessPending,
  markImageReviewFailed,
} from "../lib/db/client";
import { ADULT_TAGS, rateImage, type ImageScores } from "../lib/image-review";

const MODEL_REPO = "https://huggingface.co/SmilingWolf/wd-vit-tagger-v3/resolve/main";
const MODEL_SHA256 = "35f23693620b668f4d53fd3c62bf65e40af739bc52c7eb0fbc49258b58d065b6";
const MODEL_DIR = process.env.IMAGE_REVIEW_MODEL_DIR ?? path.join(process.cwd(), ".cache", "image-review");
const SIZE = 448;
const DOWNLOADS = 6; // 同時下載幾張圖（推論本身一次一張，CPU 已經吃滿）
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
// 存進資料庫供日後查證的標籤（判定用的＋幾個常見的性感系標籤）
const KEPT_TAGS = [...ADULT_TAGS, "nude", "topless", "underwear", "panties", "bra", "lingerie", "swimsuit", "bikini", "censored"];

function arg(name: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
}

async function download(file: string): Promise<void> {
  const target = path.join(MODEL_DIR, file);
  if (fs.existsSync(target) && fs.statSync(target).size > 0) return;
  console.log(`下載模型檔 ${file}…`);
  const res = await fetch(`${MODEL_REPO}/${file}`);
  if (!res.ok) throw new Error(`模型檔下載失敗：${file} ${res.status}`);
  fs.mkdirSync(MODEL_DIR, { recursive: true });
  fs.writeFileSync(`${target}.part`, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(`${target}.part`, target);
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

async function main() {
  const limit = Number(arg("limit") ?? 5000);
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

  const waiting = await countImageReviewQueue(db);
  console.log(`等待看圖的商品：${waiting} 件（本次最多處理 ${limit} 件）`);
  if (waiting === 0) return;

  const { session, tagIndex } = await loadModel(threads);
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const tally = { general: 0, suggestive: 0, adult: 0, gone: 0, failed: 0 };
  const started = Date.now();
  let processed = 0;
  let firstErrors = 0;
  const attempted = new Set<number>();

  while (processed < limit && Date.now() < deadline) {
    // 這次已經試過的（失敗的會留在佇列裡）不重複試
    const batch = (await retry(() => selectImageReviewQueue(db, Math.min(200, limit - processed), shard))).filter((t) => !attempted.has(t.id));
    if (batch.length === 0) break;
    for (const t of batch) attempted.add(t.id);
    let progressed = 0;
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
          progressed++;
          continue;
        }
        const output = await session.run({ [inputName]: new ort.Tensor("float32", got.input, [1, SIZE, SIZE, 3]) });
        const p = output[outputName].data as Float32Array;
        const tags: Record<string, number> = {};
        for (const [tag, index] of tagIndex) tags[tag] = p[index];
        const scores: ImageScores = { general: p[0], sensitive: p[1], questionable: p[2], explicit: p[3], tags };
        const rating = rateImage(scores);
        const kept = Object.fromEntries(
          Object.entries(tags).filter(([, v]) => v >= 0.1).map(([t, v]) => [t, Number(v.toFixed(2))]),
        );
        const stored = JSON.stringify({ r: [p[0], p[1], p[2], p[3]].map((v) => Number(v.toFixed(3))), t: kept });
        await retry(() =>
          applyImageReview(db, { id: target.id, imageUrl: target.imageUrl, imageRating: rating, scores: stored, now }),
        );
        tally[rating]++;
        progressed++;
      }
    }
    processed += batch.length;
    const done = tally.general + tally.suggestive + tally.adult + tally.gone;
    const rate = done / ((Date.now() - started) / 1000);
    console.log(
      `已看 ${done} 件（一般 ${tally.general}、性感系 ${tally.suggestive}、18+ ${tally.adult}、圖片不存在 ${tally.gone}、失敗 ${tally.failed}）｜每秒 ${rate.toFixed(1)} 件`,
    );
    // 整批都失敗（例如圖床整個連不上）：別空轉，留給下次
    if (progressed === 0) break;
  }

  const remaining = await retry(() => countImageReviewQueue(db));
  console.log(`本次結束。還在等待看圖：${remaining} 件`);
  const done = tally.general + tally.suggestive + tally.adult + tally.gone;
  if (done === 0 && tally.failed > 0) {
    console.error("本次一件都沒看成，以失敗結束。");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
