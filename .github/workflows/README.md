# CI/CD secrets

部署服务器需要准备 `docker-compose.prod.yml` 与 `.env.production`，并在仓库 Settings → Secrets and variables → Actions 添加：

- `DEPLOY_HOST`
- `DEPLOY_USER`
- `DEPLOY_SSH_KEY`
- `DEPLOY_PATH`
- `GHCR_TOKEN`（至少有 `read:packages` 权限）

服务器上的 compose 文件中，将 `IMAGE` 设置为仓库对应的 GHCR 镜像，例如：

```env
IMAGE=ghcr.io/your-org/easycheck:latest
```

## Cloud Run

正式環境只部署到 Cloud Run（`.github/workflows/cloud-run.yml`，手動觸發），設定方式見 `CLOUD_RUN_MONGODB.md`。已不再部署到 Vercel；根目錄的 `vercel.json` 關閉了 Vercel Git 整合的自動部署。
