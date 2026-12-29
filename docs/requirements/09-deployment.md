# 9. 部署与发布

1. 本地/CI 构建：`npm run build`（`tsc --noEmit && vite build`）→ `dotnet publish`（Release，linux-x64）；
2. `deploy/deploy.sh` 打包生成 release 清单（`release_manifest.json`），`scp` 上传归档与 `install-server.sh` / `stage-release.sh` / `agent-pilot.service` 到服务器 `/tmp`；
3. 远端 `stage-release.sh` 解包到 `/opt/agent-pilot/releases/<releaseId>`，按文件清单与上一版本逐文件校验，未变文件硬链接复用（AP-249 增量发布）；
4. 切换 `current` 软链并重启 `agent-pilot.service`；远端 `curl http://127.0.0.1:<port>/api/health` 返回 `{"status":"ok"}`；
5. 登记 Release 日志：`POST /api/release-logs`（项目名、releaseId、包大小、起止时间、不可用毫秒）；
6. 纯文档改动（如 `docs/*.md`）无需部署，合并 main 即可。
