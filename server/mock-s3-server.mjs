#!/usr/bin/env node
/**
 * S3Brow 内置本地 S3 服务（S3 兼容）
 *
 * 用途：在没有真实对象存储时，为 S3Brow 提供一份行为接近真实 S3 的本地服务，
 * 应用通过标准 S3 协议（Path Style）接入，用于开发联调与演示。
 *
 * 用法：
 *   npm run mock:s3
 *   npm run mock:s3 -- --port 9200 --data ./data/mock-s3 --access-key mock --secret-key mock
 *
 * 应用内连接配置：Endpoint=http://127.0.0.1:9100，Region=us-east-1，AK/SK=mock，开启 Path Style。
 *
 * 已实现 API：ListBuckets / CreateBucket / DeleteBucket / GetBucketLocation /
 * ListObjectsV2 / PutObject / GetObject(Range) / HeadObject / DeleteObject /
 * DeleteObjects / CopyObject / CreateMultipartUpload / UploadPart /
 * CompleteMultipartUpload / AbortMultipartUpload。数据落盘持久化。
 */
import { createServer } from 'node:http'
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { once } from 'node:events'
import { dirname, join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({
  options: {
    port: { type: 'string', default: '9100' },
    host: { type: 'string', default: '127.0.0.1' },
    data: { type: 'string', default: './data/mock-s3' },
    'access-key': { type: 'string', default: 'mock' },
    'secret-key': { type: 'string', default: 'mock' },
    quiet: { type: 'boolean', default: false },
  },
})

const PORT = Number(args.port)
const HOST = args.host
const DATA_DIR = resolve(process.cwd(), args.data)
const ACCESS_KEY = args['access-key']
const SECRET_KEY = args['secret-key']
const QUIET = args.quiet
const XML_NS = 'http://s3.amazonaws.com/doc/2006-03-01/'

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`端口无效：${args.port}`)
  process.exit(1)
}

const META_PATH = join(DATA_DIR, 'meta.json')
const OBJECTS_DIR = join(DATA_DIR, 'objects')
const UPLOADS_DIR = join(DATA_DIR, 'uploads')

mkdirSync(OBJECTS_DIR, { recursive: true })
mkdirSync(UPLOADS_DIR, { recursive: true })

/** @type {{ buckets: Record<string, { creationDate: string }>, objects: Record<string, Record<string, { file: string, size: number, etag: string, lastModified: string, contentType: string }>> }} */
let meta = { buckets: {}, objects: {} }

if (existsSync(META_PATH)) {
  try {
    meta = JSON.parse(readFileSync(META_PATH, 'utf-8'))
    meta.buckets ??= {}
    meta.objects ??= {}
  } catch (err) {
    console.error(`读取元数据失败，将以空数据启动：${err.message}`)
  }
}

/** uploadId -> { bucket, key, parts: Array<{ number, file, size }> } */
const uploads = new Map()

function saveMeta() {
  const tmp = `${META_PATH}.tmp`
  writeFileSync(tmp, JSON.stringify(meta, null, 2))
  renameSync(tmp, META_PATH)
}

const esc = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const sha1 = (value) => createHash('sha1').update(value).digest('hex')
const md5 = (value) => createHash('md5').update(value).digest('hex')

function sendXml(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/xml', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

function sendError(res, status, code, message) {
  sendXml(res, `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${esc(message)}</Message></Error>`, status)
}

function sendEmpty(res, status = 200, headers = {}) {
  res.writeHead(status, { 'Content-Length': '0', ...headers })
  res.end()
}

function log(method, path, status, extra = '') {
  if (QUIET) return
  console.log(`${new Date().toISOString()} ${method.padEnd(6)} ${path} -> ${status}${extra ? ` ${extra}` : ''}`)
}

function checkAuth(req) {
  const auth = req.headers.authorization
  if (!auth) return true // 允许无签名请求（便于 curl 调试）
  const match = /Credential=([^/]+)\//.exec(auth)
  if (match && match[1] !== ACCESS_KEY) return false
  return true
}

function ensureBucket(bucket) {
  if (!meta.buckets[bucket]) {
    meta.buckets[bucket] = { creationDate: new Date().toISOString() }
    saveMeta()
  }
}

function bucketDir(bucket) {
  return join(OBJECTS_DIR, sha1(bucket))
}

function objectFile(bucket, key) {
  return join(bucketDir(bucket), `${sha1(key)}.bin`)
}

function getObjectMeta(bucket, key) {
  return meta.objects[bucket]?.[key]
}

function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolvePromise(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function streamToFile(req, filePath) {
  mkdirSync(dirname(filePath), { recursive: true })
  const hash = createHash('md5')
  let size = 0
  const ws = createWriteStream(filePath)
  for await (const chunk of req) {
    hash.update(chunk)
    size += chunk.length
    if (!ws.write(chunk)) await once(ws, 'drain')
  }
  await new Promise((resolvePromise, reject) => ws.end((err) => (err ? reject(err) : resolvePromise())))
  return { size, etag: hash.digest('hex') }
}

function putObjectMeta(bucket, key, file, size, etag, contentType) {
  meta.objects[bucket] ??= {}
  meta.objects[bucket][key] = {
    file,
    size,
    etag,
    lastModified: new Date().toISOString(),
    contentType: contentType ?? 'application/octet-stream',
  }
  saveMeta()
}

async function deleteObject(bucket, key) {
  const info = getObjectMeta(bucket, key)
  if (!info) return false
  try {
    rmSync(join(bucketDir(bucket), info.file), { force: true })
  } catch {
    // 文件可能已不存在
  }
  delete meta.objects[bucket][key]
  saveMeta()
  return true
}

async function handleListObjects(bucket, url, res) {
  const prefix = url.searchParams.get('prefix') ?? ''
  const delimiter = url.searchParams.get('delimiter') ?? ''
  const maxKeys = Math.min(Number(url.searchParams.get('max-keys') ?? 1000) || 1000, 1000)
  const token = url.searchParams.get('continuation-token') ?? ''

  const allKeys = Object.keys(meta.objects[bucket] ?? {})
    .filter((key) => key.startsWith(prefix) && (!token || key > token))
    .sort()

  const contents = []
  const commonPrefixes = new Set()
  let lastKey = ''
  let truncated = false

  for (const key of allKeys) {
    if (contents.length + commonPrefixes.size >= maxKeys) {
      truncated = true
      break
    }
    if (delimiter) {
      const rest = key.slice(prefix.length)
      const index = rest.indexOf(delimiter)
      if (index >= 0) {
        commonPrefixes.add(prefix + rest.slice(0, index + 1))
        lastKey = key
        continue
      }
    }
    const info = meta.objects[bucket][key]
    contents.push(
      `<Contents><Key>${esc(key)}</Key><LastModified>${info.lastModified}</LastModified><ETag>&quot;${info.etag}&quot;</ETag><Size>${info.size}</Size><StorageClass>STANDARD</StorageClass></Contents>`
    )
    lastKey = key
  }

  const commonXml = [...commonPrefixes].map((p) => `<CommonPrefixes><Prefix>${esc(p)}</Prefix></CommonPrefixes>`).join('')
  const body =
    `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="${XML_NS}">` +
    `<Name>${esc(bucket)}</Name><Prefix>${esc(prefix)}</Prefix>` +
    `<KeyCount>${contents.length + commonPrefixes.size}</KeyCount><MaxKeys>${maxKeys}</MaxKeys>` +
    `<Delimiter>${esc(delimiter)}</Delimiter><IsTruncated>${truncated}</IsTruncated>` +
    (truncated ? `<NextContinuationToken>${esc(lastKey)}</NextContinuationToken>` : '') +
    contents.join('') +
    commonXml +
    '</ListBucketResult>'
  sendXml(res, body)
}

async function handleGetObject(bucket, key, req, res) {
  const info = getObjectMeta(bucket, key)
  if (!info) {
    sendError(res, 404, 'NoSuchKey', `对象不存在：${key}`)
    return
  }
  const filePath = join(bucketDir(bucket), info.file)
  if (!existsSync(filePath)) {
    sendError(res, 404, 'NoSuchKey', '对象数据文件缺失')
    return
  }
  const total = statSync(filePath).size
  const range = req.headers.range

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (match) {
      let start
      let end
      if (match[1] === '' && match[2] !== '') {
        // 后缀区间：bytes=-500
        start = Math.max(0, total - Number(match[2]))
        end = total - 1
      } else {
        start = Number(match[1] || 0)
        end = match[2] === '' ? total - 1 : Math.min(Number(match[2]), total - 1)
      }
      if (start > end || start >= total) {
        sendError(res, 416, 'InvalidRange', 'Range 超出对象大小')
        return
      }
      res.writeHead(206, {
        'Content-Type': info.contentType,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        ETag: `"${info.etag}"`,
      })
      createReadStream(filePath, { start, end }).pipe(res)
      return
    }
  }

  res.writeHead(200, {
    'Content-Type': info.contentType,
    'Content-Length': String(total),
    'Accept-Ranges': 'bytes',
    ETag: `"${info.etag}"`,
    'Last-Modified': new Date(info.lastModified).toUTCString(),
  })
  createReadStream(filePath).pipe(res)
}

async function handleCopyObject(bucket, key, req, res) {
  const source = decodeURIComponent(String(req.headers['x-amz-copy-source'] ?? ''))
  const normalized = source.replace(/^\/+/, '')
  const slash = normalized.indexOf('/')
  if (slash < 0) {
    sendError(res, 400, 'InvalidRequest', 'x-amz-copy-source 格式错误')
    return
  }
  const sourceBucket = normalized.slice(0, slash)
  const sourceKey = normalized.slice(slash + 1)
  const info = getObjectMeta(sourceBucket, sourceKey)
  const sourceFile = info ? join(bucketDir(sourceBucket), info.file) : null
  if (!info || !sourceFile || !existsSync(sourceFile)) {
    sendError(res, 404, 'NoSuchKey', `源对象不存在：${sourceKey}`)
    return
  }

  const fileName = `${sha1(key)}.bin`
  mkdirSync(bucketDir(bucket), { recursive: true })
  copyFileSync(sourceFile, join(bucketDir(bucket), fileName))
  putObjectMeta(bucket, key, fileName, info.size, info.etag, info.contentType)
  await readBody(req)

  sendXml(
    res,
    `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult xmlns="${XML_NS}"><LastModified>${new Date().toISOString()}</LastModified><ETag>&quot;${info.etag}&quot;</ETag></CopyObjectResult>`
  )
}

async function handleMultipartCreate(bucket, key, res) {
  const uploadId = randomUUID()
  const dir = join(UPLOADS_DIR, uploadId)
  mkdirSync(dir, { recursive: true })
  uploads.set(uploadId, { bucket, key, parts: [] })
  sendXml(
    res,
    `<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult xmlns="${XML_NS}"><Bucket>${esc(bucket)}</Bucket><Key>${esc(key)}</Key><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`
  )
}

async function handleUploadPart(bucket, key, url, req, res) {
  const uploadId = url.searchParams.get('uploadId')
  const partNumber = Number(url.searchParams.get('partNumber'))
  const upload = uploads.get(uploadId)
  if (!upload) {
    sendError(res, 404, 'NoSuchUpload', '上传会话不存在')
    return
  }
  const file = join(UPLOADS_DIR, uploadId, `${partNumber}.part`)
  const { size, etag } = await streamToFile(req, file)
  upload.parts = upload.parts.filter((part) => part.number !== partNumber)
  upload.parts.push({ number: partNumber, file, size })
  sendEmpty(res, 200, { ETag: `"${etag}"` })
}

async function handleMultipartComplete(bucket, key, url, req, res) {
  const uploadId = url.searchParams.get('uploadId')
  const upload = uploads.get(uploadId)
  if (!upload) {
    sendError(res, 404, 'NoSuchUpload', '上传会话不存在')
    return
  }
  await readBody(req)
  upload.parts.sort((a, b) => a.number - b.number)

  const fileName = `${sha1(key)}.bin`
  mkdirSync(bucketDir(bucket), { recursive: true })
  const target = join(bucketDir(bucket), fileName)
  const ws = createWriteStream(target)
  const hash = createHash('md5')
  let total = 0

  for (const part of upload.parts) {
    for await (const chunk of createReadStream(part.file)) {
      hash.update(chunk)
      total += chunk.length
      if (!ws.write(chunk)) await once(ws, 'drain')
    }
  }
  await new Promise((resolvePromise, reject) => ws.end((err) => (err ? reject(err) : resolvePromise())))

  const etag = `${hash.digest('hex')}-${upload.parts.length}`
  putObjectMeta(bucket, key, fileName, total, etag, 'application/octet-stream')
  rmSync(join(UPLOADS_DIR, uploadId), { recursive: true, force: true })
  uploads.delete(uploadId)

  sendXml(
    res,
    `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUploadResult xmlns="${XML_NS}"><Location>http://${HOST}:${PORT}/${esc(bucket)}/${esc(key)}</Location><Bucket>${esc(bucket)}</Bucket><Key>${esc(key)}</Key><ETag>&quot;${etag}&quot;</ETag></CompleteMultipartUploadResult>`
  )
}

function handleMultipartAbort(url, res) {
  const uploadId = url.searchParams.get('uploadId')
  uploads.delete(uploadId)
  rmSync(join(UPLOADS_DIR, uploadId), { recursive: true, force: true })
  sendEmpty(res, 204)
}

async function handleDeleteObjects(bucket, req, res) {
  const body = (await readBody(req)).toString('utf-8')
  const keys = [...body.matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map((match) =>
    match[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  )
  const deleted = []
  for (const key of keys) {
    if (await deleteObject(bucket, key)) deleted.push(key)
  }
  sendXml(
    res,
    `<?xml version="1.0" encoding="UTF-8"?><DeleteResult xmlns="${XML_NS}">${deleted.map((key) => `<Deleted><Key>${esc(key)}</Key></Deleted>`).join('')}</DeleteResult>`
  )
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const pathname = decodeURIComponent(url.pathname)
  const method = req.method ?? 'GET'

  try {
    if (!checkAuth(req)) {
      log(method, pathname, 403)
      sendError(res, 403, 'AccessDenied', 'Access Key 不匹配')
      return
    }

    // ListBuckets
    if (pathname === '/' && method === 'GET') {
      const buckets = Object.entries(meta.buckets)
        .map(
          ([name, info]) =>
            `<Bucket><Name>${esc(name)}</Name><CreationDate>${info.creationDate}</CreationDate></Bucket>`
        )
        .join('')
      log(method, '/', 200)
      sendXml(
        res,
        `<?xml version="1.0" encoding="UTF-8"?><ListAllMyBucketsResult xmlns="${XML_NS}"><Owner><ID>mock</ID><DisplayName>mock</DisplayName></Owner><Buckets>${buckets}</Buckets></ListAllMyBucketsResult>`
      )
      return
    }

    const stripped = pathname.replace(/^\/+/, '')
    const slash = stripped.indexOf('/')
    const bucket = slash >= 0 ? stripped.slice(0, slash) : stripped
    const key = slash >= 0 ? stripped.slice(slash + 1) : ''

    if (!bucket) {
      sendError(res, 400, 'InvalidRequest', '缺少存储桶名称')
      return
    }

    // 桶级操作
    if (!key) {
      if (method === 'PUT') {
        ensureBucket(bucket)
        log(method, pathname, 200)
        sendEmpty(res)
        return
      }
      if (method === 'DELETE') {
        if (Object.keys(meta.objects[bucket] ?? {}).length > 0) {
          log(method, pathname, 409)
          sendError(res, 409, 'BucketNotEmpty', '存储桶非空，需先删除所有对象')
          return
        }
        delete meta.buckets[bucket]
        delete meta.objects[bucket]
        saveMeta()
        log(method, pathname, 204)
        sendEmpty(res, 204)
        return
      }
      if (method === 'GET' && url.searchParams.has('location')) {
        log(method, pathname, 200)
        sendXml(res, `<?xml version="1.0" encoding="UTF-8"?><LocationConstraint xmlns="${XML_NS}">us-east-1</LocationConstraint>`)
        return
      }
      if (method === 'GET' && url.searchParams.has('list-type')) {
        if (!meta.buckets[bucket]) {
          sendError(res, 404, 'NoSuchBucket', `存储桶不存在：${bucket}`)
          return
        }
        await handleListObjects(bucket, url, res)
        log(method, pathname, 200)
        return
      }
      if (method === 'POST' && url.searchParams.has('delete')) {
        await handleDeleteObjects(bucket, req, res)
        log(method, pathname, 200)
        return
      }
      sendError(res, 400, 'InvalidRequest', `不支持的桶级请求：${method}`)
      return
    }

    // 对象级操作
    if (!meta.buckets[bucket]) {
      sendError(res, 404, 'NoSuchBucket', `存储桶不存在：${bucket}`)
      return
    }

    if (method === 'POST' && url.searchParams.has('uploads')) {
      await handleMultipartCreate(bucket, key, res)
      log(method, pathname, 200, 'multipart-create')
      return
    }
    if (method === 'PUT' && url.searchParams.has('uploadId')) {
      await handleUploadPart(bucket, key, url, req, res)
      return
    }
    if (method === 'POST' && url.searchParams.has('uploadId')) {
      await handleMultipartComplete(bucket, key, url, req, res)
      log(method, pathname, 200, 'multipart-complete')
      return
    }
    if (method === 'DELETE' && url.searchParams.has('uploadId')) {
      handleMultipartAbort(url, res)
      return
    }
    if (method === 'PUT' && req.headers['x-amz-copy-source']) {
      await handleCopyObject(bucket, key, req, res)
      log(method, pathname, 200, 'copy')
      return
    }
    if (method === 'PUT') {
      const fileName = `${sha1(key)}.bin`
      const { size, etag } = await streamToFile(req, join(bucketDir(bucket), fileName))
      putObjectMeta(bucket, key, fileName, size, etag, req.headers['content-type'] ?? 'application/octet-stream')
      log(method, pathname, 200, `${size}B`)
      sendEmpty(res, 200, { ETag: `"${etag}"` })
      return
    }
    if (method === 'HEAD') {
      const info = getObjectMeta(bucket, key)
      if (!info) {
        sendEmpty(res, 404)
        return
      }
      res.writeHead(200, {
        'Content-Length': String(info.size),
        'Content-Type': info.contentType,
        ETag: `"${info.etag}"`,
        'Last-Modified': new Date(info.lastModified).toUTCString(),
        'Accept-Ranges': 'bytes',
      })
      res.end()
      return
    }
    if (method === 'GET') {
      await handleGetObject(bucket, key, req, res)
      log(method, pathname, 200)
      return
    }
    if (method === 'DELETE') {
      await deleteObject(bucket, key)
      log(method, pathname, 204)
      sendEmpty(res, 204)
      return
    }

    sendError(res, 405, 'MethodNotAllowed', `不支持的方法：${method}`)
  } catch (err) {
    console.error(`请求处理失败：${method} ${pathname}`, err)
    if (!res.headersSent) sendError(res, 500, 'InternalError', err.message ?? '内部错误')
    else res.end()
  }
})

server.listen(PORT, HOST, () => {
  console.log('S3Brow 本地 Mock S3 服务已启动')
  console.log(`  Endpoint : http://${HOST}:${PORT}`)
  console.log(`  Region   : us-east-1`)
  console.log(`  AK / SK  : ${ACCESS_KEY} / ${SECRET_KEY}`)
  console.log(`  数据目录 : ${DATA_DIR}`)
  console.log('  应用内请在「连接管理」中填写以上信息，并开启 Path Style。')
  console.log('  按 Ctrl+C 停止服务。')
})

process.on('SIGINT', () => {
  console.log('\n正在停止 Mock S3 服务…')
  server.close(() => process.exit(0))
})
process.on('SIGTERM', () => {
  server.close(() => process.exit(0))
})
