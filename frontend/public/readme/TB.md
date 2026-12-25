# 坦克大战（TANKBATTLE-1）

使用**原生 JavaScript**（HTML + CSS + Canvas 2D + Web Audio，零第三方依赖）实现的经典坦克大战小游戏，界面参照 TANKBATTLE-1 附图。

## 运行

直接用浏览器打开 `index.html`，或启动任意静态服务器：

```bash
python -m http.server 8084
```

线上地址：`http://agentpilot.ink:8084`

## 操作

- 开始菜单：`Enter`（或点击「开始游戏」按钮）开始，仅单人模式；开始前可勾选「老家初始不锈钢」让基地围墙初始即为钢板
- 方向键：`↑` / `↓` / `←` / `→` 移动
- `Space`（空格）：发子弹
- `P` 暂停 / 继续，`M` 音效开关
- 移动端提供触屏方向键与射击按钮

## 玩法

- 保护底部带星标的基地，消灭每关 45 辆敌军坦克
- 砖墙一发子弹即可击碎整块（32×32），钢板需升级火力或破钢墙工具击穿，水域阻挡坦克、树林可隐蔽
- 击毁敌军或定时刷新道具（共 19 种，右侧 HUD 常驻道具效果图鉴，**每次拾取即弹出名称与效果说明并带实时倒计时**）：★ 升级火力、⚒ 破钢墙（限时）、**⚡ 狂暴（15 秒无敌 + 移动加速 + 与正常模式相同的一颗一颗等间距离散子弹，仅开火间隔 18→6 帧更快 + 破钢板）**、**≈ 过河（15 秒可穿越水域）**、⛨ 护盾、⏱ 冻结敌军、† 加固基地、♥ 加命、✸ 清屏、❖ 双管齐发、⚙ 快速装填、◈ 敌军减速、♻ 基地修复、**☁ 穿墙（15 秒可穿越砖墙/钢板/水域）**、**▣ 基地钢化（老家周围砖墙全部变钢板）**、**➤ 追踪导弹（15 秒内发射自动锁定最近敌方坦克的导弹）**、**☄ 穿墙子弹（15 秒内子弹穿透砖墙与钢板继续飞行）**、**⟿ 穿甲穿透弹（15 秒内子弹摧毁砖墙与钢板后不消失并连续穿透）**、**≣ 连破弹（15 秒内子弹沿飞行方向逐块击毁墙体且继续飞行）**
- 地图在 20×20 基础上长宽再 +50% 至 30×30，**程序化随机生成无限关卡**，每局每关布局各不相同且无限递增，延续「钢/砖/河流/草丛每种 ≤20%、四类合计 60%~80%」地形占比与出生点连通性约束；玩家移动速度与子弹速度均比敌人最快基准快 30%（2.405 vs 1.85、5.98 vs 4.6）；每关 45 辆敌军（最多 9 辆同时在场），敌军采用 A* 寻路 + 追击/瞄准射击 AI，通关后自动进入下一关
- 画布采用 2× 高分辨率渲染（1920×1920 像素），页面游戏窗口 960×960（较原 640px 长宽 +50%，随视口等比自适应居中），HUD 实时显示增益倒计时与右侧道具效果说明

## 部署到腾讯云 Linux 主机

与 `D:\repos\quant`、`D://repos//agent-pilot`、`D:\repos\sso` 一样，本服务部署在腾讯云主机 `agentpilot.ink`（SSH 密钥登录，systemd 服务 `tankbattle.service`，静态文件目录 `/opt/tankbattle/current`）。

Windows PowerShell：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\deploy\deploy.ps1
```

Git Bash / CI 非交互部署：

```bash
bash ./deploy/deploy.sh
```

`deploy.sh` 支持 `DEPLOY_SERVER`、`DEPLOY_USER`、`DEPLOY_SSH_PORT`、`DEPLOY_HTTP_PORT` 覆盖默认值；`deploy.ps1` 支持 `-Server` / `-User` / `-SshPort` / `-HttpPort` 参数。部署后检查 `http://agentpilot.ink:8084/api/health` 返回 `{"status":"ok"}`。

请在腾讯云安全组中允许公网入站 TCP 8084（与其他项目端口 8080/8081/8082/8083 一致）。

## 项目约定

- [instruction.md](./instruction.md)：AI 助手指令索引（参照 QUANT 项目）
- [instruction-testing.md](./instruction-testing.md)：自动 UI 测试与 test evidence 要求
- 自测：`npm run test:e2e`（Chrome CDP，零 npm 依赖）
