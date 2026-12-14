import { IPC } from '@shared/ipc-channels'
import type {
  BucketInfo,
  ConnectionTestResult,
  DownloadRequest,
  ObjectListResult,
  S3Connection,
  S3ConnectionInput,
  TransferSettings,
  TransferTask,
  UploadRequest,
} from '@shared/types'

export interface IpcClientError extends Error {
  code?: string
}

async function invoke<T>(channel: string, payload?: unknown): Promise<T> {
  const response = await window.api.invoke<T>(channel, payload)
  if (!response.success) {
    const error = new Error(response.error?.message ?? '请求失败') as IpcClientError
    error.code = response.error?.code
    throw error
  }
  return response.data as T
}

/** 将 IPC 错误码映射为面向用户的可读提示 */
export function describeError(error: unknown): string {
  const err = error as IpcClientError
  switch (err?.code) {
    case 'CONNECTION_ERROR':
      return `连接失败，请检查服务地址、区域与访问密钥。${err.message ?? ''}`
    case 'VALIDATION_ERROR':
      return err.message || '输入参数有误'
    case 'S3_ERROR':
      return `存储服务错误：${err.message ?? ''}`
    case 'TRANSFER_ERROR':
      return `传输失败：${err.message ?? ''}`
    case 'CANCELLED':
      return '任务已取消'
    default:
      if (typeof navigator !== 'undefined' && !navigator.onLine) return '当前网络不可用，请检查网络连接'
      return err?.message || '操作失败，请稍后重试'
  }
}

export const api = {
  connections: {
    list: (): Promise<S3Connection[]> => invoke(IPC.CONNECTION_LIST),
    save: (input: S3ConnectionInput & { id?: string }): Promise<S3Connection[]> =>
      invoke(IPC.CONNECTION_SAVE, input),
    remove: (id: string): Promise<S3Connection[]> => invoke(IPC.CONNECTION_DELETE, { id }),
    setActive: (id: string): Promise<S3Connection> => invoke(IPC.CONNECTION_SET_ACTIVE, { id }),
    getActive: (): Promise<S3Connection | null> => invoke(IPC.CONNECTION_GET_ACTIVE),
    test: (input: S3ConnectionInput): Promise<ConnectionTestResult> => invoke(IPC.CONNECTION_TEST, input),
  },
  buckets: {
    list: (connectionId: string): Promise<BucketInfo[]> => invoke(IPC.BUCKET_LIST, { connectionId }),
    create: (connectionId: string, name: string): Promise<void> =>
      invoke(IPC.BUCKET_CREATE, { connectionId, name }),
    remove: (connectionId: string, name: string): Promise<void> =>
      invoke(IPC.BUCKET_DELETE, { connectionId, name }),
  },
  objects: {
    list: (
      connectionId: string,
      bucket: string,
      prefix = '',
      continuationToken?: string
    ): Promise<ObjectListResult> =>
      invoke(IPC.OBJECT_LIST, { connectionId, bucket, prefix, continuationToken }),
    detail: (connectionId: string, bucket: string, key: string): Promise<{
      size: number
      lastModified?: string
      etag?: string
      contentType?: string
    }> => invoke(IPC.OBJECT_DETAIL, { connectionId, bucket, key }),
    collectKeys: (connectionId: string, bucket: string, prefix: string): Promise<string[]> =>
      invoke(IPC.OBJECT_COLLECT_KEYS, { connectionId, bucket, prefix }),
    remove: (connectionId: string, bucket: string, keys: string[]): Promise<void> =>
      invoke(IPC.OBJECT_DELETE, { connectionId, bucket, keys }),
    createFolder: (
      connectionId: string,
      bucket: string,
      prefix: string
    ): Promise<void> => invoke(IPC.OBJECT_CREATE_FOLDER, { connectionId, bucket, prefix }),
    rename: (
      connectionId: string,
      bucket: string,
      sourceKey: string,
      targetKey: string,
      isFolder: boolean
    ): Promise<void> =>
      invoke(IPC.OBJECT_RENAME, { connectionId, bucket, sourceKey, targetKey, isFolder }),
    pickSavePath: (defaultPath?: string, isFolder = false): Promise<string | null> =>
      invoke(IPC.OBJECT_DOWNLOAD_PICK, { defaultPath, isFolder }),
  },
  transfers: {
    upload: (request: UploadRequest): Promise<TransferTask[]> => invoke(IPC.TRANSFER_UPLOAD, request),
    download: (request: DownloadRequest): Promise<TransferTask> => invoke(IPC.TRANSFER_DOWNLOAD, request),
    list: (): Promise<TransferTask[]> => invoke(IPC.TRANSFER_LIST),
    cancel: (id: string): Promise<TransferTask> => invoke(IPC.TRANSFER_CANCEL, { id }),
    retry: (id: string): Promise<TransferTask> => invoke(IPC.TRANSFER_RETRY, { id }),
    clear: (): Promise<void> => invoke(IPC.TRANSFER_CLEAR),
  },
  settings: {
    getTransfer: (): Promise<TransferSettings> => invoke(IPC.SETTINGS_GET_TRANSFER),
    updateTransfer: (patch: Partial<TransferSettings>): Promise<TransferSettings> =>
      invoke(IPC.SETTINGS_UPDATE_TRANSFER, patch),
  },
  app: {
    getDownloadDir: (): Promise<string> => invoke(IPC.APP_GET_DOWNLOAD_DIR),
    setDownloadDir: (dir: string): Promise<string> => invoke(IPC.APP_SET_DOWNLOAD_DIR, { dir }),
    getPathForFile: (file: File): string => window.api.getPathForFile(file),
  },
  windowControls: {
    minimize: (): Promise<void> => invoke(IPC.WINDOW_MINIMIZE),
    toggleMaximize: (): Promise<boolean> => invoke(IPC.WINDOW_MAXIMIZE_TOGGLE),
    isMaximized: (): Promise<boolean> => invoke(IPC.WINDOW_IS_MAXIMIZED),
    close: (): Promise<void> => invoke(IPC.WINDOW_CLOSE),
    onMaximizedChange: (listener: (maximized: boolean) => void): (() => void) =>
      window.api.on(IPC.EVENT_WINDOW_MAXIMIZED_CHANGED, (payload) => listener(payload === true)),
  },
  onTasksChanged: (listener: (tasks: TransferTask[]) => void): (() => void) =>
    window.api.on(IPC.EVENT_TASKS_CHANGED, (payload) => listener(payload as TransferTask[])),
}
