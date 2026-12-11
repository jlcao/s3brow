import { useEffect, useState } from 'react'
import { Form, InputNumber, Modal, message } from 'antd'
import { describeError } from '../api/client'
import { useAppStore } from '../store/app.store'
import type { TransferSettings } from '@shared/types'

interface Props {
  open: boolean
  onClose: () => void
}

export function SettingsModal({ open, onClose }: Props): JSX.Element {
  const { transferSettings, updateTransferSettings } = useAppStore()
  const [form] = Form.useForm<TransferSettings>()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open && transferSettings) form.setFieldsValue(transferSettings)
  }, [open, transferSettings, form])

  const handleOk = async (): Promise<void> => {
    try {
      const values = await form.validateFields()
      setSaving(true)
      await updateTransferSettings(values)
      message.success('设置已保存')
      onClose()
    } catch (error) {
      message.error(describeError(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title="传输设置"
      open={open}
      onCancel={onClose}
      onOk={() => void handleOk()}
      confirmLoading={saving}
      okText="保存"
      cancelText="取消"
      width={440}
      destroyOnClose
    >
      <Form form={form} layout="horizontal" labelCol={{ span: 9 }} wrapperCol={{ span: 15 }}>
        <Form.Item
          label="分片大小 (MB)"
          name="partSizeMB"
          rules={[{ required: true, message: '请输入分片大小' }]}
        >
          <InputNumber min={5} max={512} step={1} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          label="同时上传任务数"
          name="maxUploadTasks"
          rules={[{ required: true, message: '请输入上传并发数' }]}
        >
          <InputNumber min={1} max={10} step={1} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          label="同时下载任务数"
          name="maxDownloadTasks"
          rules={[{ required: true, message: '请输入下载并发数' }]}
        >
          <InputNumber min={1} max={10} step={1} style={{ width: '100%' }} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
