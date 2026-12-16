# Arc Studio 打包成 Mac App

> 方案：**Electron**（electron 45.5.0，自带 Node 24.22.3）。本机是 arm64，没有 Rust，Tauri 需要 Rust 加 Node sidecar；Studio 本身就是 Node/Hono 服务加已构建的前端，Electron 用 `ELECTRON_RUN_AS_NODE` 把服务作为子进程跑起来最直接。
> Arc 是 InkOS（Narcooo）的魔改分支，AGPL-3.0-only。App 的 “关于 Arc” 面板、Studio 侧边栏和 `Contents/Resources/app/LICENSE` 都保留了上游署名和许可证。

## 构建
```bash
cd ~/Arc
npx -y pnpm@9 install --frozen-lockfile && npx -y pnpm@9 build      # 构建 core / studio（含前端）
cd apps/desktop
npm install                       # electron / @electron/packager / esbuild
node node_modules/electron/install.js   # 这个 npm 版本默认不跑依赖的安装脚本，需要手动下载 Electron 二进制
node node_modules/esbuild/install.js
node scripts/icon.mjs             # 可选：assets/icon.svg → assets/icon.icns（需要 Chrome + studio 里的 @playwright/test）
node scripts/package.mjs          # 打包服务 → .app → ad-hoc 签名 → .dmg
```
产物（`release/` 已加入 gitignore）：
- `release/Arc-darwin-arm64/Arc.app`（302M）
- `release/Arc-0.1.0-arm64.dmg`（144M）

## 组成
| 部分 | 位置 | 说明 |
|---|---|---|
| 主进程 | `apps/desktop/src/main.cjs` | 单实例；随机空闲端口，只绑 127.0.0.1；探测登录 shell 的 PATH 并补上常见目录（`~/.local/bin`、`/opt/homebrew/bin` 等），让 GUI App 也能找到 `claude`；健康检查后才开窗口；最后一个窗口关闭即退出；退出时对服务发 SIGTERM，3 秒后 SIGKILL；菜单：关于 / 退出、打开数据目录 / 打开日志目录、重新加载 / 开发者工具；外部链接用系统浏览器打开 |
| 服务入口 | `apps/desktop/src/server-entry.mjs` → esbuild 打包成 `app/server/dist/server.mjs`（13M） | 首次启动生成演示书（脚本化模型，不消耗额度），并写入 `.inkos/arc-model.json` = `{backend:"claude-cli", model:"opus", effort:"medium"}`，然后调用 `startStudioServer` |
| 静态前端 | `app/static`（studio 构建产物） | |
| 内置 skills | `app/skills` | core 用 `new URL("../../skills", import.meta.url)` 定位，所以 bundle 放在 `app/server/dist/` 下 |
| 原生依赖 | `app/node_modules/sharp` + `@img/sharp-darwin-arm64` | 只在生成封面图时按需加载 |
| 图标 | `apps/desktop/assets/icon.svg` → `icon.icns` | 用 ArcLogo 几何做的占位图标（不是 Electron 默认图标），等设计素材到位后替换 svg 并重跑 `icon.mjs` |

## 运行时路径
- 项目数据：`~/Library/Application Support/Arc/project`（首次启动自动创建；已存在就不会重新生成演示书）
- 日志：`~/Library/Logs/Arc/main.log`、`studio.log`
- 模型后端：默认 claude-cli（使用本机已登录的 `claude`，走套餐额度）。改成 API Key 方式：把 `.inkos/arc-model.json` 的 backend 改成 `"api"`，再到「模型配置」里配置服务商

## 首次打开（没有 Apple 开发者证书，ad-hoc 签名）
- 本机构建的 App 不带隔离标记，可以直接双击打开（实测可以）。
- 如果是从网上下载或拷贝过来的 dmg / App（带隔离标记），Gatekeeper 会提示 “无法验证开发者”。处理方法：在 Finder 里**右键 → 打开**，然后在弹窗里再点 “打开”；或者到「系统设置 → 隐私与安全性」底部点 “仍要打开”。
- `spctl --assess` 会拒绝 ad-hoc 签名，这是预期结果。

## 验收记录（2026-12-16，实测）
- `open release/Arc-darwin-arm64/Arc.app`（第一次启动，数据目录原本不存在）：服务 pid 48285，只监听 `127.0.0.1:59291`；生成演示书（3 章，r3）并写入 arc-model.json；`/api/v1/books` 200；`/api/v1/arc/model/status` 返回 `{backend:"claude-cli", ready:true, cli:{found:true, version:"2.1.333 (Claude Code)"}}`。也就是说，从 GUI 环境启动时 PATH 探测能找到 claude，写章通道可以一直通到模型调用之前（探测不消耗额度）
- 退出（`osascript … quit`）：服务收到 SIGTERM 后退出；剩余 Arc 进程 0；端口监听 0
- 第二次启动（带 `--remote-debugging-port` 用于截图）：没有重新生成演示书；窗口内容截图 `docs/arc/screenshots/arc-app.png`（工作台真数据、“SSE 实时同步” 徽标、Arc 写章入口）；退出后剩余进程 0
- 桌面副本 `~/Desktop/AI Agent 学习/Arc.app`：双击启动后 books 200，退出后剩余进程 0。注意桌面目录由文件提供程序管理，会给 App 加上 FinderInfo 等扩展属性，导致 `codesign --verify --strict` 不通过，但非严格校验通过，也能正常启动
- 全仓回归：typecheck 通过；test：core 151 / 872，studio 56 / 361，cli 24 / 88；arc:eval 13/13

## 限制
- 只打包了 arm64（没有做 x64 / universal）；没有 Developer ID 签名和公证；没有自动更新。
- 没有在 App 里真跑一章（为了控制额度）。验证只到 `claude --version` 可达；真实调用已在阶段 P 用同一个 CLI 后端实测过（`SMOKE_CLAUDE_CLI.md`）。登录状态只有在第一次真实调用时才能确认。
- 截图拿的是窗口内的渲染内容（CDP），不包括系统标题栏和红黄绿按钮，因为当前会话没有屏幕录制权限。`titleBarStyle: hiddenInset` 下红绿灯按钮和侧边栏顶部是否重叠，没有做视觉核对。
- 服务启动日志里有上游依赖的 `punycode` 弃用警告，不影响功能。
- App 体积 302M（Electron 框架约 250M+，服务 bundle 13M，前端 16M）。

## 重新打包记录（2026-12-16，合并 agy b51856eb 横幅修复、bca20877 图标素材之后）
- 横幅已修复：重新打包的 App 启动后显示 “套餐模型已就绪 · claude-cli · opus (medium) · 已检测到本地 CLI（2.1.333）”，不再出现 “尚未配置 AI 模型服务”（实测，截图 `docs/arc/screenshots/arc-app.png` 已更新）
- 服务只监听 127.0.0.1；退出后剩余 Arc 进程 0，端口监听 0
- 图标：agy 的素材已入库到 `docs/arc/app-icon/`（svg / png / icns）；App 按要求**继续使用** `apps/desktop/assets/icon.icns`。如果要改用 agy 的图标，把 `docs/arc/app-icon/arc.icns` 复制到 `apps/desktop/assets/icon.icns` 再重跑 `package.mjs`
- 产物体积不变：Arc.app 302M，dmg 144M，ad-hoc 签名；桌面副本已更新
- 回归：typecheck 通过；test：core 151 / 872，studio 56 / 362，cli 24 / 88
