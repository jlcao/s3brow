import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type _Object,
  type CreateBucketCommandInput,
} from '@aws-sdk/client-s3'
import { getConnection } from './connection.service'
import { createS3Client } from './s3-client'
import { S3Error, ValidationError } from '../core/errors'
import { getConfig } from '../config/env'
import type { BucketInfo, ObjectListResult } from '@shared/types'

/** AWS 单次批量删除上限 */
const DELETE_BATCH_SIZE = 1000

function encodeCopySource(bucket: string, key: string): string {
  // 保留路径分隔符，仅对每段做编码，避免中文/空格键复制失败
  return `${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`
}

export async function listBuckets(connectionId: string): Promise<BucketInfo[]> {
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  const result = await client.send(new ListBucketsCommand({}))
  return (result.Buckets ?? []).map((bucket) => ({
    name: bucket.Name ?? '',
    creationDate: bucket.CreationDate?.toISOString(),
  }))
}

export async function createBucket(connectionId: string, name: string): Promise<void> {
  const bucket = name.trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new ValidationError('桶名需为 3-63 位小写字母、数字、点或连字符，且首尾为字母或数字')
  }
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  try {
    // 非 us-east-1 区域创建桶需显式指定 LocationConstraint
    const params: CreateBucketCommandInput = { Bucket: bucket }
    if (connection.region && connection.region !== 'us-east-1') {
      params.CreateBucketConfiguration = { LocationConstraint: connection.region as never }
    }
    await client.send(new CreateBucketCommand(params))
  } catch (err) {
    throw new S3Error(`创建桶失败：${(err as Error).message}`)
  }
}

export async function deleteBucket(connectionId: string, name: string): Promise<void> {
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  try {
    await client.send(new DeleteBucketCommand({ Bucket: name }))
  } catch (err) {
    throw new S3Error(`删除桶失败（需先清空桶内对象）：${(err as Error).message}`)
  }
}

export async function listObjects(
  connectionId: string,
  bucket: string,
  prefix: string,
  continuationToken?: string
): Promise<ObjectListResult> {
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  const result = await client.send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix || undefined,
      Delimiter: '/',
      ContinuationToken: continuationToken || undefined,
      MaxKeys: 1000,
    })
  )

  const entries: ObjectListResult['entries'] = []
  for (const commonPrefix of result.CommonPrefixes ?? []) {
    if (!commonPrefix.Prefix) continue
    entries.push({
      key: commonPrefix.Prefix,
      name: commonPrefix.Prefix.slice(prefix.length).replace(/\/$/, ''),
      type: 'folder',
      size: 0,
    })
  }
  for (const object of result.Contents ?? []) {
    if (!object.Key || object.Key === prefix) continue // 跳过文件夹占位对象
    entries.push({
      key: object.Key,
      name: object.Key.slice(prefix.length),
      type: 'file',
      size: object.Size ?? 0,
      lastModified: object.LastModified?.toISOString(),
      etag: object.ETag,
    })
  }
  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-CN')
  })

  return {
    entries,
    prefix,
    isTruncated: Boolean(result.IsTruncated),
    nextContinuationToken: result.NextContinuationToken,
  }
}

/** 批量删除对象（自动分批，单批最多 1000） */
export async function deleteObjects(connectionId: string, bucket: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  try {
    for (let i = 0; i < keys.length; i += DELETE_BATCH_SIZE) {
      const batch = keys.slice(i, i + DELETE_BATCH_SIZE)
      await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
        })
      )
    }
  } catch (err) {
    throw new S3Error(`删除失败：${(err as Error).message}`)
  }
}

/** 新建文件夹：上传一个 0 字节的占位对象 */
export async function createFolder(connectionId: string, bucket: string, prefix: string): Promise<void> {
  const normalized = prefix.endsWith('/') ? prefix : `${prefix}/`
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: normalized,
        Body: '',
        ContentLength: 0,
        ContentType: 'application/x-directory',
      })
    )
  } catch (err) {
    throw new S3Error(`新建文件夹失败：${(err as Error).message}`)
  }
}

/** 查询对象元信息（用于下载前获取精确大小） */
export async function headObject(
  connectionId: string,
  bucket: string,
  key: string
): Promise<{ size: number; lastModified?: string; etag?: string; contentType?: string }> {
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
  return {
    size: result.ContentLength ?? 0,
    lastModified: result.LastModified?.toISOString(),
    etag: result.ETag,
    contentType: result.ContentType,
  }
}

/** 列出某前缀下的全部对象键（无 delimiter，用于文件夹递归复制/删除/下载） */
export async function collectObjectKeys(connectionId: string, bucket: string, prefix: string): Promise<string[]> {
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  const keys: string[] = []
  let token: string | undefined
  do {
    const result = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: token,
        MaxKeys: 1000,
      })
    )
    for (const object of (result.Contents ?? []) as _Object[]) {
      if (object.Key) keys.push(object.Key)
    }
    token = result.IsTruncated ? result.NextContinuationToken : undefined
  } while (token)
  return keys
}

/** 重命名：文件直接复制+删除；文件夹递归复制所有子对象后批量删除 */
export async function renameObject(
  connectionId: string,
  bucket: string,
  sourceKey: string,
  targetKey: string,
  isFolder: boolean
): Promise<void> {
  const connection = getConnection(connectionId)
  const client = createS3Client(connection)
  const concurrency = getConfig().concurrency

  let pairs: Array<{ from: string; to: string }>
  if (isFolder) {
    const sourcePrefix = sourceKey.endsWith('/') ? sourceKey : `${sourceKey}/`
    const targetPrefix = targetKey.endsWith('/') ? targetKey : `${targetKey}/`
    const keys = await collectObjectKeys(connectionId, bucket, sourcePrefix)
    pairs = keys.map((key) => ({ from: key, to: `${targetPrefix}${key.slice(sourcePrefix.length)}` }))
  } else {
    pairs = [{ from: sourceKey, to: targetKey }]
  }

  try {
    // 有限并发复制，避免大量对象时打满连接
    for (let i = 0; i < pairs.length; i += concurrency) {
      const batch = pairs.slice(i, i + concurrency)
      await Promise.all(
        batch.map((pair) =>
          client.send(
            new CopyObjectCommand({
              Bucket: bucket,
              Key: pair.to,
              CopySource: encodeCopySource(bucket, pair.from),
              MetadataDirective: 'COPY',
            })
          )
        )
      )
    }
    await deleteObjects(connectionId, bucket, pairs.map((pair) => pair.from))
  } catch (err) {
    throw new S3Error(`重命名失败：${(err as Error).message}`)
  }
}
