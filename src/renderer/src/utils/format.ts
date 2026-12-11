/** 字节数转人类可读格式 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / Math.pow(1024, index)
  return `${value.toFixed(index === 0 ? 0 : value >= 100 ? 0 : 1)} ${units[index]}`
}

/** 字节/秒 转可读速度 */
export function formatSpeed(bytesPerSecond: number): string {
  if (!bytesPerSecond || bytesPerSecond <= 0) return '0 B/s'
  return `${formatBytes(bytesPerSecond)}/s`
}

/** 毫秒时间戳转本地时间字符串 */
export function formatTime(timestamp?: number | string): string {
  if (!timestamp) return '-'
  const date = typeof timestamp === 'number' ? new Date(timestamp) : new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 进度百分比（0-100，保留 1 位小数） */
export function percentOf(transferred: number, total: number): number {
  if (!total || total <= 0) return transferred > 0 ? 100 : 0
  return Math.min(100, Math.round((transferred / total) * 1000) / 10)
}
