import { useRef, useState } from 'react'
import {
  Breadcrumb,
  Button,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FolderAddOutlined,
  FolderOutlined,
  InboxOutlined,
  ReloadOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import { api, describeError } from '../api/client'
import { useDropZone, type PickedFile } from '../hooks/useDropUpload'
import { useAppStore } from '../store/app.store'
import { formatBytes, formatTime } from '../utils/format'
import type { ObjectEntry } from '@shared/types'

export function FileBrowser(): JSX.Element {
  const {
    activeConnection,
    activeBucket,
    currentPrefix,
    entries,
    downloadDir,
    loadingObjects,
    selectedKeys,
    refreshObjects,
    navigate,
    navigateUp,
    setSelectedKeys,
  } = useAppStore()

  const fileInputRef = useRef<HTMLInputElement>(null)
  const dirInputRef = useRef<HTMLInputElement>(null)
  const [modalMode, setModalMode] = useState<'create' | 'rename' | null>(null)
  const [modalValue, setModalValue] = useState('')
  const [targetEntry, setTargetEntry] = useState<ObjectEntry | null>(null)
  const [busy, setBusy] = useState(false)

  const uploadFiles = async (picked: PickedFile[]): Promise<void> => {
    if (!activeConnection || !activeBucket) {
      message.warning('请先选择连接和存储桶')
      return
    }
    const files = picked
      .map((item) => ({
        localPath: api.app.getPathForFile(item.file),
        relativePath: item.relativePath,
        size: item.file.size,
        name: item.file.name,
      }))
      .filter((file) => Boolean(file.localPath))
    if (!files.length) {
      message.warning('无法获取文件大小，请改用应用内上传按钮')
      return
    }
    try {
      await api.transfers.upload({
        connectionId: activeConnection.id,
        bucket: activeBucket,
        prefix: currentPrefix,
        files,
      })
      message.success(`已创建 ${files.length} 个上传任务`)
    } catch (error) {
      message.error(describeError(error))
    }
  }

  const { isDragging, dragProps } = useDropZone(uploadFiles)

  const downloadEntry = async (entry: ObjectEntry): Promise<void> => {
    if (!activeConnection || !activeBucket) return
    setBusy(true)
    try {
      if (entry.type === 'file') {
        const localPath = await api.objects.pickSavePath(
          downloadDir ? `${downloadDir}/${entry.name}` : entry.name
        )
        if (!localPath) return
        const detail = await api.objects.detail(activeConnection.id, activeBucket, entry.key)
        await api.transfers.download({
          connectionId: activeConnection.id,
          bucket: activeBucket,
          key: entry.key,
          localPath,
          size: detail.size,
          name: entry.name,
        })
      } else {
        const dir = await api.objects.pickSavePath(downloadDir || undefined, true)
        if (!dir) return
        const keys = await api.objects.collectKeys(activeConnection.id, activeBucket, entry.key)
        if (!keys.length) {
          message.info('该文件夹为空')
          return
        }
        for (const key of keys) {
          const relative = key.slice(entry.key.length)
          await api.transfers.download({
            connectionId: activeConnection.id,
            bucket: activeBucket,
            key,
            localPath: `${dir}/${relative}`,
            size: 0, // 主进程下载时会通过 HeadObject 获取精确大小
            name: relative,
          })
        }
      }
      message.success('下载任务已创建，请在下方任务面板查看进度')
    } catch (error) {
      message.error(describeError(error))
    } finally {
      setBusy(false)
    }
  }

  const deleteEntries = async (targets: ObjectEntry[]): Promise<void> => {
    if (!activeConnection || !activeBucket || !targets.length) return
    setBusy(true)
    try {
      const keys: string[] = []
      for (const target of targets) {
        if (target.type === 'folder') {
          keys.push(...(await api.objects.collectKeys(activeConnection.id, activeBucket, target.key)))
        } else {
          keys.push(target.key)
        }
      }
      if (!keys.length) {
        await refreshObjects()
        return
      }
      await api.objects.remove(activeConnection.id, activeBucket, keys)
      message.success(`已删除 ${keys.length} 个对象`)
      setSelectedKeys([])
      await refreshObjects()
    } catch (error) {
      message.error(describeError(error))
    } finally {
      setBusy(false)
    }
  }

  const handleModalOk = async (): Promise<void> => {
    if (!activeConnection || !activeBucket || !modalValue.trim()) return
    setBusy(true)
    try {
      if (modalMode === 'create') {
        await api.objects.createFolder(
          activeConnection.id,
          activeBucket,
          `${currentPrefix}${modalValue.trim().replace(/\//g, '')}/`
        )
      } else if (modalMode === 'rename' && targetEntry) {
        const isFolder = targetEntry.type === 'folder'
        const suffix = isFolder ? '/' : ''
        await api.objects.rename(
          activeConnection.id,
          activeBucket,
          targetEntry.key,
          `${currentPrefix}${modalValue.trim().replace(/\//g, '')}${suffix}`,
          isFolder
        )
      }
      message.success('操作成功')
      setModalMode(null)
      setTargetEntry(null)
      await refreshObjects()
    } catch (error) {
      message.error(describeError(error))
    } finally {
      setBusy(false)
    }
  }

  const breadcrumbItems = [
    {
      title: (
        <a onClick={() => void navigate('')} className="crumb-link">
          {activeBucket ?? '未选择存储桶'}
        </a>
      ),
    },
    ...currentPrefix
      .split('/')
      .filter(Boolean)
      .map((segment, index, array) => ({
        title:
          index === array.length - 1 ? (
            <span>{segment}</span>
          ) : (
            <a
              className="crumb-link"
              onClick={() => void navigate(`${array.slice(0, index + 1).join('/')}/`)}
            >
              {segment}
            </a>
          ),
      })),
  ]

  const columns: ColumnsType<ObjectEntry> = [
    {
      title: '名称',
      dataIndex: 'name',
      render: (name: string, record) => (
        <Space size={6}>
          {record.type === 'folder' ? (
            <FolderOutlined className="folder-icon" />
          ) : (
            <span className="file-icon">📄</span>
          )}
          <span className="entry-name">{name}</span>
          {record.type === 'folder' && <Tag className="folder-tag">文件夹</Tag>}
        </Space>
      ),
    },
    {
      title: '大小',
      dataIndex: 'size',
      width: 120,
      align: 'right',
      render: (size: number, record) => (record.type === 'folder' ? '-' : formatBytes(size)),
    },
    {
      title: '修改时间',
      dataIndex: 'lastModified',
      width: 180,
      render: (value: string) => <span className="muted">{formatTime(value)}</span>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      render: (_value, record) => (
        <Space size={0}>
          <Tooltip title="下载">
            <Button
              type="text"
              size="small"
              icon={<DownloadOutlined />}
              loading={busy}
              onClick={(event) => {
                event.stopPropagation()
                void downloadEntry(record)
              }}
            />
          </Tooltip>
          <Tooltip title="重命名">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={(event) => {
                event.stopPropagation()
                setTargetEntry(record)
                setModalValue(record.type === 'folder' ? record.name.replace(/\/$/, '') : record.name)
                setModalMode('rename')
              }}
            />
          </Tooltip>
          <Popconfirm
            title={`删除 ${record.name}？`}
            description={record.type === 'folder' ? '文件夹内所有对象将被删除' : '删除后不可恢复'}
            okText="删除"
            okButtonProps={{ danger: true }}
            cancelText="取消"
            onConfirm={() => void deleteEntries([record])}
          >
            <Button
              type="text"
              size="small"
              danger
              icon={<DeleteOutlined />}
              onClick={(event) => event.stopPropagation()}
            />
          </Popconfirm>
        </Space>
      ),
    },
  ]

  return (
    <div className="file-browser" {...dragProps}>
      <div className="file-toolbar">
        <div className="toolbar-left">
          <Breadcrumb items={breadcrumbItems} separator="›" />
          {currentPrefix && (
            <Button type="link" size="small" onClick={() => void navigateUp()}>
              返回上级
            </Button>
          )}
        </div>
        <Space size={6}>
          <Tooltip title="刷新">
            <Button
              type="text"
              icon={<ReloadOutlined spin={loadingObjects} />}
              disabled={!activeBucket}
              onClick={() => void refreshObjects()}
            />
          </Tooltip>
          <Button
            icon={<FolderAddOutlined />}
            disabled={!activeBucket}
            onClick={() => {
              setModalMode('create')
              setModalValue('')
              setTargetEntry(null)
            }}
          >
            新建文件夹
          </Button>
          <Button
            icon={<UploadOutlined />}
            type="primary"
            disabled={!activeBucket}
            onClick={() => fileInputRef.current?.click()}
          >
            上传文件
          </Button>
          <Button
            icon={<CloudUploadOutlined />}
            disabled={!activeBucket}
            onClick={() => dirInputRef.current?.click()}
          >
            上传文件夹
          </Button>
          <Popconfirm
            title={`删除选中的 ${selectedKeys.length} 项？`}
            okText="删除"
            okButtonProps={{ danger: true }}
            cancelText="取消"
            onConfirm={() =>
              void deleteEntries(entries.filter((entry) => selectedKeys.includes(entry.key)))
            }
          >
            <Button danger disabled={!selectedKeys.length} icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      </div>

      <div className="file-table-wrap">
        {isDragging && (
          <div className="drop-overlay">
            <InboxOutlined />
            <div className="drop-overlay-text">释放以上传到当前目录（支持文件夹）</div>
          </div>
        )}
        {!activeBucket ? (
          <Empty description="请先在左侧选择一个存储桶" />
        ) : (
          <Table
            rowKey="key"
            size="small"
            columns={columns}
            dataSource={entries}
            loading={loadingObjects}
            pagination={false}
            scroll={{ y: 'calc(100vh - 320px)' }}
            rowSelection={{
              selectedRowKeys: selectedKeys,
              onChange: (keys) => setSelectedKeys(keys as string[]),
            }}
            onRow={(record) => ({
              onDoubleClick: () => {
                if (record.type === 'folder') void navigate(record.key)
              },
            })}
            locale={{ emptyText: '暂无文件' }}
          />
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []).map((file) => ({
            file,
            relativePath: file.name,
          }))
          event.target.value = ''
          void uploadFiles(files)
        }}
      />
      <input
        ref={dirInputRef}
        type="file"
        hidden
        {...({ webkitdirectory: '', directory: '' } as Record<string, unknown>)}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []).map((file) => ({
            file,
            relativePath: file.webkitRelativePath || file.name,
          }))
          event.target.value = ''
          void uploadFiles(files)
        }}
      />

      <Modal
        title={modalMode === 'create' ? '新建文件夹' : '重命名'}
        open={modalMode !== null}
        onCancel={() => {
          setModalMode(null)
          setTargetEntry(null)
        }}
        onOk={() => void handleModalOk()}
        okText="确定"
        cancelText="取消"
        confirmLoading={busy}
      >
        <Input
          autoFocus
          placeholder={modalMode === 'create' ? '文件夹名称' : '新名称'}
          value={modalValue}
          onChange={(event) => setModalValue(event.target.value)}
          onPressEnter={() => void handleModalOk()}
        />
      </Modal>
    </div>
  )
}
