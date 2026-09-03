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

資料存在 `data/gk.db`（SQLite，未進版本控制）。

## 開發伺服器

```bash
npm run dev
```

瀏覽 http://localhost:3000

## 測試

```bash
npm test
```
