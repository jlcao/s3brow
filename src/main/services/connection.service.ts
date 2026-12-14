import { randomUUID } from 'node:crypto'
import { ListBucketsCommand } from '@aws-sdk/client-s3'
import { getStore } from '../storage/store'
import { createS3Client, invalidateClients } from './s3-client'
import { ConnectionError, ValidationError } from '../core/errors'
import { logger } from '../core/logger'
import type { ConnectionTestResult, S3Connection, S3ConnectionInput } from '@shared/types'

function validateInput(input: S3ConnectionInput): void {
  if (!input.name?.trim()) throw new ValidationError('连接名称不能为空')
  // Region 允许留空：SigV4 必须带 region，留空时统一按 us-east-1 处理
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
    region: input.region?.trim() || 'us-east-1',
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

function errorCode(err: unknown): string {
  const e = err as { Code?: string; code?: string; name?: string }
  return e?.Code ?? e?.code ?? e?.name ?? ''
}

/** 从错误中提取服务端期望的 Region（XML 的 <Region> 或 x-amz-bucket-region 响应头） */
function errorRegionHint(err: unknown): string | undefined {
  const e = err as {
    Region?: string
    $response?: { headers?: Record<string, string>; body?: string }
  }
  if (typeof e?.Region === 'string' && e.Region.trim()) return e.Region.trim()
  const header = e?.$response?.headers?.['x-amz-bucket-region']
  if (header) return header
  const body = e?.$response?.body
  if (typeof body === 'string') {
    const match = /<Region>([^<]+)<\/Region>/.exec(body)
    if (match?.[1]) return match[1].trim()
  }
  return undefined
}

/** 是否是签名/区域不匹配类错误（这类错误值得换一种签名方式重试） */
function isSignatureError(err: unknown): boolean {
  const code = errorCode(err)
  if (code === 'SignatureDoesNotMatch' || code === 'AuthorizationHeaderMalformed') return true
  return /signature we calculated|signing method/i.test((err as Error)?.message ?? '')
}

type SignatureVersion = 'v4' | 'v2'

interface AttemptPlan {
  region: string
  compatSigning: boolean
  signatureVersion: SignatureVersion
}

/** 单次尝试上限，避免异常服务端把探测放大成大量请求 */
const MAX_TEST_ATTEMPTS = 8

function planKey(plan: AttemptPlan): string {
  return `${plan.region}|${plan.compatSigning}|${plan.signatureVersion}`
}

function planLabel(plan: AttemptPlan): string {
  const signing = plan.signatureVersion === 'v2' ? 'SigV2' : plan.compatSigning ? '兼容签名' : '标准签名'
  return `${signing}@${plan.region}`
}

/**
 * 使用临时客户端测试连通性，不污染缓存中的正式客户端状态。
 * 私有化/旧版 S3 网关常见「标准签名不通、兼容签名通」或 Region 不匹配的情况，
 * 这里自动按「当前配置 → 另一种签名方式 → SigV2 → 服务端提示的 Region → us-east-1」顺序探测，
 * 命中后把实际可用的签名方式/Region 回传给前端，保存后即可长期生效。
 */
export async function testConnection(input: S3ConnectionInput): Promise<ConnectionTestResult> {
  validateInput(input)
  const baseRegion = input.region?.trim() || 'us-east-1'
  const baseCompat = Boolean(input.compatSigning)
  const baseVersion: SignatureVersion = input.signatureVersion === 'v2' ? 'v2' : 'v4'
  const otherVersion: SignatureVersion = baseVersion === 'v2' ? 'v4' : 'v2'
  const pending: AttemptPlan[] = [
    { region: baseRegion, compatSigning: baseCompat, signatureVersion: baseVersion },
    { region: baseRegion, compatSigning: !baseCompat, signatureVersion: baseVersion },
    { region: baseRegion, compatSigning: false, signatureVersion: otherVersion },
  ]
  const tried = new Set<string>()
  const triedLabels: string[] = []
  let firstError: unknown
  let attempts = 0

  while (pending.length > 0 && attempts < MAX_TEST_ATTEMPTS) {
    const plan = pending.shift()
    if (!plan) break
    const key = planKey(plan)
    if (tried.has(key)) continue
    tried.add(key)
    attempts += 1
    triedLabels.push(planLabel(plan))

    const temp: S3Connection = {
      ...input,
      region: plan.region,
      compatSigning: plan.compatSigning,
      signatureVersion: plan.signatureVersion,
      id: `test-${randomUUID()}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    const start = Date.now()
    try {
      const client = createS3Client(temp)
      const result = await client.send(new ListBucketsCommand({}))
      const latencyMs = Date.now() - start
      logger.info('connection', '连通性测试成功', { tried: triedLabels, latencyMs })
      return {
        ok: true,
        message: `连接成功，发现 ${result.Buckets?.length ?? 0} 个存储桶`,
        buckets: result.Buckets?.length ?? 0,
        latencyMs,
        appliedCompatSigning: plan.compatSigning !== baseCompat ? plan.compatSigning : undefined,
        appliedSignatureVersion: plan.signatureVersion !== baseVersion ? plan.signatureVersion : undefined,
        appliedRegion: plan.region !== baseRegion ? plan.region : undefined,
      }
    } catch (err) {
      firstError ??= err
      // 非签名类错误（网络不通、权限不足等）换签名方式也无济于事，直接结束
      if (!isSignatureError(err)) break
      const hinted = errorRegionHint(err)
      if (hinted) {
        // 优先用服务端提示的 Region 重试，并保持当前签名方式不变
        const regionPlans: AttemptPlan[] = [
          { region: hinted, compatSigning: plan.compatSigning, signatureVersion: otherVersion },
          { region: hinted, compatSigning: plan.compatSigning, signatureVersion: plan.signatureVersion },
        ]
        for (const candidate of regionPlans) {
          if (!tried.has(planKey(candidate))) pending.unshift(candidate)
        }
      }
      const fallback: AttemptPlan = {
        region: 'us-east-1',
        compatSigning: !plan.compatSigning,
        signatureVersion: plan.signatureVersion,
      }
      if (plan.region !== 'us-east-1' && !tried.has(planKey(fallback))) pending.push(fallback)
    } finally {
      invalidateClients(temp.id)
    }
  }

  const code = errorCode(firstError)
  const rawMessage = (firstError as Error)?.message ?? '未知错误'
  const hint = isSignatureError(firstError)
    ? `（已尝试 ${triedLabels.join('、')}；若仍失败，请核对 Secret Access Key 是否与服务端一致）`
    : ''
  const message = `${code ? `${code}: ` : ''}${rawMessage}${hint}`
  logger.warn('connection', '连通性测试失败', { tried: triedLabels, message: rawMessage })
  throw new ConnectionError(`连接失败：${message}`)
}
