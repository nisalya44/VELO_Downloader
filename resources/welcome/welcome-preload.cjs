const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('veloWelcome', {
  saveGuide: () => ipcRenderer.invoke('velo-welcome:save-guide'),
  close: () => ipcRenderer.send('velo-welcome:close')
})
