# GK 代理商比價網站

比較多家 GK（Garage Kit）代理商的商品價格與庫存。完整設計請見
`docs/superpowers/specs/2026-08-13-gk-price-aggregator-design.md`。

## 目前進度（MVP）

只做了一家代理商（kytoyscollection.easy.co）的抓取 + 一個列出商品的首頁，
用來驗證「抓取 → 存資料庫 → 顯示」這條路是通的。

**還沒做（下一步）：**
- 其他代理商（SCC、玩具給庫、GK叔叔、玩驛）— 其中 SCC、GK叔叔需要無頭瀏覽器
- 跨代理商商品配對（工作室 + 圖片指紋 + AI 判斷）
- Product/Variant 資料模型
- 系列彙整頁、搜尋頁、後台審核頁
- 排程自動抓取

## 開發環境需求

- Node.js 18+

## 安裝

```bash
npm install
```

## 抓取資料

```bash
npm run scrape                # 抓全部（目前約 50 筆）
npm run scrape -- --limit=5   # 只抓前 5 筆，測試用
```

本機開發預設把資料存在 `data/gk.db`（SQLite 檔案，未進版本控制）。
部署到 Render 時會改用 Turso（雲端 SQLite），見下方「部署」章節。

## 開發伺服器

```bash
npm run dev
```

瀏覽 http://localhost:3000

## 測試

```bash
npm test
```

## 部署

網站部署在 Vercel（免費 Hobby 方案，函式區域設在東京 `hnd1`，與 Turso 同區），
資料庫用 Turso（免費雲端 SQLite），用 Basic Auth（帳號密碼）限制只有自己能看到網站內容。
抓取不在網站上跑：每日抓取與全目錄回填都由 GitHub Actions 直接執行腳本寫入 Turso。

**Vercel 專案要設定的環境變數**（本機測試則複製 `.env.example` 為 `.env.local`）：

- `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`：Turso 資料庫連線資訊，不設定的話
  本機會退回用 `data/gk.db` 本機檔案（不需要 Turso 帳號）
- `AUTH_USER` / `AUTH_PASSWORD`：站台 Basic Auth 帳號密碼，不設定的話網站不會要求
  登入（方便本機開發，但正式環境一定要設定，否則任何人都能看到內容）
- `ADMIN_USER` / `ADMIN_PASSWORD`：管理後台（/admin）的第二層密碼，未設定時後台回 404
- 寄信（擇一，可不設）：`BREVO_API_KEY`＋`SENDER_EMAIL`，或 `RESEND_API_KEY`＋`RESEND_FROM`；
  通知收件人 `NOTIFY_EMAIL`
- `SITE_URL`（選填）：通知信裡的後台連結用，不設則用 Vercel 提供的正式網址

**GitHub repo 要設定的 Secrets**（Settings → Secrets and variables → Actions）：
`TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN`。兩個 workflow 都只需要這兩個。

**部署步驟**：在 Vercel 按 Add New Project → Import 這個 GitHub repo，
Framework 會自動辨識為 Next.js，貼上上面的環境變數後 Deploy 即可。
之後每次 push 到 main 都會自動重新部署。

**首次部署後資料庫是空的**，到 GitHub Actions 手動觸發一次「Daily scrape」即可；
也可以在瀏覽器打開 `https://<你的網址>/api/scrape?limit=5` 手動抓一小批測試。
