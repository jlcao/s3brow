import { useState } from 'react'
import {
  Button,
  Empty,
  Input,
  List,
  Modal,
  Popconfirm,
  Spin,
  Tooltip,
  message,
} from 'antd'
import {
  PlusOutlined,
  CloudServerOutlined,
  DeleteOutlined,
  ReloadOutlined,
} from '@ant-design/icons'
import { api, describeError } from '../api/client'
import { useAppStore } from '../store/app.store'

export function BucketExplorer(): JSX.Element {
  const {
    activeConnection,
    buckets,
    activeBucket,
    loadingBuckets,
    refreshBuckets,
    selectBucket,
  } = useAppStore()
  const [createOpen, setCreateOpen] = useState(false)
  const [newBucket, setNewBucket] = useState('')
  const [creating, setCreating] = useState(false)

  const handleCreate = async (): Promise<void> => {
    if (!activeConnection || !newBucket.trim()) return
    setCreating(true)
    try {
      await api.buckets.create(activeConnection.id, newBucket)
      message.success('存储桶已创建')
      setCreateOpen(false)
      setNewBucket('')
      await refreshBuckets()
    } catch (error) {
      message.error(describeError(error))
    } finally {
      setCreating(false)
    }
  }

  const handleDelete = async (name: string): Promise<void> => {
    if (!activeConnection) return
    try {
      await api.buckets.remove(activeConnection.id, name)
      message.success('存储桶已删除')
      await refreshBuckets()
    } catch (error) {
      message.error(describeError(error))
    }
  }

  return (
    <div className="bucket-explorer">
      <div className="panel-title">
        <span><CloudServerOutlined /> 存储桶</span>
        <span className="panel-title-actions">
          <Tooltip title="刷新">
            <Button
              type="text"
              size="small"
              icon={<ReloadOutlined spin={loadingBuckets} />}
              disabled={!activeConnection}
              onClick={() => void refreshBuckets()}
            />
          </Tooltip>
          <Tooltip title="新建存储桶">
            <Button
              type="text"
              size="small"
              icon={<PlusOutlined />}
              disabled={!activeConnection}
              onClick={() => setCreateOpen(true)}
            />
          </Tooltip>
        </span>
      </div>

      <div className="bucket-list">
        {!activeConnection ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="请先选择或新建连接"
          />
        ) : loadingBuckets ? (
          <div className="center-spin"><Spin /></div>
        ) : buckets.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="该连接下暂无存储桶" />
        ) : (
          <List
            size="small"
            dataSource={buckets}
            renderItem={(bucket) => (
              <List.Item
                className={`bucket-item ${activeBucket === bucket.name ? 'active' : ''}`}
                onClick={() => void selectBucket(bucket.name)}
                actions={[
                  <Popconfirm
                    key="delete"
                    title={`删除存储桶 ${bucket.name}？`}
                    description="桶内必须为空，删除后不可恢复"
                    okText="删除"
                    okButtonProps={{ danger: true }}
                    cancelText="取消"
                    onConfirm={() => void handleDelete(bucket.name)}
                  >
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={(event) => event.stopPropagation()}
                    />
                  </Popconfirm>,
                ]}
              >
                <List.Item.Meta
                  avatar={<CloudServerOutlined className="bucket-icon" />}
                  title={<span title={bucket.name}>{bucket.name}</span>}
                />
              </List.Item>
            )}
          />
        )}
      </div>

      <Modal
        title="新建存储桶"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreate()}
        okText="创建"
        cancelText="取消"
        confirmLoading={creating}
      >
        <Input
          placeholder="桶名：3-63 位小写字母、数字、点或连字符"
          value={newBucket}
          onChange={(event) => setNewBucket(event.target.value)}
          onPressEnter={() => void handleCreate()}
        />
      </Modal>
    </div>
  )
}
