/**
 * 主进程与渲染进程共享的领域类型定义。
 * 注意：本文件不得引入任何 Electron / Node 专属模块。
 */

/** 单个 S3 连接配置（密钥在保存前由渲染进程传入，仅落盘于本地 userData） */
export interface S3Connection {
  id: string
  /** 便于识别的名称，如「生产环境 MinIO」 */
  name: string
  /** 服务地址，如 http://10.0.0.5:9000，留空则使用 AWS 默认 */
  endpoint?: string
  /** 区域，留空时按 us-east-1 处理 */
  region: string
  accessKeyId: string
  secretAccessKey: string
  /** MinIO / Ceph 等非 AWS 存储通常需要 true（path-style 寻址） */
  forcePathStyle: boolean
  /** 是否使用 HTTPS，默认由 endpoint 协议推断 */
  useHttps?: boolean
  /**
   * 兼容签名：部分私有化/旧版 S3 网关不认 SDK 私有签名头，
   * 开启后签名只覆盖 host / x-amz-date / x-amz-content-sha256。
   */
  compatSigning?: boolean
  /** 签名版本，默认 V4；仅支持 SigV2 的旧网关可设为 v2 */
  signatureVersion?: 'v4' | 'v2'
  /** 会话令牌（临时凭证场景） */
  sessionToken?: string
  createdAt: number
  updatedAt: number
}

/** 创建/更新连接时的输入（不含时间戳与 id 生成） */
export type S3ConnectionInput = Omit<S3Connection, 'id' | 'createdAt' | 'updatedAt'>

/** 连接连通性测试结果 */
export interface ConnectionTestResult {
  ok: boolean
  message: string
  buckets?: number
  latencyMs?: number
  /** 测试过程中自动切换了签名方式时回传，前端据此同步表单 */
  appliedCompatSigning?: boolean
  /** 测试过程中自动切换了签名版本（v4/v2）时回传 */
  appliedSignatureVersion?: 'v4' | 'v2'
  /** 测试过程中自动切换到可用 Region 时回传 */
  appliedRegion?: string
}

/** 存储桶简要信息 */
export interface BucketInfo {
  name: string
  creationDate?: string
  region?: string
}

/** 文件/文件夹统一条目 */
export interface ObjectEntry {
  /** 完整对象键 */
  key: string
  /** 展示用名称（不含前缀） */
  name: string
  type: 'file' | 'folder'
  size: number
  lastModified?: string
  etag?: string
}

/** 对象列表查询结果 */
export interface ObjectListResult {
  entries: ObjectEntry[]
  /** 当前路径（文件夹前缀） */
  prefix: string
  isTruncated: boolean
  nextContinuationToken?: string
}

/** 传输方向 */
export type TransferType = 'upload' | 'download'

/** 任务状态机 */
export type TransferStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'success'
  | 'failed'
  | 'cancelled'

/** 传输相关设置（持久化到本地配置，运行时生效） */
export interface TransferSettings {
  /** 分片大小（MB），5-512 */
  partSizeMB: number
  /** 同时上传的任务数，1-10 */
  maxUploadTasks: number
  /** 同时下载的任务数，1-10 */
  maxDownloadTasks: number
}

/** 单个传输任务（用于 UI 展示与事件推送） */
export interface TransferTask {
  id: string
  type: TransferType
  connectionId: string
  connectionName: string
  bucket: string
  /** 目标对象键（上传）或源对象键（下载） */
  key: string
  /** 展示名 */
  name: string
  /** 本地完整路径（上传源 / 下载目标） */
  localPath: string
  totalBytes: number
  transferredBytes: number
  /** 实时字节/秒 */
  speedBps: number
  status: TransferStatus
  error?: string
  createdAt: number
  startedAt?: number
  finishedAt?: number
  /** 已重试次数 */
  retries: number
}

/** 创建上传任务请求（支持批量，每个文件一个任务） */
export interface UploadRequest {
  connectionId: string
  bucket: string
  /** 目标文件夹前缀，末尾带 / 或空串 */
  prefix: string
  files: Array<{
    localPath: string
    /** 相对路径，用于构造对象键；为空则取文件名 */
    relativePath: string
    size: number
    name: string
  }>
}

/** 创建下载任务请求 */
export interface DownloadRequest {
  connectionId: string
  bucket: string
  key: string
  /** 本地保存完整路径 */
  localPath: string
  size: number
  name: string
}

/** 新建文件夹请求 */
export interface CreateFolderRequest {
  connectionId: string
  bucket: string
  /** 完整文件夹前缀，末尾需带 / */
  prefix: string
}

/** 重命名请求（复制对象 + 删除源对象，文件夹递归处理） */
export interface RenameRequest {
  connectionId: string
  bucket: string
  sourceKey: string
  targetKey: string
  isFolder: boolean
}

/** 删除请求（批量） */
export interface DeleteRequest {
  connectionId: string
  bucket: string
  keys: string[]
}

/** 通用 IPC 响应包装 */
export interface IpcResult<T = unknown> {
  success: boolean
  data?: T
  error?: {
    code: string
    message: string
    details?: unknown
  }
}

/** 结构化错误信息码 */
export type ErrorCode =
  | 'CONFIG_ERROR'
  | 'VALIDATION_ERROR'
  | 'CONNECTION_ERROR'
  | 'S3_ERROR'
  | 'TRANSFER_ERROR'
  | 'CANCELLED'
  | 'UNKNOWN_ERROR'
