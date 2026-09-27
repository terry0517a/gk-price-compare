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

網站部署在 Render（免費方案），資料庫用 Turso（免費雲端 SQLite），
用 Basic Auth（帳號密碼）限制只有自己能看到網站內容。

**需要的環境變數**（複製 `.env.example` 為 `.env.local` 可在本機測試，
正式環境要在 Render 後台設定）：

- `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`：Turso 資料庫連線資訊，不設定的話
  本機會退回用 `data/gk.db` 本機檔案（不需要 Turso 帳號）
- `AUTH_USER` / `AUTH_PASSWORD`：Basic Auth 帳號密碼，不設定的話網站不會要求
  登入（方便本機開發，但正式環境一定要設定，否則任何人都能看到內容）

**首次部署後資料庫是空的**，需要手動觸發一次抓取：瀏覽器打開
`https://<你的網站網址>/api/scrape`（會要求輸入 Basic Auth 帳密），
之後想更新資料就再訪問一次這個網址（也可以加 `?limit=5` 只抓前 5 筆測試用）。

`render.yaml` 已經定義好 Render 的建置/啟動方式，將這個 repo 連接到 Render
即可依照它自動設定服務。
