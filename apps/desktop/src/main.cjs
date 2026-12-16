// Arc desktop shell (Electron main process).
// Arc is a fork of InkOS (Narcooo), AGPL-3.0-only. See About panel and LICENSE.
"use strict";
const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const http = require("node:http");

const APP_NAME = "Arc";
app.setName(APP_NAME);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const dataRoot = path.join(app.getPath("appData"), APP_NAME);
const projectRoot = path.join(dataRoot, "project");
const logDir = path.join(app.getPath("home"), "Library", "Logs", APP_NAME);
const appDir = __dirname; // contains server/, static/, skills/

let mainWindow = null;
let server = null;
let serverPort = null;
let quitting = false;

function log(line) {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, "main.log"), `[${new Date().toISOString()}] ${line}\n`);
  } catch { /* logging must never crash the app */ }
}

/** GUI apps get a minimal PATH; recover the user's login-shell PATH plus common install dirs so `claude` is found. */
function resolveUserPath() {
  const home = app.getPath("home");
  const parts = [];
  try {
    const shellPath = process.env.SHELL || "/bin/zsh";
    const out = execFileSync(shellPath, ["-ilc", "printf '__ARC_PATH__%s__ARC_PATH__' \"$PATH\""], { encoding: "utf-8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    const m = out.match(/__ARC_PATH__(.*)__ARC_PATH__/s);
    if (m) parts.push(...m[1].split(":"));
  } catch (error) {
    log(`login-shell PATH probe failed: ${error && error.code ? error.code : "error"}`);
  }
  parts.push(path.join(home, ".local", "bin"), path.join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin");
  parts.push(...(process.env.PATH || "").split(":"));
  return [...new Set(parts.filter(Boolean))].join(":");
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function waitForServer(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get({ host: "127.0.0.1", port, path: "/api/v1/books", timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        retry();
      });
      req.on("error", retry);
      req.on("timeout", () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (Date.now() > deadline) return reject(new Error("Studio server did not become ready in time"));
      setTimeout(attempt, 300);
    };
    attempt();
  });
}

async function startServer() {
  serverPort = await freePort();
  fs.mkdirSync(logDir, { recursive: true });
  const out = fs.openSync(path.join(logDir, "studio.log"), "a");
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    PATH: resolveUserPath(),
    ARC_PROJECT_ROOT: projectRoot,
    ARC_PORT: String(serverPort),
    ARC_STATIC_DIR: path.join(appDir, "static"),
    NODE_ENV: "production",
  };
  server = spawn(process.execPath, [path.join(appDir, "server", "dist", "server.mjs")], {
    cwd: projectRoot.startsWith(dataRoot) ? dataRoot : app.getPath("home"),
    env, stdio: ["ignore", out, out],
  });
  log(`studio server pid=${server.pid} port=${serverPort}`);
  server.on("exit", (code, signal) => {
    log(`studio server exited code=${code} signal=${signal}`);
    server = null;
    if (!quitting) {
      dialog.showErrorBox("Arc", `本地 Studio 服务意外退出（code ${code}）。日志：${path.join(logDir, "studio.log")}`);
      app.quit();
    }
  });
  await waitForServer(serverPort, 60_000);
}

function stopServer() {
  return new Promise((resolve) => {
    if (!server) return resolve();
    const child = server;
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } resolve(); }, 3000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
    try { child.kill("SIGTERM"); } catch { clearTimeout(timer); resolve(); }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 940, minWidth: 980, minHeight: 640,
    title: APP_NAME,
    backgroundColor: "#0b0d10",
    titleBarStyle: "hiddenInset",
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  // Keep navigation on the local server; open anything else in the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}`)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}`)) { event.preventDefault(); shell.openExternal(url); }
  });
  mainWindow.loadURL(`http://127.0.0.1:${serverPort}/`);
  mainWindow.on("closed", () => { mainWindow = null; });
}

function buildMenu() {
  const template = [
    {
      label: APP_NAME,
      submenu: [
        { role: "about", label: "关于 Arc" },
        { type: "separator" },
        { role: "hide", label: "隐藏 Arc" },
        { role: "hideOthers", label: "隐藏其他" },
        { type: "separator" },
        { role: "quit", label: "退出 Arc" },
      ],
    },
    {
      label: "文件",
      submenu: [
        { label: "打开数据目录", click: () => shell.openPath(projectRoot) },
        { label: "打开日志目录", click: () => shell.openPath(logDir) },
        { type: "separator" },
        { role: "close", label: "关闭窗口" },
      ],
    },
    { label: "编辑", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    {
      label: "视图",
      submenu: [
        { role: "reload", label: "重新加载" },
        { role: "toggleDevTools", label: "开发者工具" },
        { type: "separator" },
        { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: app.getVersion(),
  credits: "Arc 是 InkOS（Narcooo 及贡献者）的魔改分支，以 AGPL-3.0-only 发布。\n真相文件拥有事实 · Agent 拥有推理 · 作者拥有最终决策。",
  copyright: "Based on InkOS · AGPL-3.0-only",
});

app.on("second-instance", () => {
  if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
});

app.whenReady().then(async () => {
  buildMenu();
  try {
    await startServer();
    createWindow();
  } catch (error) {
    log(`startup failed: ${error && error.message}`);
    dialog.showErrorBox("Arc", `启动本地 Studio 服务失败：${error && error.message}\n日志：${path.join(logDir, "studio.log")}`);
    quitting = true;
    await stopServer();
    app.quit();
  }
});

app.on("activate", () => { if (!mainWindow && serverPort) createWindow(); });

// Closing the last window quits the app (and the server) — no orphan processes.
app.on("window-all-closed", () => app.quit());

app.on("before-quit", (event) => {
  if (quitting) return;
  quitting = true;
  if (server) {
    event.preventDefault();
    stopServer().then(() => app.quit());
  }
});

process.on("exit", () => { if (server) { try { server.kill("SIGKILL"); } catch { /* ignore */ } } });
