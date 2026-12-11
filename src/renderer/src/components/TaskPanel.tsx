import { useState } from 'react'
import { Button, Progress, Space, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  ClearOutlined,
  DownOutlined,
  RedoOutlined,
  StopOutlined,
  UpOutlined,
} from '@ant-design/icons'
import { useAppStore } from '../store/app.store'
import { formatBytes, formatSpeed, percentOf } from '../utils/format'
import type { TransferStatus, TransferTask } from '@shared/types'

const STATUS_META: Record<TransferStatus, { color: string; text: string }> = {
  queued: { color: 'default', text: '排队中' },
  running: { color: 'processing', text: '传输中' },
  paused: { color: 'warning', text: '已暂停' },
  success: { color: 'success', text: '已完成' },
  failed: { color: 'error', text: '失败' },
  cancelled: { color: 'default', text: '已取消' },
}

export function TaskPanel(): JSX.Element {
  const { tasks, cancelTask, retryTask, clearFinishedTasks } = useAppStore()
  const [collapsed, setCollapsed] = useState(false)

  const running = tasks.filter((task) => task.status === 'running' || task.status === 'queued').length
  const uploadSpeed = tasks
    .filter((task) => task.type === 'upload' && task.status === 'running')
    .reduce((sum, task) => sum + task.speedBps, 0)
  const downloadSpeed = tasks
    .filter((task) => task.type === 'download' && task.status === 'running')
    .reduce((sum, task) => sum + task.speedBps, 0)
  const finishedCount = tasks.filter((task) =>
    ['success', 'failed', 'cancelled'].includes(task.status)
  ).length

  const columns: ColumnsType<TransferTask> = [
    {
      title: '类型',
      dataIndex: 'type',
      width: 70,
      render: (type: TransferTask['type']) =>
        type === 'upload' ? (
          <Tag icon={<ArrowUpOutlined />} color="blue">上传</Tag>
        ) : (
          <Tag icon={<ArrowDownOutlined />} color="geekblue">下载</Tag>
        ),
    },
    {
      title: '文件',
      dataIndex: 'name',
      width: 220,
      ellipsis: true,
      render: (name: string, task) => (
        <Tooltip title={`${task.bucket} / ${task.key}`}>
          <span className="task-name">{name}</span>
        </Tooltip>
      ),
    },
    {
      title: '进度',
      key: 'progress',
      width: 300,
      render: (_value, task) => {
        const percent = percentOf(task.transferredBytes, task.totalBytes)
        const progressStatus =
          task.status === 'failed' ? 'exception' : task.status === 'success' ? 'success' : 'active'
        return (
          <div className="task-progress">
            <Progress
              percent={percent}
              size="small"
              status={progressStatus}
              showInfo={false}
              strokeColor={{ from: '#1677ff', to: '#52c41a' }}
            />
            <span className="task-progress-text">
              {formatBytes(task.transferredBytes)} / {formatBytes(task.totalBytes)}
            </span>
          </div>
        )
      },
    },
    {
      title: '速度',
      key: 'speed',
      width: 110,
      align: 'right',
      render: (_value, task) => (
        <span className="task-speed">
          {task.status === 'running' ? formatSpeed(task.speedBps) : '-'}
        </span>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (status: TransferStatus, task) => (
        <Tooltip title={task.error}>
          <Tag color={STATUS_META[status].color}>{STATUS_META[status].text}</Tag>
        </Tooltip>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 90,
      render: (_value, task) =>
        ['running', 'queued'].includes(task.status) ? (
          <Tooltip title="取消任务">
            <Button
              type="text"
              size="small"
              danger
              icon={<StopOutlined />}
              onClick={() => void cancelTask(task.id)}
            />
          </Tooltip>
        ) : ['failed', 'cancelled'].includes(task.status) ? (
          <Tooltip title="重试">
            <Button
              type="text"
              size="small"
              icon={<RedoOutlined />}
              onClick={() => void retryTask(task.id)}
            />
          </Tooltip>
        ) : null,
    },
  ]

  return (
    <div className={`task-panel ${collapsed ? 'collapsed' : ''}`}>
      <div className="task-panel-header">
        <button className="collapse-btn" onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <UpOutlined /> : <DownOutlined />}
        </button>
        <span className="task-panel-title">传输任务</span>
        <Tag color={running > 0 ? 'processing' : 'default'}>{running} 个进行中</Tag>
        <Space size={16} className="task-summary">
          <span className="speed-up"><ArrowUpOutlined /> 上行 {formatSpeed(uploadSpeed)}</span>
          <span className="speed-down"><ArrowDownOutlined /> 下行 {formatSpeed(downloadSpeed)}</span>
        </Space>
        <div className="task-panel-spacer" />
        <Button
          type="text"
          size="small"
          icon={<ClearOutlined />}
          disabled={!finishedCount}
          onClick={() => void clearFinishedTasks()}
        >
          清理已结束
        </Button>
      </div>
      {!collapsed && (
        <div className="task-panel-body">
          {tasks.length === 0 ? (
            <div className="task-empty">暂无传输任务</div>
          ) : (
            <Table
              rowKey="id"
              size="small"
              columns={columns}
              dataSource={tasks}
              pagination={false}
              scroll={{ y: 200 }}
            />
          )}
        </div>
      )}
    </div>
  )
}
