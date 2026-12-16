"use strict";
/** Context-isolated bridge for the desktop shell (key management only). */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("geminiDesktop", {
  keyStatus: () => ipcRenderer.invoke("desktop:keyStatus"),
  saveKey: (key) => ipcRenderer.invoke("desktop:saveKey", key),
  clearKey: () => ipcRenderer.invoke("desktop:clearKey"),
});
