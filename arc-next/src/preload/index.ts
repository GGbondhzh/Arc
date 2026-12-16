import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("arc", { request: (method: string, input: unknown) => ipcRenderer.invoke("arc", method, input) });
