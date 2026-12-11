import { createWriteStream, existsSync, mkdirSync, type WriteStream } from 'node:fs'
import { dirname } from 'node:path'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
}

/** 需要脱敏的字段关键字（密钥/令牌绝不写日志） */
const SENSITIVE_KEYS = /secret|token|password|accesskey|credential|signature/i

class StructuredLogger {
  private level: LogLevel = 'info'
  private toFile = false
  private logStream: WriteStream | null = null

  configure(level: LogLevel, toFile: boolean, logPath?: string): void {
    this.level = level
    this.toFile = toFile
    if (toFile && logPath) {
      if (!existsSync(dirname(logPath))) mkdirSync(dirname(logPath), { recursive: true })
      this.logStream = createWriteStream(logPath, { flags: 'a' })
    }
  }

  private sanitize(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!meta) return undefined
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(meta)) {
      if (SENSITIVE_KEYS.test(key)) {
        out[key] = '***'
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        out[key] = this.sanitize(value as Record<string, unknown>)
      } else {
        out[key] = value
      }
    }
    return out
  }

  private write(level: LogLevel, module: string, message: string, meta?: Record<string, unknown>): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.level]) return
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      module,
      msg: message,
      ...(meta ? { meta: this.sanitize(meta) } : {}),
    })
    if (this.toFile && this.logStream) {
      this.logStream.write(line + '\n')
    } else {
      process.stdout.write(line + '\n')
    }
  }

  debug(module: string, message: string, meta?: Record<string, unknown>): void {
    this.write('debug', module, message, meta)
  }

  info(module: string, message: string, meta?: Record<string, unknown>): void {
    this.write('info', module, message, meta)
  }

  warn(module: string, message: string, meta?: Record<string, unknown>): void {
    this.write('warn', module, message, meta)
  }

  error(module: string, message: string, meta?: Record<string, unknown>): void {
    this.write('error', module, message, meta)
  }
}

export const logger = new StructuredLogger()
