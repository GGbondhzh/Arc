import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, ipcMain, Menu, shell, utilityProcess, type UtilityProcess } from "electron";
import { isMethod, requests, type EngineReply, type EngineRequest } from "../shared/ipc.ts";

app.setName("Arc Next");
// Tests point this at a temp directory; the app never reads the old Arc's data.
const dataDir = process.env.ARC_NEXT_DATA_DIR ?? join(app.getPath("appData"), "Arc Next");
app.setPath("userData", join(dataDir, "electron"));

let window: BrowserWindow | undefined;
let engine: UtilityProcess | undefined;
let quitting = false;
let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function startEngine(): Promise<void> {
  mkdirSync(dataDir, { recursive: true });
  const skills = app.isPackaged ? join(process.resourcesPath, "inkos-skills") : join(app.getAppPath(), "assets", "inkos-skills");
  return new Promise((resolve, reject) => {
    engine = utilityProcess.fork(join(import.meta.dirname, "engine.js"), [dataDir, skills], { serviceName: "Arc Engine", stdio: "inherit" });
    engine.on("message", (message: EngineReply | { ready: true }) => {
      if ("ready" in message) return resolve();
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.ok) waiter?.resolve(message.value);
      else waiter?.reject(new Error(message.error));
    });
    engine.once("exit", (code) => {
      engine = undefined;
      for (const { reject: fail } of pending.values()) fail(new Error("引擎已退出"));
      pending.clear();
      reject(new Error(`引擎启动失败（${code}）`));
      if (!quitting) app.exit(1);
    });
  });
}

ipcMain.handle("arc", async (event, method: unknown, input: unknown) => {
  if (event.senderFrame !== window?.webContents.mainFrame) throw new Error("拒绝来源不明的请求");
  if (!isMethod(method)) throw new Error("未知请求");
  const parsed = requests[method].input.parse(input);
  if (!engine) throw new Error("引擎未运行");
  const id = nextId++;
  const value = await new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    engine!.postMessage({ id, method, input: parsed } satisfies EngineRequest);
  });
  return requests[method].output.parse(value);
});

function openWindow() {
  window = new BrowserWindow({
    width: 1180, height: 780, minWidth: 900, minHeight: 600, titleBarStyle: "hiddenInset", backgroundColor: "#0b0d10",
    webPreferences: { preload: join(import.meta.dirname, "../preload/index.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) void shell.openExternal(url); return { action: "deny" }; });
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.on("closed", () => { window = undefined; });
  const dev = process.env.ELECTRON_RENDERER_URL;
  void (dev && !app.isPackaged ? window.loadURL(dev) : window.loadFile(join(import.meta.dirname, "../renderer/index.html")));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    quitting = true;
    if (!engine) return;
    event.preventDefault();
    const child = engine;
    const force = setTimeout(() => child.kill(), 3000);
    child.once("exit", () => { clearTimeout(force); app.quit(); });
    child.postMessage({ shutdown: true });
  });
  // Not a top-level await: Electron fires "ready" only after this module has finished loading.
  void app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" },
  ]));
  app.setAboutPanelOptions({ applicationName: "Arc Next", copyright: "AGPL-3.0-only · 写作 Skill 来自 InkOS（Narcooo）" });
  await startEngine();
  openWindow();
  }).catch((error: Error) => { console.error("[arc-next]", error.message); app.exit(1); });
}
