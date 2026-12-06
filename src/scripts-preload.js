const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("scriptViewer", {
  invoke: (action, payload = {}) =>
    ipcRenderer.invoke("scripts:command", action, payload),
  onState: (callback) =>
    ipcRenderer.on("scripts:state", (_event, state) => callback(state)),
  onFind: (callback) => ipcRenderer.on("scripts:find", () => callback()),
});
