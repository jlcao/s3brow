import { createHmac } from 'node:crypto'
import type { Pluggable, RelativeMiddlewareOptions } from '@smithy/types'

/**
 * SigV2（AWS 旧版签名）实现。
 * AWS SDK v3 只支持 SigV4，部分私有化/旧版 S3 网关仅接受 SigV2，
 * 这里在 SDK 完成自身的 V4 签名后再改写成 V2 的 Authorization 头。
 *
 * StringToSign = HTTP-Verb + "\n" + Content-MD5 + "\n" + Content-Type + "\n"
 *              + Date + "\n" + CanonicalizedAmzHeaders + CanonicalizedResource
 * Signature    = Base64(HMAC-SHA1(SecretAccessKey, StringToSign))
 */

/** 参与 CanonicalizedResource 的子资源（需按名称排序） */
const SUB_RESOURCES = new Set([
  'acl',
  'cors',
  'delete',
  'lifecycle',
  'location',
  'logging',
  'notification',
  'partNumber',
  'policy',
  'requestPayment',
  'response-cache-control',
  'response-content-disposition',
  'response-content-encoding',
  'response-content-language',
  'response-content-type',
  'response-expires',
  'restore',
  'tagging',
  'torrent',
  'uploadId',
  'uploads',
  'versionId',
  'versioning',
  'versions',
  'website',
])

/** V4 专属或 SDK 私有头，V2 模式下必须移除 */
const V4_HEADERS = [
  'authorization',
  'x-amz-date',
  'x-amz-content-sha256',
  'x-amz-user-agent',
  'amz-sdk-invocation-id',
  'amz-sdk-request',
  'x-amz-sdk-checksum-algorithm',
  'x-amz-trailer',
]

function toLowerHeaders(headers: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) result[name.toLowerCase()] = String(value)
  return result
}

/** CanonicalizedAmzHeaders：所有 x-amz-* 头按名称排序，每行以 \n 结尾 */
function canonicalizedAmzHeaders(headers: Record<string, string>): string {
  return Object.keys(headers)
    .filter((name) => name.startsWith('x-amz-'))
    .sort()
    .map((name) => `${name}:${headers[name].trim().replace(/\s+/g, ' ')}\n`)
    .join('')
}

/** CanonicalizedResource：路径 + 排序后的子资源（值按 URL 编码） */
function canonicalizedResource(path: string, query?: Record<string, string>): string {
  const parts: string[] = []
  if (query) {
    for (const key of Object.keys(query).sort()) {
      if (!SUB_RESOURCES.has(key)) continue
      const value = query[key]
      parts.push(value ? `${key}=${encodeURIComponent(value)}` : key)
    }
  }
  return parts.length > 0 ? `${path}?${parts.join('&')}` : path
}

export interface SigV2Credentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

export function createSigV2Plugin(credentials: SigV2Credentials): Pluggable<any, any> {
  const options: RelativeMiddlewareOptions = {
    name: 's3browSigV2',
    relation: 'after',
    toMiddleware: 'awsAuthMiddleware',
  }

  return {
    applyToStack: (stack) => {
      stack.addRelativeTo((next: any) => async (args: any) => {
        const request = args.request as {
          method: string
          path: string
          query?: Record<string, string>
          headers: Record<string, string>
        }

        // 清掉 V4 签名留下的头，避免网关按 x-amz-content-sha256 等字段再校验
        for (const name of V4_HEADERS) {
          for (const key of Object.keys(request.headers)) {
            if (key.toLowerCase() === name) delete request.headers[key]
          }
        }
        if (credentials.sessionToken) {
          request.headers['x-amz-security-token'] = credentials.sessionToken
        }
        // ?x-id=xxx 是 SDK 私有查询参数，老网关不一定能正确解析
        if (request.query) delete request.query['x-id']

        const date = new Date().toUTCString()
        // 只发 Date：x-amz-date 是否计入 CanonicalizedAmzHeaders 各网关实现不一致，
        // 发 Date 可以完全避开这个歧义
        request.headers['date'] = date
        delete request.headers['x-amz-date']

        const headers = toLowerHeaders(request.headers)
        const stringToSign =
          [
            request.method,
            headers['content-md5'] ?? '',
            headers['content-type'] ?? '',
            date,
            canonicalizedAmzHeaders(headers),
          ].join('\n') + canonicalizedResource(request.path, request.query)

        const signature = createHmac('sha1', credentials.secretAccessKey)
          .update(stringToSign, 'utf8')
          .digest('base64')
        request.headers['authorization'] = `AWS ${credentials.accessKeyId}:${signature}`

        return next(args)
      }, options)
    },
  }
}
