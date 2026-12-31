# GK 比價

把台灣多家 GK（Garage Kit）代理商的商品收在一起，同一件商品哪一家最便宜、哪一家還有貨，一眼看得出來。

目前收錄九家：夢迴玩物、無人島玩具、玩具給庫、玩驛 Toy Station、不二GK、GK國度、玩購、SCC玩具屋、吉Toys。

這個專案有兩條原則：**全自動**（上線後不需要人工操作）、**零花費**（只用各服務的免費方案）。

## 怎麼運作

```
各家代理商網站 ──（GitHub Actions 每天抓）──▶ Neon 資料庫 ──▶ Vercel 上的網站
```

- **網站**：Next.js，部署在 Vercel。只讀資料庫，不抓資料。
- **資料庫**：Neon（雲端 PostgreSQL）。
- **排程**：全部在 GitHub Actions 跑，直接寫進資料庫，不經過網站。

| 排程 | 做什麼 | 程式 |
|------|--------|------|
| Daily scrape | 每天抓各家最新上架的商品 | `scripts/scrape.ts` |
| Nightly catalog | 補抓還沒收錄的舊商品；輪流重抓既有商品的價格與庫存 | `scripts/backfill-catalog.ts`、`scripts/rescrape-prices.ts` |
| Image review | 新商品一律先隱藏，用開源模型看過圖、判好分級才公開；最後通知網站更新 | `scripts/review-images.ts`、`scripts/notify-site.ts` |
| Weekly backup | 每週把商品資料加密後存成該次執行的附件，保留 90 天 | `scripts/backup.ts` |

網站另有一支每天執行一次的看門狗（`/api/cron/watchdog`）：排程該跑沒跑、資料太久沒更新、資料庫用量快到免費上限時會寄信通知。
單一店家暫時抓不到不算排程失敗（只在 GitHub 的執行頁留一行警告），同一家連續 3 天都抓不成功才由看門狗寄信；
資料庫寫不進去、整理步驟失敗、或過半店家同時出問題，才會讓整支排程亮紅燈。

### 資料怎麼整理

- **價格**：各家把訂金、全款、尾款寫成不同「版本」。只有全款價會拿來比價，只標訂金的商品會明確標示（`lib/pricing.ts`）。
- **同款合併**：同一件商品在不同店的名稱寫法不同，靠工作室、作品、角色、比例與價格判斷是不是同一款（`lib/same-product.ts`）。
- **分級**：一般／性感系／18+ 三級，後兩者要先聲明年滿 18 歲才看得到。兒童外觀角色的成人向商品不收錄（`lib/rerate.ts`）。
- **搜尋**：簡體、繁體、日文漢字與各地譯名（魯夫／路飛）互通（`lib/search-normalize.ts`）。

### 對來源網站的禮貌

抓取時遵守各站的 robots.txt、表明身分（`GKPriceCompareBot`）、放慢速度，量大的補抓排在深夜。
商品頁一律連回原店家；代理商、工作室或版權方若不希望商品出現在這裡，網站的「關於」頁有下架聯絡方式。

## 本機開發

需要 Node.js 22（排程用的也是這個版本）。

```bash
npm install
npm run dev
```

打開 http://localhost:3000 。沒有設定 `DATABASE_URL` 時，資料存在 `data/pglite`（內嵌的 PostgreSQL，不需要任何帳號），
一開始是空的，先抓一小批：

```bash
npm run scrape -- --limit=5
```

測試與檢查：

```bash
npm test
npx tsc --noEmit
npm run lint
```

> 這個專案用的 Next.js 版本和常見教學差異不小（例如 `proxy.ts` 取代了 middleware）。
> 改程式前先看 `node_modules/next/dist/docs/` 裡對應的說明。

## 部署

1. 在 Neon 建一個專案，複製連線網址（打開 **Connection pooling** 的那一條）。
2. 在 Vercel 匯入這個儲存庫，設定下面的環境變數後部署。之後每次推送到 `main` 都會自動重新部署。
3. 在 GitHub 儲存庫的 **Settings → Secrets and variables → Actions** 新增 `DATABASE_URL`（同一條連線網址）。
4. 資料庫一開始是空的：到 GitHub Actions 手動執行一次 **Daily scrape**。

### 環境變數（Vercel）

| 名稱 | 用途 |
|------|------|
| `DATABASE_URL` | Neon 連線網址。必填 |
| `ADMIN_USER`、`ADMIN_PASSWORD` | 管理後台（`/admin`）的帳號密碼。沒設定時後台不存在（回 404） |
| `AUTH_USER`、`AUTH_PASSWORD` | 全站密碼。設定後整個網站都要登入才看得到；公開營運時不設 |
| `GMAIL_USER`＋`GMAIL_APP_PASSWORD`、`BREVO_API_KEY`＋`SENDER_EMAIL`、`RESEND_API_KEY`＋`RESEND_FROM` | 寄通知信用，三種擇一；不設就不寄 |
| `NOTIFY_EMAIL` | 通知信的收件人 |
| `CRON_SECRET` | 選填。設定後只有 Vercel 的排程能呼叫看門狗 |

排程通知網站更新時用的通行碼是從資料庫連線資訊算出來的，網站與排程兩邊只要用同一個資料庫就會一致，不必另外設定。

### 免費方案的限制

- **Neon**：每月運算 100 CU-小時（約等於資料庫醒著 400 小時）、容量有上限、閒置 5 分鐘自動休眠。
  計費看的是「醒著多久」，所以首頁、各分頁這些入口頁都走快取（`lib/cached-listings.ts`），
  只是進來看一眼的訪客與搜尋引擎不會把資料庫叫醒。
- **Vercel Hobby**：快取寫入與函式執行都有月額度；排程每天最多一次。
- **GitHub Actions**：公開儲存庫連續 60 天沒有任何提交時，GitHub 會自動停用排程。這是 GitHub 的規定，
  不能用程式繞過（自動保活的工具已被 GitHub 以違反服務條款下架）。被停用時看門狗會寄信，
  到儲存庫的 Actions 頁面把每支排程重新啟用即可。
- 以目前的做法，大約可以承受每天數百位訪客。超過之後要先看 Neon 後台的實際用量再決定怎麼調整。

### 備份與還原

Neon 免費方案自己只能回到 6 小時內的狀態，所以另外每週備份一次（`Weekly backup`）。

- **存什麼**：商品（含分級、審核結果、第一次收錄時間）、價格歷史、補抓進度、瀏覽次數。
- **不存什麼**：商品介紹文字（每晚的輪替更新會重新抓回來）、同款配對（會重算）、
  回報表單與任何訪客資料。
- **放在哪**：GitHub Actions 該次執行的附件，保留 90 天。儲存庫是公開的，所以檔案有加密；
  金鑰從資料庫帳密算出來，不必另外設定。
- **還原**：`scripts/restore-backup.ts`，只能倒進全新的空資料庫。解密要用「備份當時」的資料庫連線網址，
  所以換資料庫或換資料庫密碼之前，舊的那條網址要先留著。

## 維護用的程式

平常不需要執行；資料規則改了之後用來整理既有資料。會寫入的幾支都是不加 `--apply` 時只試跑、印出會改什麼。

| 程式 | 用途 |
|------|------|
| `scripts/audit.ts` | 資料體檢，只讀不寫 |
| `scripts/dedupe-listings.ts` | 合併重複收錄的商品 |
| `scripts/reprocess-listings.ts` | 用最新的規則重算價格、版本、品名 |
| `scripts/rematch.ts` | 重算同款配對 |
| `scripts/rerate.ts` | 重算分級 |
| `scripts/fix-stock-status.ts` | 修正庫存狀態 |
| `scripts/notify-site.ts --force` | 手動整理完資料後，通知網站更新快取 |
| `scripts/backup.ts --check=檔名` | 檢查一個備份檔完不完整、解不解得開 |
| `scripts/restore-backup.ts` | 把備份倒回全新的空資料庫 |
