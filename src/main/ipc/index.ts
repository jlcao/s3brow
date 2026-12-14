import { BrowserWindow, dialog } from 'electron'
import { IPC } from '@shared/ipc-channels'
import type {
  CreateFolderRequest,
  DeleteRequest,
  DownloadRequest,
  RenameRequest,
  S3ConnectionInput,
  TransferSettings,
  UploadRequest,
} from '@shared/types'
import { registerIpc } from '../core/ipc'
import { ValidationError } from '../core/errors'
import { getStore } from '../storage/store'
import * as connectionService from '../services/connection.service'
import * as s3Service from '../services/s3.service'
import * as transferService from '../services/transfer.service'
import * as settingsService from '../services/settings.service'

function asRecord(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('参数格式错误')
  }
  return payload as Record<string, unknown>
}

function requireString(payload: Record<string, unknown>, key: string): string {
  const value = payload[key]
  if (typeof value !== 'string' || !value.trim()) {
    throw new ValidationError(`参数 ${key} 不能为空`)
  }
  return value
}

function registerConnectionIpc(): void {
  registerIpc(IPC.CONNECTION_LIST, () => connectionService.listConnections())
  registerIpc(IPC.CONNECTION_GET, (payload) =>
    connectionService.getConnection(requireString(asRecord(payload), 'id'))
  )
  registerIpc(IPC.CONNECTION_SAVE, (payload) =>
    connectionService.saveConnection(asRecord(payload) as unknown as S3ConnectionInput & { id?: string })
  )
  registerIpc(IPC.CONNECTION_DELETE, (payload) =>
    connectionService.deleteConnection(requireString(asRecord(payload), 'id'))
  )
  registerIpc(IPC.CONNECTION_SET_ACTIVE, (payload) =>
    connectionService.setActiveConnection(requireString(asRecord(payload), 'id'))
  )
  registerIpc(IPC.CONNECTION_GET_ACTIVE, () => connectionService.getActiveConnection())
  registerIpc(IPC.CONNECTION_TEST, (payload) =>
    connectionService.testConnection(asRecord(payload) as unknown as S3ConnectionInput)
  )
}

function registerBucketIpc(): void {
  registerIpc(IPC.BUCKET_LIST, (payload) =>
    s3Service.listBuckets(requireString(asRecord(payload), 'connectionId'))
  )
  registerIpc(IPC.BUCKET_CREATE, (payload) => {
    const data = asRecord(payload)
    return s3Service.createBucket(requireString(data, 'connectionId'), requireString(data, 'name'))
  })
  registerIpc(IPC.BUCKET_DELETE, (payload) => {
    const data = asRecord(payload)
    return s3Service.deleteBucket(requireString(data, 'connectionId'), requireString(data, 'name'))
  })
}

function registerObjectIpc(): void {
  registerIpc(IPC.OBJECT_LIST, (payload) => {
    const data = asRecord(payload)
    return s3Service.listObjects(
      requireString(data, 'connectionId'),
      requireString(data, 'bucket'),
      typeof data.prefix === 'string' ? data.prefix : '',
      typeof data.continuationToken === 'string' ? data.continuationToken : undefined
    )
  })
  registerIpc(IPC.OBJECT_DETAIL, (payload) => {
    const data = asRecord(payload)
    return s3Service.headObject(
      requireString(data, 'connectionId'),
      requireString(data, 'bucket'),
      requireString(data, 'key')
    )
  })
  registerIpc(IPC.OBJECT_DELETE, (payload) => {
    const data = asRecord(payload)
    if (!Array.isArray(data.keys) || !data.keys.every((key) => typeof key === 'string')) {
      throw new ValidationError('keys 必须是字符串数组')
    }
    return s3Service.deleteObjects(
      requireString(data, 'connectionId'),
      requireString(data, 'bucket'),
      data.keys as string[]
    )
  })
  registerIpc(IPC.OBJECT_COLLECT_KEYS, (payload) => {
    const data = asRecord(payload)
    return s3Service.collectObjectKeys(
      requireString(data, 'connectionId'),
      requireString(data, 'bucket'),
      typeof data.prefix === 'string' ? data.prefix : ''
    )
  })
  registerIpc(IPC.OBJECT_CREATE_FOLDER, (payload) => {
    const data = asRecord(payload) as unknown as CreateFolderRequest
    return s3Service.createFolder(data.connectionId, data.bucket, data.prefix)
  })
  registerIpc(IPC.OBJECT_RENAME, (payload) => {
    const data = asRecord(payload) as unknown as RenameRequest
    return s3Service.renameObject(data.connectionId, data.bucket, data.sourceKey, data.targetKey, data.isFolder)
  })

  /** 打开系统保存对话框：单文件用保存文件，文件夹用选择目录 */
  registerIpc(IPC.OBJECT_DOWNLOAD_PICK, async (payload) => {
    const data = asRecord(payload)
    const isFolder = data.isFolder === true
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? undefined
    if (isFolder) {
      const result = await dialog.showOpenDialog(parent, {
        title: '选择下载保存目录',
        properties: ['openDirectory', 'createDirectory'],
      })
      return result.canceled ? null : result.filePaths[0] ?? null
    }
    const result = await dialog.showSaveDialog(parent, {
      title: '选择下载保存位置',
      defaultPath: typeof data.defaultPath === 'string' ? data.defaultPath : undefined,
    })
    return result.canceled ? null : result.filePath ?? null
  })
}

function registerTransferIpc(): void {
  registerIpc(IPC.TRANSFER_UPLOAD, (payload) =>
    transferService.createUploadTasks(asRecord(payload) as unknown as UploadRequest)
  )
  registerIpc(IPC.TRANSFER_DOWNLOAD, (payload) =>
    transferService.createDownloadTask(asRecord(payload) as unknown as DownloadRequest)
  )
  registerIpc(IPC.TRANSFER_LIST, () => transferService.listTasks())
  registerIpc(IPC.TRANSFER_CANCEL, (payload) =>
    transferService.cancelTask(requireString(asRecord(payload), 'id'))
  )
  registerIpc(IPC.TRANSFER_RETRY, (payload) =>
    transferService.retryTask(requireString(asRecord(payload), 'id'))
  )
  registerIpc(IPC.TRANSFER_CLEAR, () => transferService.clearFinishedTasks())

  registerIpc(IPC.APP_GET_DOWNLOAD_DIR, () => getStore().getDownloadDir())
  registerIpc(IPC.APP_SET_DOWNLOAD_DIR, (payload) => {
    const dir = requireString(asRecord(payload), 'dir')
    getStore().setDownloadDir(dir)
    return dir
  })

  registerIpc(IPC.SETTINGS_GET_TRANSFER, () => settingsService.getTransferSettings())
  registerIpc(IPC.SETTINGS_UPDATE_TRANSFER, (payload) => {
    const updated = settingsService.updateTransferSettings(
      asRecord(payload) as unknown as Partial<TransferSettings>
    )
    // 并发上限变化后立即拉起可运行的排队任务
    transferService.reschedule()
    return updated
  })
}

function registerWindowIpc(): void {
  const currentWindow = (): BrowserWindow | undefined =>
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? undefined

  registerIpc(IPC.WINDOW_MINIMIZE, () => {
    currentWindow()?.minimize()
  })
  registerIpc(IPC.WINDOW_MAXIMIZE_TOGGLE, () => {
    const window = currentWindow()
    if (!window) return false
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return true
  })
  registerIpc(IPC.WINDOW_IS_MAXIMIZED, () => currentWindow()?.isMaximized() ?? false)
  registerIpc(IPC.WINDOW_CLOSE, () => {
    currentWindow()?.close()
  })
}

export function registerAllIpc(): void {
  registerConnectionIpc()
  registerBucketIpc()
  registerObjectIpc()
  registerTransferIpc()
  registerWindowIpc()
}
