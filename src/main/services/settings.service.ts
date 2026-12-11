import { getStore } from '../storage/store'
import { getConfig } from '../config/env'
import { ValidationError } from '../core/errors'
import { logger } from '../core/logger'
import type { TransferSettings } from '@shared/types'

const LIMITS = {
  partSizeMB: { min: 5, max: 512, label: '分片大小' },
  maxUploadTasks: { min: 1, max: 10, label: '同时上传任务数' },
  maxDownloadTasks: { min: 1, max: 10, label: '同时下载任务数' },
} as const

type SettingsKey = keyof typeof LIMITS

function validateNumber(key: SettingsKey, value: unknown): number {
  const limit = LIMITS[key]
  const num = Number(value)
  if (!Number.isInteger(num) || num < limit.min || num > limit.max) {
    throw new ValidationError(`${limit.label}必须是 ${limit.min} 到 ${limit.max} 之间的整数`)
  }
  return num
}

/**
 * 读取当前传输设置：用户保存过的优先，否则回退到环境变量默认值
 * （环境变量 S3_PART_SIZE_MB 决定初始分片大小）。
 */
export function getTransferSettings(): TransferSettings {
  const stored = getStore().getTransferSettings()
  if (stored) return stored
  const config = getConfig()
  return {
    partSizeMB: Math.round(config.partSize / 1024 / 1024),
    maxUploadTasks: 3,
    maxDownloadTasks: 3,
  }
}

/** 更新并持久化传输设置，返回应用后的完整设置 */
export function updateTransferSettings(patch: Partial<TransferSettings>): TransferSettings {
  const current = getTransferSettings()
  const next: TransferSettings = {
    partSizeMB: validateNumber('partSizeMB', patch.partSizeMB ?? current.partSizeMB),
    maxUploadTasks: validateNumber('maxUploadTasks', patch.maxUploadTasks ?? current.maxUploadTasks),
    maxDownloadTasks: validateNumber(
      'maxDownloadTasks',
      patch.maxDownloadTasks ?? current.maxDownloadTasks
    ),
  }
  getStore().setTransferSettings(next)
  logger.info('settings', '更新传输设置', {
    partSizeMB: next.partSizeMB,
    maxUploadTasks: next.maxUploadTasks,
    maxDownloadTasks: next.maxDownloadTasks,
  })
  return next
}
