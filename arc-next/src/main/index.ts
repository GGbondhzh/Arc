import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, shell, safeStorage, utilityProcess, type UtilityProcess } from "electron";
import { isMethod, requests, type ArcFailure, type EngineMessage, type EngineRequest, type Input, type KeyMessage, type KeyStatus, type Method, type Result } from "../shared/ipc.ts";
import { KeyStore } from "./keys.ts";

app.setName("Arc Next");
// Tests point this at a temp directory; the app never reads the old Arc's data.
const dataDir = process.env.ARC_NEXT_DATA_DIR ?? join(app.getPath("appData"), "Arc Next");
app.setPath("userData", join(dataDir, "electron"));

let window: BrowserWindow | undefined;
let engine: UtilityProcess | undefined;
let quitting = false;
let nextId = 1;
const pending = new Map<number, (result: Result<unknown>) => void>();
const failure = (code: ArcFailure["code"], message: string, details?: Record<string, unknown>): Result<never> => ({ ok: false, error: { code, message, ...(details ? { details } : {}) } });

// ARC_NEXT_KEY_FILE lets a trial in its own data directory use the keys the author saved in the app.
const keys = new KeyStore(process.env.ARC_NEXT_KEY_FILE ?? join(dataDir, "api-keys.json"), {
  available: () => safeStorage.isAsyncEncryptionAvailable(), encrypt: (text) => safeStorage.encryptStringAsync(text),
  decrypt: async (data) => (await safeStorage.decryptStringAsync(data)).result,
});
const tellEngine = (message: KeyMessage) => { engine?.postMessage(message); };
/** Answered here, so that a new key never travels through the engine. */
async function keyRequest(method: Method, input: unknown): Promise<Result<KeyStatus>> {
  try {
    if (method === "keys.status") return { ok: true, value: keys.status() };
    const i = input as Input<"keys.set">, value = method === "keys.set" ? await keys.set(i.provider, i.key) : keys.remove(i.provider);
    tellEngine({ keys: value });
    window?.webContents.send("arc:change", { topic: "keys" });
    return { ok: true, value };
  } catch (error) { return failure("KEY_STORE", (error as Error).message); }
}

/** Opened from Finder an app gets a bare PATH, and claude and agy live outside it. Ask the login shell once. */
function useShellPath(): void {
  const home = app.getPath("home"), extra = [join(home, ".local", "bin"), join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin"];
  let own = "";
  try { own = /__ARC__(.*)__ARC__/s.exec(execFileSync(process.env.SHELL ?? "/bin/zsh", ["-ilc", 'printf "__ARC__%s__ARC__" "$PATH"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }))?.[1] ?? ""; } catch { /* the usual places still work */ }
  process.env.PATH = [...new Set([...own.split(":"), ...extra, ...(process.env.PATH ?? "").split(":")].filter(Boolean))].join(":");
}

function startEngine(): Promise<void> {
  mkdirSync(dataDir, { recursive: true });
  const skills = app.isPackaged ? join(process.resourcesPath, "inkos-skills") : join(app.getAppPath(), "assets", "inkos-skills");
  return new Promise((resolve, reject) => {
    engine = utilityProcess.fork(join(import.meta.dirname, "engine.js"), [dataDir, skills], { serviceName: "Arc Engine", stdio: "inherit" });
    engine.on("message", (message: EngineMessage) => {
      if ("ready" in message) { tellEngine({ keys: keys.status() }); return resolve(); }
      if ("keyRequest" in message) {
        const keyReply = message.keyRequest;
        void keys.get(message.provider).then((key) => tellEngine({ keyReply, key }), (error: Error) => tellEngine({ keyReply, key: null, error: error.message }));
        return;
      }
      if ("event" in message) { window?.webContents.send("arc:change", message.event); return; }
      const { id, ...result } = message;
      pending.get(id)?.(result);
      pending.delete(id);
    });
    engine.once("exit", (code) => {
      engine = undefined;
      for (const settle of pending.values()) settle(failure("ENGINE_RESTARTED", "引擎中途停止，结果未知，请重新加载后再决定"));
      pending.clear();
      reject(new Error(`引擎启动失败（${code}）`));
      if (!quitting && window) void recover();
    });
  });
}

/** Confirm and undo are single transactions, so after a crash the engine can simply start again. */
const crashes: number[] = [];
async function recover() {
  crashes.push(Date.now());
  if (crashes.filter((t) => Date.now() - t < 60_000).length <= 3) {
    try { await startEngine(); window?.webContents.send("arc:change", { topic: "engine" }); return; } catch (error) { console.error("[arc-next]", (error as Error).message); }
  }
  dialog.showErrorBox("Arc Next", "引擎反复停止，应用将退出。已确认的内容都已保存。");
  app.exit(1);
}

ipcMain.handle("arc", async (event, method: unknown, input: unknown): Promise<Result<unknown>> => {
  if (event.senderFrame !== window?.webContents.mainFrame || !isMethod(method)) return failure("INVALID", "未知请求");
  const parsed = requests[method].input.safeParse(input);
  if (!parsed.success) return failure("INVALID", "输入不合格", { problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
  if (method === "keys.status" || method === "keys.set" || method === "keys.remove") return keyRequest(method, parsed.data);
  if (!engine) return failure("ENGINE_RESTARTED", "引擎未运行");
  const id = nextId++;
  const result = await new Promise<Result<unknown>>((resolve) => {
    pending.set(id, resolve);
    engine!.postMessage({ id, method, input: parsed.data } satisfies EngineRequest);
  });
  return result;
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

if (!process.env.ARC_NEXT_DATA_DIR && !app.requestSingleInstanceLock()) app.quit();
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
  if (app.isPackaged) useShellPath();
  await startEngine();
  openWindow();
  }).catch((error: Error) => { console.error("[arc-next]", error.message); app.exit(1); });
}
