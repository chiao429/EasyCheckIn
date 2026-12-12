# EasyCheck - 活動點名系統

一個簡單易用的活動簽到點名系統，使用單一 QR Code 讓所有參加者進行簽到。

## 功能特色

- ✅ **單一 QR Code** - 所有參加者掃描同一個 QR Code
- ✅ **即時簽到** - 自動記錄簽到時間
- ✅ **管理後台** - 即時查看簽到狀況
- ✅ **多種查詢** - 全部/已到/未到名單、搜尋功能
- ✅ **匯出報表** - 支援 CSV 格式匯出
- ✅ **響應式設計** - 手機、平板、電腦都適用

## 技術架構

- **前端框架**: Next.js 14 (App Router)
- **UI 框架**: TailwindCSS + shadcn/ui
- **資料庫**: MongoDB
- **部署平台**: Google Cloud Run（Docker）
- **語言**: TypeScript

## 快速開始

### 1. 安裝依賴

```bash
npm install
```

### 2. 準備 MongoDB

資料一律存在 MongoDB（建議 MongoDB Atlas 免費方案 M0）。建立叢集與部署 Cloud Run 的完整步驟見 [CLOUD_RUN_MONGODB.md](CLOUD_RUN_MONGODB.md)。

> 原本使用 Google Sheets 當資料庫的版本保留在 `googleSheet` 分支。要把舊的 Google Sheets 資料搬進 MongoDB，使用 `scripts/sheets-to-mongo.mjs`（只讀 Google，不會改動試算表）。

### 3. 放入資料

- 從空白開始：`MONGODB_URI="mongodb+srv://..." node scripts/mongo-init.mjs`，會建立 ID 為 `mongo-year-registry` 的年度登記表。
- 從 Google Sheets 搬過來：見 CLOUD_RUN_MONGODB.md 的「複製現有 Google Sheets 資料」。

### 4. 設定環境變數

複製 `.env.example` 為 `.env.local` 並填入：

```env
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB=easycheckin
GOOGLE_YEAR_REGISTRY_SHEET_ID=mongo-year-registry   # 年度登記表 ID（沿用舊變數名稱）
ADMIN_PASSWORD=<後台密碼>
YEAR_ADMIN_PASSWORD=<年度管理密碼>
YEAR_ADMIN_SESSION_SECRET=<隨機字串>
NEXT_PUBLIC_BASE_URL=http://localhost:3000
```

年度與活動都在 `/years` 後台建立，不需要連結 Google 帳號或 Drive 資料夾。

### 5. 啟動開發伺服器

```bash
npm run dev
```

開啟瀏覽器訪問 [http://localhost:3000](http://localhost:3000)

## 使用方式

### 產生活動 QR Code

1. 啟動開發伺服器後，開啟 `http://localhost:3000`
2. 在左側「產生活動 QR Code」區塊中：
   - 從「選擇活動」下拉選單中，選擇一個在活動設定表中已建立的活動
3. 點擊「產生 QR Code」
4. 系統會自動根據該活動的設定產出：
   - 參加者簽到頁面連結：`/checkin/{eventId}?sheet={sheetId}`
   - 管理後台連結：`/admin/{eventId}?sheet={sheetId}`
   - Manager 頁面連結：`/manager/{eventId}?sheet={sheetId}`
   - 儀表板連結：`/dashboard/{eventId}?sheet={sheetId}`
   - 簽到頁面的 QR Code 圖片（可下載列印）

### 參加者簽到

1. 掃描 QR Code 進入簽到頁面
2. 輸入報名序號或姓名
3. 點擊「確認簽到」
4. 系統會自動記錄簽到時間

### 管理後台

1. 訪問 `/admin/[eventId]`
2. 輸入管理員密碼
3. 查看簽到狀況：
   - **全部名單** - 顯示所有參加者
   - **已簽到** - 只顯示已簽到的參加者
   - **未簽到** - 只顯示未簽到的參加者
   - **搜尋** - 搜尋特定參加者
4. 點擊「匯出 CSV」下載報表

## 部署到 Vercel

### 1. 推送到 GitHub

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin your-github-repo-url
git push -u origin main
```

### 2. 在 Vercel 部署

1. 前往 [Vercel](https://vercel.com/)
2. 點擊「Import Project」
3. 選擇你的 GitHub 倉庫
4. 設定環境變數（與 `.env` 相同）
5. 點擊「Deploy」

### 3. 更新環境變數

部署完成後，記得更新 `NEXT_PUBLIC_BASE_URL` 為你的 Vercel 網址：

```env
NEXT_PUBLIC_BASE_URL=https://your-app.vercel.app
```

## 專案結構

```
EasyCheck/
├── app/
│   ├── api/              # API Routes
│   │   ├── checkin/      # 簽到 API
│   │   ├── attendees/    # 查詢參加者 API
│   │   └── search/       # 搜尋 API
│   ├── checkin/[eventId]/ # 簽到頁面
│   ├── admin/[eventId]/   # 管理後台
│   ├── globals.css       # 全域樣式
│   ├── layout.tsx        # 根佈局
│   └── page.tsx          # 首頁
├── components/
│   └── ui/               # UI 元件
├── lib/
│   ├── google-sheets.ts  # Google Sheets API 整合
│   └── utils.ts          # 工具函數
├── .env.example          # 環境變數範例
├── package.json
├── tailwind.config.ts
└── README.md
```

## 常見問題

### Q: 如何設定管理後台密碼？

A: 年度設定架構的部署必須在伺服器端 `.env` 設定 `ADMIN_PASSWORD`。尚未遷移到年度設定的舊單年度部署，才會暫時從活動設定表 `資訊!A2` 讀取。請不要使用 `NEXT_PUBLIC_ADMIN_PASSWORD`，因為 `NEXT_PUBLIC_` 變數會暴露給瀏覽器。你可以自行把同一組密碼存入 Google 密碼管理員；應用程式不會讀取或寫入密碼管理員。

### Q: 可以同時舉辦多個活動嗎？

A: 可以！每個活動使用不同的 Sheet ID 和活動 ID 即可。

### Q: 簽到資料會儲存在哪裡？

A: 所有資料都儲存在 MongoDB。

### Q: 如何防止重複簽到？

A: 系統會自動檢查，如果該序號/姓名已經簽到過，會顯示錯誤訊息。

### Q: 支援多少人同時簽到？

A: 理論上沒有限制，但建議單一活動不超過 1000 人以確保最佳效能。

## 授權

MIT License

## 支援

如有問題或建議，歡迎開 Issue 或 Pull Request。

---

**專案**: EasyCheck - 活動點名系統  
**版本**: 1.0.0  
**授權**: MIT License  
**建立日期**: 2024/11/28
