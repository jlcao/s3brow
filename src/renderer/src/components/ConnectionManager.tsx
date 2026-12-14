import { useEffect, useState } from 'react'
import {
  Button,
  Dropdown,
  Empty,
  Form,
  Input,
  List,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tag,
  message,
} from 'antd'
import {
  CheckCircleOutlined,
  DeleteOutlined,
  DownOutlined,
  ExperimentOutlined,
  PlusOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { api, describeError } from '../api/client'
import { useAppStore } from '../store/app.store'
import type { S3ConnectionInput } from '@shared/types'

interface Props {
  open: boolean
  onClose: () => void
}

const DEFAULT_VALUES: Partial<S3ConnectionInput> = {
  name: '',
  endpoint: '',
  region: 'us-east-1',
  accessKeyId: '',
  secretAccessKey: '',
  forcePathStyle: true,
  useHttps: true,
  compatSigning: false,
  signatureVersion: 'v4',
}

export function ConnectionManager({ open, onClose }: Props): JSX.Element {
  const { connections, activeConnection, saveConnection, removeConnection, switchConnection } = useAppStore()
  const [form] = Form.useForm<S3ConnectionInput>()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    if (open) {
      setEditingId(null)
      form.setFieldsValue(DEFAULT_VALUES)
    }
  }, [open, form])

  const startCreate = (): void => {
    setEditingId(null)
    form.setFieldsValue(DEFAULT_VALUES)
  }

  /** 本地测试预设：Docker MinIO 与内置 Mock 服务 */
  const fillPreset = (preset: 'docker' | 'mock'): void => {
    setEditingId(null)
    const values =
      preset === 'docker'
        ? {
            name: 'Docker MinIO',
            endpoint: 'http://127.0.0.1:9000',
            region: 'us-east-1',
            accessKeyId: 's3brow',
            secretAccessKey: 's3brow123456',
          }
        : {
            name: '本地 Mock S3',
            endpoint: 'http://127.0.0.1:9100',
            region: 'us-east-1',
            accessKeyId: 'mock',
            secretAccessKey: 'mock',
          }
    form.setFieldsValue({
      ...values,
      forcePathStyle: true,
      useHttps: false,
      compatSigning: false,
      signatureVersion: 'v4',
      sessionToken: '',
    })
  }

  const startEdit = (id: string): void => {
    const target = connections.find((item) => item.id === id)
    if (!target) return
    setEditingId(id)
    form.setFieldsValue({
      name: target.name,
      endpoint: target.endpoint ?? '',
      region: target.region,
      accessKeyId: target.accessKeyId,
      secretAccessKey: target.secretAccessKey,
      forcePathStyle: target.forcePathStyle,
      useHttps: target.useHttps ?? true,
      compatSigning: target.compatSigning ?? false,
      signatureVersion: target.signatureVersion ?? 'v4',
      sessionToken: target.sessionToken ?? '',
    })
  }

  const handleTest = async (): Promise<void> => {
    try {
      const values = await form.validateFields()
      setTesting(true)
      const result = await api.connections.test(values)
      // 自动探测命中的签名方式/Region 回填到表单，保存后即长期生效
      const notes: string[] = []
      if (result.appliedSignatureVersion !== undefined) {
        form.setFieldsValue({ signatureVersion: result.appliedSignatureVersion })
        notes.push(result.appliedSignatureVersion === 'v2' ? '已自动切换为 SigV2 签名' : '已自动切换为 SigV4 签名')
      }
      if (result.appliedCompatSigning !== undefined) {
        form.setFieldsValue({ compatSigning: result.appliedCompatSigning })
        notes.push(result.appliedCompatSigning ? '已自动启用兼容签名' : '已自动关闭兼容签名')
      }
      if (result.appliedRegion) {
        form.setFieldsValue({ region: result.appliedRegion })
        notes.push(`Region 已自动切换为 ${result.appliedRegion}`)
      }
      const suffix = notes.length > 0 ? `；${notes.join('，')}，请点击「保存配置」生效` : ''
      message.success(`${result.message}（${result.latencyMs ?? 0} ms）${suffix}`)
    } catch (error) {
      message.error(describeError(error))
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async (): Promise<void> => {
    try {
      const values = await form.validateFields()
      setSaving(true)
      await saveConnection({ ...values, id: editingId ?? undefined })
      message.success('连接配置已保存')
      setEditingId(null)
      form.setFieldsValue(DEFAULT_VALUES)
    } catch (error) {
      message.error(describeError(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title="S3 连接管理"
      open={open}
      onCancel={onClose}
      width={900}
      footer={null}
      destroyOnClose
    >
      <div className="connection-manager">
        <div className="connection-list">
          <div className="connection-list-header">
            <span>已保存的连接（{connections.length}）</span>
            <Button type="link" size="small" icon={<PlusOutlined />} onClick={startCreate}>
              新建
            </Button>
          </div>
          {connections.length === 0 ? (
            <Empty description="暂无连接" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            <List
              size="small"
              dataSource={connections}
              renderItem={(item) => (
                <List.Item
                  className={`connection-item ${editingId === item.id ? 'active' : ''}`}
                  onClick={() => startEdit(item.id)}
                  actions={[
                    <Popconfirm
                      key="delete"
                      title="删除该连接？"
                      description="删除后无法恢复"
                      okText="删除"
                      cancelText="取消"
                      onConfirm={(event) => {
                        event?.stopPropagation()
                        void removeConnection(item.id)
                        if (editingId === item.id) startCreate()
                      }}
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
                    title={
                      <Space size={4}>
                        <span>{item.name}</span>
                        {activeConnection?.id === item.id && (
                          <Tag color="green" icon={<CheckCircleOutlined />}>激活中</Tag>
                        )}
                      </Space>
                    }
                    description={
                      <Space size={4}>
                        <span className="muted">{item.endpoint || 'AWS S3'}</span>
                        {activeConnection?.id !== item.id && (
                          <Button
                            type="link"
                            size="small"
                            className="activate-link"
                            onClick={(event) => {
                              event.stopPropagation()
                              void switchConnection(item.id)
                            }}
                          >
                            设为激活
                          </Button>
                        )}
                      </Space>
                    }
                  />
                </List.Item>
              )}
            />
          )}
        </div>

        <div className="connection-form">
          <Form form={form} layout="horizontal" labelCol={{ span: 6 }} wrapperCol={{ span: 18 }}>
            <Form.Item label="连接名称" name="name" rules={[{ required: true, message: '请输入连接名称' }]}>
              <Input placeholder="例如：生产环境 MinIO" />
            </Form.Item>
            <Form.Item label="Endpoint" name="endpoint">
              <Input placeholder="http://10.0.0.5:9000" />
            </Form.Item>
            <Form.Item label="Region" name="region" tooltip="可留空，默认按 us-east-1 签名；测试连接会自动纠正为服务端要求的区域">
              <Input placeholder="us-east-1（可留空）" />
            </Form.Item>
            <Form.Item label="Access Key ID" name="accessKeyId" rules={[{ required: true, message: '请输入 Access Key ID' }]}>
              <Input placeholder="AKIA..." autoComplete="off" />
            </Form.Item>
            <Form.Item label="Secret Access Key" name="secretAccessKey" rules={[{ required: true, message: '请输入 Secret Access Key' }]}>
              <Input.Password placeholder="••••••••" autoComplete="off" />
            </Form.Item>
            <Form.Item label="Session Token" name="sessionToken">
              <Input.Password placeholder="选填" autoComplete="off" />
            </Form.Item>
            <Form.Item
              label="签名版本"
              name="signatureVersion"
              tooltip="默认 SigV4；仅支持旧版签名的网关（常见于部分私有化存储）选 SigV2"
            >
              <Select
                options={[
                  { value: 'v4', label: 'SigV4（默认）' },
                  { value: 'v2', label: 'SigV2（旧版网关）' },
                ]}
              />
            </Form.Item>
            <Form.Item label="Path Style" name="forcePathStyle" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item
              label="兼容签名"
              name="compatSigning"
              valuePropName="checked"
              tooltip="部分私有化/旧版 S3 网关只按 host;x-amz-date 校验签名，报 SignatureDoesNotMatch 时开启"
            >
              <Switch />
            </Form.Item>
            <Form.Item label="使用 HTTPS" name="useHttps" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Form>
          <Space>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void handleSave()}>
              保存配置
            </Button>
            <Button icon={<ThunderboltOutlined />} loading={testing} onClick={() => void handleTest()}>
              测试连接
            </Button>
            <Dropdown
              menu={{
                items: [
                  { key: 'docker', label: 'Docker MinIO（127.0.0.1:9000）' },
                  { key: 'mock', label: '内置 Mock 服务（127.0.0.1:9100）' },
                ],
                onClick: ({ key }) => fillPreset(key as 'docker' | 'mock'),
              }}
            >
              <Button icon={<ExperimentOutlined />}>
                填入本地测试服务 <DownOutlined />
              </Button>
            </Dropdown>
          </Space>
        </div>
      </div>
    </Modal>
  )
}
