// The only door between the screens and the rest of the app: named requests and updates.
import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("wolf", {
  host: "desktop",
  call: (name: string, ...args: any[]) => ipcRenderer.invoke("wolf", name, ...args),
  on: (channel: string, listener: (payload: any) => void) => {
    const wrapped = (_event: unknown, payload: any) => listener(payload);
    ipcRenderer.on(`wolf:${channel}`, wrapped);
    return () => ipcRenderer.removeListener(`wolf:${channel}`, wrapped);
  },
  /** Dropped or pasted files: their own path when they have one, else saved by the app. */
  upload: async (files: File[]) => {
    const out: string[] = [];
    for (const file of files) {
      const own = webUtils.getPathForFile(file);
      if (own) out.push(own);
      else {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        out.push(await ipcRenderer.invoke("wolf", "files.save", file.name, btoa(binary)));
      }
    }
    return out;
  },
  fileURL: (p: string) => "file://" + encodeURI(p),
});
