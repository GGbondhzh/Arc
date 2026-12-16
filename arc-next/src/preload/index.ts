import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ChangeEvent } from "../shared/ipc.ts";

contextBridge.exposeInMainWorld("arc", {
  request: (method: string, input: unknown) => ipcRenderer.invoke("arc", method, input),
  onChange: (listener: (event: ChangeEvent) => void) => {
    const handler = (_: IpcRendererEvent, event: ChangeEvent) => listener(event);
    ipcRenderer.on("arc:change", handler);
    return () => { ipcRenderer.off("arc:change", handler); };
  },
});
