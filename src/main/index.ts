import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
import { initConfig } from './config/env'
import { logger } from './core/logger'
import { registerAllIpc } from './ipc'
import { abortAllTasks, initTransferService } from './services/transfer.service'

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1040,
    minHeight: 680,
    title: 'S3Brow · 对象存储管理',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  })

  // 传输进度事件需要向窗口推送
  initTransferService(mainWindow.webContents)

  mainWindow.once('ready-to-show', () => mainWindow?.show())

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // 外部链接交给系统浏览器打开，禁止在应用内跳转
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function bootstrap(): void {
  try {
    const config = initConfig()
    logger.configure(config.logLevel, config.logToFile, join(app.getPath('userData'), 's3brow.log'))
  } catch (err) {
    // 配置错误必须快速失败
    console.error('[S3Brow] 配置初始化失败：', (err as Error).message)
    app.quit()
    return
  }

  app.whenReady().then(() => {
    registerAllIpc()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  abortAllTasks()
})

bootstrap()
