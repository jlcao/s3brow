import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/ipc-channels'
import type { IpcResult } from '../shared/types'

/** 仅放行已注册的请求通道，渲染进程无法调用任意 IPC */
const ALLOWED_REQUEST_CHANNELS: ReadonlySet<string> = new Set([
  IPC.CONNECTION_LIST,
  IPC.CONNECTION_GET,
  IPC.CONNECTION_SAVE,
  IPC.CONNECTION_DELETE,
  IPC.CONNECTION_SET_ACTIVE,
  IPC.CONNECTION_GET_ACTIVE,
  IPC.CONNECTION_TEST,
  IPC.BUCKET_LIST,
  IPC.BUCKET_CREATE,
  IPC.BUCKET_DELETE,
  IPC.OBJECT_LIST,
  IPC.OBJECT_DELETE,
  IPC.OBJECT_RENAME,
  IPC.OBJECT_CREATE_FOLDER,
  IPC.OBJECT_DETAIL,
  IPC.OBJECT_COLLECT_KEYS,
  IPC.OBJECT_DOWNLOAD_PICK,
  IPC.TRANSFER_UPLOAD,
  IPC.TRANSFER_DOWNLOAD,
  IPC.TRANSFER_LIST,
  IPC.TRANSFER_CANCEL,
  IPC.TRANSFER_RETRY,
  IPC.TRANSFER_CLEAR,
  IPC.APP_GET_DOWNLOAD_DIR,
  IPC.APP_SET_DOWNLOAD_DIR,
  IPC.SETTINGS_GET_TRANSFER,
  IPC.SETTINGS_UPDATE_TRANSFER,
  IPC.WINDOW_MINIMIZE,
  IPC.WINDOW_MAXIMIZE_TOGGLE,
  IPC.WINDOW_IS_MAXIMIZED,
  IPC.WINDOW_CLOSE,
])

const ALLOWED_EVENT_CHANNELS: ReadonlySet<string> = new Set([
  IPC.EVENT_TASKS_CHANGED,
  IPC.EVENT_TASK_UPDATED,
  IPC.EVENT_TASK_ADDED,
  IPC.EVENT_LOG,
  IPC.EVENT_APP_STATUS,
  IPC.EVENT_WINDOW_MAXIMIZED_CHANGED,
])

const api = {
  platform: process.platform,

  invoke<T>(channel: string, payload?: unknown): Promise<IpcResult<T>> {
    if (!ALLOWED_REQUEST_CHANNELS.has(channel)) {
      return Promise.resolve({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: `禁止的 IPC 通道：${channel}` },
      })
    }
    return ipcRenderer.invoke(channel, payload) as Promise<IpcResult<T>>
  },

  /** 订阅主进程事件，返回取消订阅函数 */
  on(channel: string, listener: (payload: unknown) => void): () => void {
    if (!ALLOWED_EVENT_CHANNELS.has(channel)) return () => undefined
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown): void => listener(payload)
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  },

  /** 获取拖入文件的本地真实路径（Electron 新版本需通过 webUtils 获取） */
  getPathForFile(file: File): string {
    // Electron 28 仍提供 File.path；新版 Electron 改用 webUtils.getPathForFile
    const legacyPath = (file as File & { path?: string }).path
    if (legacyPath) return legacyPath
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const electron = require('electron') as typeof import('electron') & {
        webUtils?: { getPathForFile(file: File): string }
      }
      return electron.webUtils?.getPathForFile(file) ?? ''
    } catch {
      return ''
    }
  },
}

contextBridge.exposeInMainWorld('api', api)
