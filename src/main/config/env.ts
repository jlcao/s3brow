import { ConfigError } from '../core/errors'
import type { LogLevel } from '../core/logger'

export interface AppConfig {
  /** 分片字节数（上传 multipart 单片 / 下载 Range 分段） */
  partSize: number
  /** 传输并发数 */
  concurrency: number
  /** 进度事件推送间隔（毫秒） */
  progressIntervalMs: number
  logLevel: LogLevel
  logToFile: boolean
}

function readNumber(name: string, defaultValue: number, min: number, max: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return defaultValue
  const value = Number(raw)
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new ConfigError(`环境变量 ${name} 必须是 ${min} 到 ${max} 之间的数字，当前值：${raw}`)
  }
  return value
}

function readLogLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL ?? 'info').toLowerCase()
  const allowed: LogLevel[] = ['debug', 'info', 'warn', 'error']
  if (!allowed.includes(raw as LogLevel)) {
    throw new ConfigError(`环境变量 LOG_LEVEL 必须是 ${allowed.join(' / ')}，当前值：${raw}`)
  }
  return raw as LogLevel
}

/** 启动时集中读取并校验配置，失败快速退出 */
export function loadConfig(): AppConfig {
  const partSizeMB = readNumber('S3_PART_SIZE_MB', 8, 5, 512)
  const config: AppConfig = {
    partSize: partSizeMB * 1024 * 1024,
    concurrency: readNumber('S3_CONCURRENCY', 4, 1, 16),
    progressIntervalMs: readNumber('TRANSFER_PROGRESS_INTERVAL_MS', 200, 50, 5000),
    logLevel: readLogLevel(),
    logToFile: (process.env.LOG_TO_FILE ?? 'false').toLowerCase() === 'true',
  }
  return config
}

/** 全局配置实例，在 index.ts 启动时通过 initConfig 注入 */
let currentConfig: AppConfig | null = null

export function initConfig(): AppConfig {
  currentConfig = loadConfig()
  return currentConfig
}

export function getConfig(): AppConfig {
  if (!currentConfig) throw new ConfigError('配置尚未初始化')
  return currentConfig
}
