import type { ErrorCode, IpcResult } from '@shared/types'

/** 所有业务异常的基类：携带稳定的错误码，便于前端做错误映射 */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown
  ) {
    super(message)
    this.name = new.target.name
    Error.captureStackTrace?.(this, new.target)
  }
}

export class ConfigError extends AppError {
  constructor(message: string, details?: unknown) {
    super('CONFIG_ERROR', message, details)
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super('VALIDATION_ERROR', message, details)
  }
}

export class ConnectionError extends AppError {
  constructor(message: string, details?: unknown) {
    super('CONNECTION_ERROR', message, details)
  }
}

export class S3Error extends AppError {
  constructor(message: string, details?: unknown) {
    super('S3_ERROR', message, details)
  }
}

export class TransferError extends AppError {
  constructor(message: string, details?: unknown) {
    super('TRANSFER_ERROR', message, details)
  }
}

export class CancelledError extends AppError {
  constructor(message = '任务已取消') {
    super('CANCELLED', message)
  }
}

/** 将任意异常规范化为可安全返回给前端的结构（绝不泄露堆栈） */
export function normalizeError(err: unknown): NonNullable<IpcResult['error']> {
  if (err instanceof AppError) {
    return { code: err.code, message: err.message, details: err.details }
  }
  if (err instanceof Error) {
    // AWS SDK 错误：提取可读的 name / message，过滤掉内部请求信息
    const awsName = (err as { name?: string }).name
    const awsCode = (err as { Code?: string; code?: string }).Code ?? (err as { code?: string }).code
    const code = awsCode ?? awsName
    const message = code ? `${code}: ${err.message}` : err.message || '未知错误'
    return { code: 'S3_ERROR', message }
  }
  return { code: 'UNKNOWN_ERROR', message: typeof err === 'string' ? err : '发生未知错误' }
}
