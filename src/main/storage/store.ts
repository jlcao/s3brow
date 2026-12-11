import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { logger } from '../core/logger'
import type { S3Connection, TransferSettings } from '@shared/types'

interface PersistedData {
  connections: S3Connection[]
  activeConnectionId: string | null
  /** 下载保存目录（空则使用系统下载目录） */
  downloadDir: string
  /** 传输设置（为空时使用环境变量/默认值） */
  transferSettings: TransferSettings | null
}

const DEFAULT_DATA: PersistedData = {
  connections: [],
  activeConnectionId: null,
  downloadDir: '',
  transferSettings: null,
}

/**
 * 基于本地 JSON 文件的配置仓库。使用临时文件 + 原子重命名避免写入中断导致配置损坏。
 * 密钥仅落盘于 userData（受系统用户目录权限保护），绝不上报或写入日志。
 */
class JsonStore {
  private readonly filePath = join(app.getPath('userData'), 's3brow-store.json')
  private data: PersistedData

  constructor() {
    this.data = this.load()
  }

  private load(): PersistedData {
    try {
      if (!existsSync(this.filePath)) return { ...DEFAULT_DATA }
      const raw = readFileSync(this.filePath, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<PersistedData>
      return {
        connections: Array.isArray(parsed.connections) ? parsed.connections : [],
        activeConnectionId: parsed.activeConnectionId ?? null,
        downloadDir: parsed.downloadDir ?? '',
        transferSettings: parsed.transferSettings ?? null,
      }
    } catch (err) {
      logger.error('store', '读取配置失败，回退到空配置', { message: (err as Error).message })
      return { ...DEFAULT_DATA }
    }
  }

  private persist(): void {
    const dir = dirname(this.filePath)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8')
    renameSync(tmp, this.filePath)
  }

  getFilePath(): string {
    return this.filePath
  }

  getAllConnections(): S3Connection[] {
    return this.data.connections
  }

  getConnection(id: string): S3Connection | undefined {
    return this.data.connections.find((c) => c.id === id)
  }

  upsertConnection(connection: S3Connection): S3Connection[] {
    const index = this.data.connections.findIndex((c) => c.id === connection.id)
    if (index >= 0) this.data.connections[index] = connection
    else this.data.connections.push(connection)
    this.persist()
    return this.data.connections
  }

  removeConnection(id: string): S3Connection[] {
    this.data.connections = this.data.connections.filter((c) => c.id !== id)
    if (this.data.activeConnectionId === id) this.data.activeConnectionId = null
    this.persist()
    return this.data.connections
  }

  getActiveConnectionId(): string | null {
    return this.data.activeConnectionId
  }

  setActiveConnectionId(id: string | null): void {
    this.data.activeConnectionId = id
    this.persist()
  }

  getDownloadDir(): string {
    return this.data.downloadDir
  }

  setDownloadDir(dir: string): void {
    this.data.downloadDir = dir
    this.persist()
  }

  getTransferSettings(): TransferSettings | null {
    return this.data.transferSettings
  }

  setTransferSettings(settings: TransferSettings): void {
    this.data.transferSettings = settings
    this.persist()
  }
}

let instance: JsonStore | null = null

/** 懒加载单例：保证 app 完成初始化后再取 userData 路径 */
export function getStore(): JsonStore {
  if (!instance) instance = new JsonStore()
  return instance
}
