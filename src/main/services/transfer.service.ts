import { randomUUID } from 'node:crypto'
import { closeSync, createReadStream, ftruncateSync, openSync, unlinkSync, writeSync } from 'node:fs'
import { Upload } from '@aws-sdk/lib-storage'
import { GetObjectCommand, HeadObjectCommand, type GetObjectCommandOutput } from '@aws-sdk/client-s3'
import type { WebContents } from 'electron'
import { Readable } from 'node:stream'
import { IPC } from '@shared/ipc-channels'
import type {
  DownloadRequest,
  TransferTask,
  UploadRequest,
} from '@shared/types'
import { getConfig } from '../config/env'
import { logger } from '../core/logger'
import {
  CancelledError,
  describeTransferError,
  isNoSpaceError,
  TransferError,
  ValidationError,
} from '../core/errors'
import { getConnection } from './connection.service'
import { createS3Client } from './s3-client'
import { getTransferSettings } from './settings.service'

type UploadFile = UploadRequest['files'][number]

interface InternalTask extends TransferTask {
  uploadFile?: UploadFile
  downloadInfo?: DownloadRequest
  bucketName: string
  prefix?: string
  abortController: AbortController | null
  uploader: Upload | null
}

function isCancelledTask(task: InternalTask): boolean {
  return task.status === 'cancelled'
}

const tasks = new Map<string, InternalTask>()
const lastSample = new Map<string, { time: number; bytes: number }>()
let webContents: WebContents | null = null
let timer: NodeJS.Timeout | null = null

/** 注入渲染进程 webContents 并启动速度采样定时器 */
export function initTransferService(contents: WebContents): void {
  webContents = contents
  if (!timer) {
    timer = setInterval(sampleSpeeds, getConfig().progressIntervalMs)
    timer.unref?.()
  }
}

function emitTasks(): void {
  if (!webContents || webContents.isDestroyed()) return
  try {
    webContents.send(IPC.EVENT_TASKS_CHANGED, toPublicTasks())
  } catch {
    // 窗口关闭时的竞态，忽略
  }
}

/**
 * 只暴露可结构化克隆的公共字段。
 * InternalTask 还持有 AbortController / Upload 等实例，直接展开会触发
 * Electron「An object could not be cloned」错误。
 */
function toPublicTask(task: InternalTask): TransferTask {
  return {
    id: task.id,
    type: task.type,
    connectionId: task.connectionId,
    connectionName: task.connectionName,
    bucket: task.bucket,
    key: task.key,
    name: task.name,
    localPath: task.localPath,
    totalBytes: task.totalBytes,
    transferredBytes: task.transferredBytes,
    speedBps: task.speedBps,
    status: task.status,
    error: task.error,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    finishedAt: task.finishedAt,
    retries: task.retries,
  }
}

function toPublicTasks(): TransferTask[] {
  return Array.from(tasks.values()).map(toPublicTask)
}

function getTaskOrThrow(id: string): InternalTask {
  const task = tasks.get(id)
  if (!task) throw new ValidationError(`任务不存在：${id}`)
  return task
}

function touchTask(task: InternalTask, patch: Partial<InternalTask> = {}): void {
  Object.assign(task, patch, { updatedAt: Date.now() } as Partial<InternalTask>)
  emitTasks()
}

/** 速度采样：用两次采样的字节差 / 时间差计算实时速率，并推送全量快照 */
function sampleSpeeds(): void {
  const now = Date.now()
  let hasRunning = false
  for (const task of tasks.values()) {
    if (task.status === 'running') {
      hasRunning = true
      const sample = lastSample.get(task.id)
      const seconds = sample ? (now - sample.time) / 1000 : 0
      const deltaBytes = sample ? Math.max(0, task.transferredBytes - sample.bytes) : 0
      task.speedBps = seconds > 0 ? Math.round(deltaBytes / seconds) : 0
      lastSample.set(task.id, { time: now, bytes: task.transferredBytes })
    } else if (task.speedBps !== 0) {
      task.speedBps = 0
      lastSample.delete(task.id)
    }
  }
  if (hasRunning) emitTasks()
}

/** 统一调度：从队列里取任务填满并行槽位 */
function schedule(): void {
  const settings = getTransferSettings()
  let runningUploads = 0
  let runningDownloads = 0
  for (const task of tasks.values()) {
    if (task.status !== 'running') continue
    if (task.type === 'upload') runningUploads += 1
    else runningDownloads += 1
  }

  for (const task of tasks.values()) {
    if (task.status !== 'queued') continue
    if (task.type === 'upload') {
      if (runningUploads >= settings.maxUploadTasks) continue
      runningUploads += 1
    } else {
      if (runningDownloads >= settings.maxDownloadTasks) continue
      runningDownloads += 1
    }
    void runTask(task)
  }
}

/** 设置变更后按新的并发上限重新调度排队任务 */
export function reschedule(): void {
  schedule()
}

async function runTask(task: InternalTask): Promise<void> {
  if (task.status !== 'queued') return
  task.status = 'running'
  task.startedAt = Date.now()
  task.error = undefined
  task.speedBps = 0
  lastSample.set(task.id, { time: Date.now(), bytes: task.transferredBytes })
  emitTasks()

  try {
    if (task.type === 'upload') await runUpload(task)
    else await runDownload(task)

    task.status = 'success'
    task.transferredBytes = task.totalBytes
    task.speedBps = 0
    task.finishedAt = Date.now()
    lastSample.delete(task.id)
    logger.info('transfer', `${task.type} 完成`, { id: task.id, name: task.name, bytes: task.totalBytes })
  } catch (err) {
    if (isCancelledTask(task)) {
      task.finishedAt = Date.now()
    } else {
      task.status = 'failed'
      task.error = describeTransferError(err)
      task.finishedAt = Date.now()
      logger.error('transfer', `${task.type} 失败`, { id: task.id, name: task.name, message: task.error })
    }
    task.speedBps = 0
    lastSample.delete(task.id)
  } finally {
    task.abortController = null
    task.uploader = null
    emitTasks()
    schedule()
  }
}

/** 分片上传：lib-storage Upload 自动 multipart，支持 abort 与进度回调 */
async function runUpload(task: InternalTask): Promise<void> {
  const file = task.uploadFile
  if (!file) throw new TransferError('上传文件信息缺失')

  const connection = getConnection(task.connectionId)
  const client = createS3Client(connection)
  const config = getConfig()
  const settings = getTransferSettings()
  const relativePath = (file.relativePath || file.name).replace(/\\/g, '/').replace(/^\/+/, '')
  const key = `${task.prefix ?? ''}${relativePath}`

  const abortController = new AbortController()
  task.abortController = abortController

  const uploader = new Upload({
    client,
    params: {
      Bucket: task.bucketName,
      Key: key,
      Body: createReadStream(file.localPath),
    },
    partSize: settings.partSizeMB * 1024 * 1024,
    queueSize: config.concurrency,
    leavePartsOnError: false,
  })
  task.uploader = uploader

  uploader.on('httpUploadProgress', (progress) => {
    if (task.status !== 'running') return
    task.transferredBytes = Math.min(progress.loaded ?? 0, task.totalBytes)
  })

  try {
    await uploader.done()
  } catch (err) {
    if (isCancelledTask(task) || abortController.signal.aborted) throw new CancelledError()
    throw new TransferError(`上传失败：${(err as Error).message}`)
  }
}

/**
 * 分片下载：先 HeadObject 获取精确大小，预分配本地文件，
 * 再用 Range 请求按分片并发下载并写入对应文件偏移，支持中断取消。
 */
async function runDownload(task: InternalTask): Promise<void> {
  const info = task.downloadInfo
  if (!info) throw new TransferError('下载信息缺失')

  const connection = getConnection(task.connectionId)
  const client = createS3Client(connection)
  const config = getConfig()
  const settings = getTransferSettings()
  const abortController = new AbortController()
  task.abortController = abortController

  const head = await client.send(new HeadObjectCommand({ Bucket: task.bucketName, Key: info.key }))
  const total = head.ContentLength ?? task.totalBytes
  task.totalBytes = total

  // 预分配文件（r+ 读写模式，复用已有文件句柄避免每分片开关）
  const fd = openSync(info.localPath, 'w+')
  try {
    ftruncateSync(fd, total)
  } catch (err) {
    closeSync(fd)
    if (isNoSpaceError(err)) {
      throw new TransferError('磁盘空间不足，无法创建本地文件，请释放磁盘空间后重试')
    }
    throw new TransferError('无法创建本地文件，请检查保存路径权限')
  }

  const partSize = settings.partSizeMB * 1024 * 1024
  const parts: Array<{ start: number; end: number }> = []
  for (let start = 0; start < total; start += partSize) {
    parts.push({ start, end: Math.min(start + partSize - 1, total - 1) })
  }
  // 空文件：无需分段，直接完成
  if (parts.length === 0) {
    closeSync(fd)
    return
  }

  let nextPart = 0
  let completedBytes = 0
  const workerCount = Math.min(config.concurrency, parts.length)

  const worker = async (): Promise<void> => {
    while (nextPart < parts.length) {
      if (abortController.signal.aborted) throw new CancelledError()
      const part = parts[nextPart++]
      let response: GetObjectCommandOutput
      try {
        response = await client.send(
          new GetObjectCommand({
            Bucket: task.bucketName,
            Key: info.key,
            Range: `bytes=${part.start}-${part.end}`,
          }),
          // AWS SDK v3 支持通过 options 传入 AbortSignal 中断在途请求
          { abortSignal: abortController.signal } as Parameters<typeof client.send>[1]
        )
      } catch (err) {
        if (abortController.signal.aborted || isCancelledTask(task)) throw new CancelledError()
        throw new TransferError(`下载分片失败：${(err as Error).message}`)
      }

      const body = response.Body as Readable
      const expected = part.end - part.start + 1
      await new Promise<void>((resolve, reject) => {
        let written = 0
        const onData = (chunk: Buffer): void => {
          if (abortController.signal.aborted || isCancelledTask(task)) {
            body.destroy()
            reject(new CancelledError())
            return
          }
          try {
            writeSync(fd, chunk, 0, chunk.length, part.start + written)
            written += chunk.length
            completedBytes += chunk.length
            task.transferredBytes = Math.min(completedBytes, total)
          } catch (err) {
            body.destroy()
            reject(err)
          }
        }
        body.on('data', onData)
        body.once('error', reject)
        body.once('end', () => {
          if (written !== expected) {
            reject(new TransferError(`分片 ${part.start}-${part.end} 数据不完整`))
          } else {
            resolve()
          }
        })
      })
    }
  }

  try {
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
  } catch (err) {
    closeSync(fd)
    if (abortController.signal.aborted || isCancelledTask(task)) {
      try {
        unlinkSync(info.localPath)
      } catch {
        // 文件可能已被用户删除，忽略
      }
      throw new CancelledError()
    }
    throw err
  } finally {
    closeSync(fd)
  }
}

/** 批量创建上传任务并自动调度 */
export function createUploadTasks(request: UploadRequest): TransferTask[] {
  if (!request.files.length) throw new ValidationError('没有待上传的文件')
  const connection = getConnection(request.connectionId)
  const prefix = request.prefix ? request.prefix.replace(/^\/+/, '').replace(/([^/])$/, '$1/') : ''
  const created: InternalTask[] = request.files.map((file) => ({
    id: randomUUID(),
    type: 'upload',
    connectionId: request.connectionId,
    connectionName: connection.name,
    bucket: request.bucket,
    bucketName: request.bucket,
    key: `${prefix}${(file.relativePath || file.name).replace(/\\/g, '/')}`,
    name: file.name,
    localPath: file.localPath,
    totalBytes: file.size,
    transferredBytes: 0,
    speedBps: 0,
    status: 'queued',
    createdAt: Date.now(),
    retries: 0,
    uploadFile: file,
    prefix,
    abortController: null,
    uploader: null,
  }))
  for (const task of created) tasks.set(task.id, task)
  emitTasks()
  schedule()
  return created.map(toPublicTask)
}

/** 创建下载任务并自动调度 */
export function createDownloadTask(request: DownloadRequest): TransferTask {
  const connection = getConnection(request.connectionId)
  const task: InternalTask = {
    id: randomUUID(),
    type: 'download',
    connectionId: request.connectionId,
    connectionName: connection.name,
    bucket: request.bucket,
    bucketName: request.bucket,
    key: request.key,
    name: request.name,
    localPath: request.localPath,
    totalBytes: request.size,
    transferredBytes: 0,
    speedBps: 0,
    status: 'queued',
    createdAt: Date.now(),
    retries: 0,
    downloadInfo: request,
    abortController: null,
    uploader: null,
  }
  tasks.set(task.id, task)
  emitTasks()
  schedule()
  return toPublicTask(task)
}

export function listTasks(): TransferTask[] {
  return toPublicTasks()
}

/** 取消任务：中断在途请求；排队中的任务直接标记取消 */
export function cancelTask(id: string): TransferTask {
  const task = getTaskOrThrow(id)
  if (['success', 'failed', 'cancelled'].includes(task.status)) return toPublicTask(task)
  task.status = 'cancelled'
  task.speedBps = 0
  task.finishedAt = Date.now()
  task.abortController?.abort()
  task.uploader?.abort()
  logger.info('transfer', '取消任务', { id, name: task.name })
  touchTask(task)
  return toPublicTask(task)
}

/** 重试失败/已取消的任务：重新入队，从头传输 */
export function retryTask(id: string): TransferTask {
  const task = getTaskOrThrow(id)
  if (!['failed', 'cancelled'].includes(task.status)) {
    throw new ValidationError('仅失败或已取消的任务可以重试')
  }
  task.status = 'queued'
  task.transferredBytes = 0
  task.speedBps = 0
  task.error = undefined
  task.finishedAt = undefined
  task.startedAt = undefined
  task.retries += 1
  touchTask(task)
  schedule()
  return toPublicTask(task)
}

/** 清理已结束的任务 */
export function clearFinishedTasks(): void {
  for (const [id, task] of tasks) {
    if (['success', 'failed', 'cancelled'].includes(task.status)) tasks.delete(id)
  }
  emitTasks()
}

/** 应用退出时取消全部在途任务 */
export function abortAllTasks(): void {
  for (const task of tasks.values()) {
    if (task.status === 'running' || task.status === 'queued') {
      task.status = 'cancelled'
      task.abortController?.abort()
      task.uploader?.abort()
    }
  }
}
