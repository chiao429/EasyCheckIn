# Cloud Run + MongoDB 環境

這是與 Vercel 正式環境**分開**的第二套環境：同一份程式碼，部署到 Google Cloud Run，資料存在 MongoDB Atlas 免費方案（M0），不再受 Google Sheets 每分鐘寫入配額限制。

- 切換方式只有一個環境變數：`STORAGE_BACKEND=mongodb`。沒設定時一切照舊使用 Google Sheets，Vercel 正式環境不受影響。
- 程式裡原本的 Google Sheets 呼叫（`values.get / update / append / batchUpdate`…）在 MongoDB 模式下改由 `lib/mongo/sheets-shim.ts` 處理，報到、搜尋、年度管理等邏輯完全共用。
- 試算表 ID 在 MongoDB 裡保持不變，所以從 Google Sheets 搬過來的活動，原本的報到連結 / QR Code 換成 Cloud Run 網址後就能直接用。
- 兒童報到的寫入鎖：有設定 Upstash Redis 就用 Redis，沒有的話在 MongoDB 模式下自動改用 MongoDB 的 `locks` 集合，不需要另外準備 Redis。

## MongoDB 模式的差異

| 項目 | Google Sheets（Vercel） | MongoDB（Cloud Run） |
| --- | --- | --- |
| 寫入上限 | 約 60 次/分鐘（約每分鐘 30 戶） | M0 約 100 次操作/秒 |
| 直接打開試算表看資料 | 可以 | 不行，後台頁面顯示的「試算表連結」不會對應到真的 Google 試算表 |
| 年度「Drive 資料夾連結」 | 真的 Drive 資料夾 | 只是一個分組名稱，例如輸入 `y2027` 即可 |
| 連結 Google 帳號（年度管理） | 需要 | 不需要，可直接建立活動 |
| 匯入名單（XLSX） | 可以 | 可以 |

M0 免費方案的限制：儲存空間 512 MB、最多 500 條連線，以及每秒操作數上限。本專案每份名單幾百列，用量很小。

## 一、建立 MongoDB Atlas 免費叢集

1. 到 <https://cloud.mongodb.com> 建立帳號與專案。
2. **Create cluster → M0 (Free)**，雲端選 **Google Cloud**，區域選離台灣最近且有提供免費方案的區域（建議依序：`asia-east1` 台灣、`asia-southeast1` 新加坡、`asia-northeast1` 東京）。
3. **Database Access**：新增一個資料庫使用者（例如 `easycheckin`），權限 `Read and write to any database`，記下密碼。
4. **Network Access**：加入 `0.0.0.0/0`。Cloud Run 的對外 IP 不固定，免費方案不能用 Private Endpoint；安全性靠強密碼與 TLS（連線字串預設啟用）。
5. **Connect → Drivers** 取得連線字串：`mongodb+srv://easycheckin:<密碼>@<cluster>.mongodb.net/?retryWrites=true&w=majority`

## 二、放入資料（擇一）

需要 Node.js 20 以上，在專案目錄執行 `npm ci` 後：

**A. 複製現有 Google Sheets 資料（建議）**：只讀 Google，不會改動任何試算表。

```bash
export GOOGLE_CLIENT_EMAIL=...          # 與 Vercel 相同的服務帳號
export GOOGLE_PRIVATE_KEY="..."
export GOOGLE_YEAR_ROOT_FOLDER_ID=...   # 或 GOOGLE_YEAR_REGISTRY_SHEET_ID=...
export MONGODB_URI="mongodb+srv://..."
node scripts/sheets-to-mongo.mjs --dry-run   # 先看會複製哪些試算表
node scripts/sheets-to-mongo.mjs
```

腳本會從年度資料夾／年度登記表一路找到活動設定表、名單與操作紀錄。重跑會以 Google 上的最新內容覆蓋 MongoDB 裡的同一份試算表。公式會以「顯示的值」複製。

**B. 從空白開始**：

```bash
MONGODB_URI="mongodb+srv://..." node scripts/mongo-init.mjs
```

會建立 ID 為 `mongo-year-registry` 的年度登記表，之後在 `/years` 後台新增年度與活動。

## 三、部署到 Cloud Run

需要一個 Google Cloud 專案（已啟用計費；Cloud Run 有每月免費額度，這個用量通常在免費範圍內）與 [gcloud CLI](https://cloud.google.com/sdk/docs/install)。

```bash
gcloud config set project <PROJECT_ID>
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

# 機密放 Secret Manager
printf '%s' "mongodb+srv://..." | gcloud secrets create mongodb-uri --data-file=-
printf '%s' "<後台密碼>"        | gcloud secrets create admin-password --data-file=-
printf '%s' "<年度管理密碼>"    | gcloud secrets create year-admin-password --data-file=-
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create year-admin-session-secret --data-file=-

# 讓 Cloud Run 預設服務帳號可以讀取這些 secret
PROJECT_NUMBER=$(gcloud projects describe <PROJECT_ID> --format='value(projectNumber)')
for s in mongodb-uri admin-password year-admin-password year-admin-session-secret; do
  gcloud secrets add-iam-policy-binding $s \
    --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
    --role=roles/secretmanager.secretAccessor
done

# 第一次部署（用專案內的 Dockerfile，在 Cloud Build 上建置）
gcloud run deploy easycheckin-mongo \
  --source . \
  --region asia-east1 \
  --allow-unauthenticated \
  --memory 512Mi --cpu 1 \
  --min-instances 0 --max-instances 3 \
  --set-env-vars STORAGE_BACKEND=mongodb,MONGODB_DB=easycheckin,GOOGLE_YEAR_REGISTRY_SHEET_ID=<年度登記表 ID> \
  --set-secrets MONGODB_URI=mongodb-uri:latest,ADMIN_PASSWORD=admin-password:latest,YEAR_ADMIN_PASSWORD=year-admin-password:latest,YEAR_ADMIN_SESSION_SECRET=year-admin-session-secret:latest
```

- `<年度登記表 ID>`：用 A 方式時，填原本的登記表 ID（若原本是用 `GOOGLE_YEAR_ROOT_FOLDER_ID`，也可以改設 `GOOGLE_YEAR_ROOT_FOLDER_ID=<同一個資料夾 ID>`）；用 B 方式時填 `mongo-year-registry`。
- 部署完成後會顯示服務網址，例如 `https://easycheckin-mongo-xxxx.a.run.app`。若要讓 QR Code 產生這個網址，再加上 `--update-env-vars NEXT_PUBLIC_BASE_URL=<服務網址>` 重新部署一次（`NEXT_PUBLIC_` 變數在建置時寫入，需重新建置）。
- 活動當天若想避免冷啟動延遲，可暫時 `gcloud run services update easycheckin-mongo --region asia-east1 --min-instances 1`，結束後改回 0。
- 每個執行個體預設最多 10 條 MongoDB 連線（`MONGODB_MAX_POOL_SIZE`），`max-instances 3` 遠低於 M0 的 500 條上限。

## 四、之後更新（選用：GitHub Actions）

`.github/workflows/cloud-run.yml` 只在手動按下 **Run workflow** 時部署，沿用第一次部署設定好的環境變數與 secret。需要：

- Secret `GCP_SA_KEY`：一個服務帳號的 JSON 金鑰，角色 `Cloud Run Admin`、`Cloud Build Editor`、`Artifact Registry Writer`、`Service Account User`、`Storage Admin`。
- （選用）Variables `CLOUD_RUN_SERVICE`（預設 `easycheckin-mongo`）、`CLOUD_RUN_REGION`（預設 `asia-east1`）。

也可以直接在本機重跑 `gcloud run deploy easycheckin-mongo --source . --region asia-east1`。

## 本機測試 MongoDB 模式

```bash
docker run -d --name mongo -p 27017:27017 mongo:7
MONGODB_URI=mongodb://localhost:27017 node scripts/mongo-init.mjs
STORAGE_BACKEND=mongodb MONGODB_URI=mongodb://localhost:27017 \
GOOGLE_YEAR_REGISTRY_SHEET_ID=mongo-year-registry \
YEAR_ADMIN_PASSWORD=test YEAR_ADMIN_SESSION_SECRET=dev-secret ADMIN_PASSWORD=test npm run dev
```
