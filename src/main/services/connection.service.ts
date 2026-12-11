import { randomUUID } from 'node:crypto'
import { ListBucketsCommand } from '@aws-sdk/client-s3'
import { getStore } from '../storage/store'
import { createS3Client, invalidateClients } from './s3-client'
import { ConnectionError, ValidationError } from '../core/errors'
import { logger } from '../core/logger'
import type { ConnectionTestResult, S3Connection, S3ConnectionInput } from '@shared/types'

function validateInput(input: S3ConnectionInput): void {
  if (!input.name?.trim()) throw new ValidationError('连接名称不能为空')
  if (!input.region?.trim()) throw new ValidationError('Region 不能为空')
  if (!input.accessKeyId?.trim()) throw new ValidationError('Access Key ID 不能为空')
  if (!input.secretAccessKey?.trim()) throw new ValidationError('Secret Access Key 不能为空')
  if (input.endpoint?.trim()) {
    let parsed: URL
    try {
      parsed = new URL(/^https?:\/\//i.test(input.endpoint) ? input.endpoint : `https://${input.endpoint}`)
    } catch {
      throw new ValidationError('Endpoint 不是合法的 URL')
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new ValidationError('Endpoint 仅支持 http 或 https 协议')
    }
  }
}

export function listConnections(): S3Connection[] {
  return getStore().getAllConnections()
}

export function getConnection(id: string): S3Connection {
  const connection = getStore().getConnection(id)
  if (!connection) throw new ValidationError(`连接不存在：${id}`)
  return connection
}

export function saveConnection(input: S3ConnectionInput & { id?: string }): S3Connection[] {
  validateInput(input)
  const now = Date.now()
  const store = getStore()
  const existing = input.id ? store.getConnection(input.id) : undefined
  const connection: S3Connection = {
    ...input,
    id: existing?.id ?? randomUUID(),
    name: input.name.trim(),
    endpoint: input.endpoint?.trim() || undefined,
    region: input.region.trim(),
    accessKeyId: input.accessKeyId.trim(),
    secretAccessKey: input.secretAccessKey.trim(),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  const result = store.upsertConnection(connection)
  if (existing) invalidateClients(existing.id)
  logger.info('connection', existing ? '更新连接配置' : '新增连接配置', { id: connection.id, name: connection.name })
  return result
}

export function deleteConnection(id: string): S3Connection[] {
  const result = getStore().removeConnection(id)
  invalidateClients(id)
  logger.info('connection', '删除连接配置', { id })
  return result
}

export function getActiveConnection(): S3Connection | null {
  const id = getStore().getActiveConnectionId()
  return id ? getStore().getConnection(id) ?? null : null
}

export function setActiveConnection(id: string): S3Connection {
  const connection = getConnection(id)
  getStore().setActiveConnectionId(id)
  logger.info('connection', '切换激活连接', { id, name: connection.name })
  return connection
}

/** 使用临时客户端测试连通性，不污染缓存中的正式客户端状态 */
export async function testConnection(input: S3ConnectionInput): Promise<ConnectionTestResult> {
  validateInput(input)
  const temp: S3Connection = {
    ...input,
    id: `test-${randomUUID()}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  const start = Date.now()
  try {
    const client = createS3Client(temp)
    const result = await client.send(new ListBucketsCommand({}))
    const latencyMs = Date.now() - start
    invalidateClients(temp.id)
    return {
      ok: true,
      message: `连接成功，发现 ${result.Buckets?.length ?? 0} 个存储桶`,
      buckets: result.Buckets?.length ?? 0,
      latencyMs,
    }
  } catch (err) {
    invalidateClients(temp.id)
    const message = (err as Error).message ?? '未知错误'
    logger.warn('connection', '连通性测试失败', { message })
    throw new ConnectionError(`连接失败：${message}`)
  }
}
