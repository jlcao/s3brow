import { S3Client } from '@aws-sdk/client-s3'
import type { Pluggable, RelativeMiddlewareOptions } from '@smithy/types'
import type { S3Connection } from '@shared/types'
import { createSigV2Plugin } from './sigv2'

/**
 * S3Client 工厂 + 缓存。
 * 缓存键包含 updatedAt：连接配置变更后自动失效，避免用到旧凭证。
 */
const clientCache = new Map<string, S3Client>()

function normalizeEndpoint(connection: S3Connection): string | undefined {
  const raw = connection.endpoint?.trim()
  if (!raw) return undefined
  if (/^https?:\/\//i.test(raw)) return raw
  const scheme = connection.useHttps === false ? 'http' : 'https'
  return `${scheme}://${raw}`
}

/**
 * SDK 私有请求头：AWS SDK v3 会把它们一并纳入 SigV4 签名（SignedHeaders）。
 * 部分私有化/旧版 S3 网关只按 host;x-amz-date 计算签名，遇到多出来的签名头就会返回
 * SignatureDoesNotMatch。兼容模式在签名前剔除这些内容，让请求形态与 S3Browser 等客户端一致。
 */
const SDK_PRIVATE_HEADERS = ['amz-sdk-invocation-id', 'amz-sdk-request', 'x-amz-user-agent']

/** 兼容签名插件：必须在 httpSigningMiddleware（别名 awsAuthMiddleware）之前执行 */
function createCompatSigningPlugin(): Pluggable<any, any> {
  const options: RelativeMiddlewareOptions = {
    name: 's3browCompatSigning',
    relation: 'before',
    toMiddleware: 'awsAuthMiddleware',
  }
  return {
    applyToStack: (stack) => {
      stack.addRelativeTo((next: any) => async (args: any) => {
        const request = args.request as {
          headers: Record<string, string>
          query?: Record<string, string>
        }
        for (const name of SDK_PRIVATE_HEADERS) delete request.headers[name]
        // ?x-id=ListBuckets 之类是 SDK 私有查询参数，一并去掉
        if (request.query) delete request.query['x-id']
        return next(args)
      }, options)
    },
  }
}

export function createS3Client(connection: S3Connection): S3Client {
  const cacheKey = `${connection.id}:${connection.updatedAt}`
  const cached = clientCache.get(cacheKey)
  if (cached) return cached

  const credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string } = {
    accessKeyId: connection.accessKeyId,
    secretAccessKey: connection.secretAccessKey,
  }
  if (connection.sessionToken) credentials.sessionToken = connection.sessionToken

  const isSigV2 = connection.signatureVersion === 'v2'

  const client = new S3Client({
    region: connection.region || 'us-east-1',
    endpoint: normalizeEndpoint(connection),
    forcePathStyle: connection.forcePathStyle,
    credentials,
    maxAttempts: 3,
    // SigV2 网关不认 aws-chunked 编码与校验和尾部头，关闭 SDK 的默认校验和计算
    ...(isSigV2
      ? { requestChecksumCalculation: 'WHEN_REQUIRED' as const, responseChecksumValidation: 'WHEN_REQUIRED' as const }
      : {}),
    requestHandler: {
      // 大文件传输的 socket 不应过早超时；SDK 默认已禁用 socket 超时
      connectTimeout: 15000,
    },
  })

  if (connection.compatSigning) client.middlewareStack.use(createCompatSigningPlugin())
  if (isSigV2) client.middlewareStack.use(createSigV2Plugin(credentials))

  // 控制缓存体积，避免频繁编辑连接时无限增长
  if (clientCache.size > 30) {
    const oldest = clientCache.keys().next().value
    if (oldest) {
      clientCache.get(oldest)?.destroy()
      clientCache.delete(oldest)
    }
  }
  clientCache.set(cacheKey, client)
  return client
}

/** 连接被删除后清理其所有客户端实例 */
export function invalidateClients(connectionId: string): void {
  for (const [key, client] of clientCache) {
    if (key.startsWith(`${connectionId}:`)) {
      client.destroy()
      clientCache.delete(key)
    }
  }
}
