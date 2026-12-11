import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { logger } from './logger'
import { normalizeError } from './errors'
import type { IpcResult } from '@shared/types'

export interface HandlerContext {
  event: IpcMainInvokeEvent
  requestId: string
}

type Handler<T> = (payload: unknown, ctx: HandlerContext) => Promise<T> | T

let sequence = 0

/**
 * 注册带统一包装的 IPC handler：
 * - 成功返回 { success: true, data }
 * - 失败返回 { success: false, error: { code, message } }，不抛出堆栈到渲染进程
 * - 记录请求 ID、耗时与日志
 */
export function registerIpc<T>(channel: string, handler: Handler<T>): void {
  // 防止热重载时重复注册
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, async (event, payload): Promise<IpcResult<T>> => {
    const requestId = `req-${++sequence}`
    const start = Date.now()
    try {
      const data = await handler(payload, { event, requestId })
      logger.debug('ipc', `${channel} ok`, { requestId, ms: Date.now() - start })
      return { success: true, data }
    } catch (err) {
      const normalized = normalizeError(err)
      logger.error('ipc', `${channel} failed: ${normalized.message}`, {
        requestId,
        ms: Date.now() - start,
        code: normalized.code,
      })
      return { success: false, error: normalized }
    }
  })
}

/** 主进程向渲染进程推送事件（需过滤未销毁的 webContents） */
export function sendToRenderer(event: Electron.WebContents, channel: string, payload: unknown): void {
  if (event.isDestroyed()) return
  try {
    event.send(channel, payload)
  } catch (err) {
    logger.warn('ipc', `推送事件 ${channel} 失败`, { message: (err as Error).message })
  }
}
