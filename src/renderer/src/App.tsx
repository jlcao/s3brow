import { useEffect, useState } from 'react'
import { Button, ConfigProvider, Input, Layout, Modal, Select, Space, Tooltip, message } from 'antd'
import { CloudOutlined, FolderOpenOutlined, SettingOutlined, SlidersOutlined } from '@ant-design/icons'
import { api, describeError } from './api/client'
import { BucketExplorer } from './components/BucketExplorer'
import { ConnectionManager } from './components/ConnectionManager'
import { FileBrowser } from './components/FileBrowser'
import { SettingsModal } from './components/SettingsModal'
import { TaskPanel } from './components/TaskPanel'
import { TitleBar } from './components/TitleBar'
import { useAppStore } from './store/app.store'

const { Header, Sider, Content } = Layout

export default function App(): JSX.Element {
  const {
    connections,
    activeConnection,
    downloadDir,
    switchConnection,
  } = useAppStore()
  const [connectionOpen, setConnectionOpen] = useState(false)
  const [dirOpen, setDirOpen] = useState(false)
  const [dirValue, setDirValue] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    void useAppStore.getState().init()
    const unsubscribe = api.onTasksChanged((incoming) => {
      const previous = useAppStore.getState().tasks
      const previousStatus = new Map(previous.map((task) => [task.id, task.status]))
      const hasNewSuccess = incoming.some(
        (task) => task.status === 'success' && previousStatus.get(task.id) !== 'success'
      )
      const failedTasks = incoming.filter(
        (task) => task.status === 'failed' && previousStatus.get(task.id) !== 'failed'
      )
      useAppStore.getState().setTasks(incoming)
      // 上传/下载成功后刷新当前目录，保证列表与远端一致
      if (hasNewSuccess) void useAppStore.getState().refreshObjects()
      if (failedTasks.length > 0) {
        const first = failedTasks[0]
        const typeText = first.type === 'download' ? '下载' : '上传'
        const extra = failedTasks.length > 1 ? `（另有 ${failedTasks.length - 1} 个任务失败）` : ''
        message.error(`${typeText}失败：${first.name} - ${first.error || '未知错误'}${extra}`)
      }
    })
    return unsubscribe
  }, [])

  const saveDownloadDir = async (): Promise<void> => {
    try {
      const saved = await api.app.setDownloadDir(dirValue.trim())
      useAppStore.setState({ downloadDir: saved })
      setDirOpen(false)
      message.success('下载目录已保存')
    } catch (error) {
      message.error(describeError(error))
    }
  }

  return (
    <ConfigProvider theme={{ token: { colorPrimary: '#1677ff', borderRadius: 6 } }}>
      <Layout className="app-layout">
        <TitleBar />
        <Header className="app-header">
          <div className="brand">
            <CloudOutlined className="brand-icon" />
            <span className="brand-name">S3Brow</span>
            <span className="brand-sub">对象存储管理</span>
          </div>
          <div className="header-connection">
            <Select
              value={activeConnection?.id ?? undefined}
              placeholder="请选择连接"
              style={{ width: 240 }}
              onChange={(id) => void switchConnection(id)}
              options={connections.map((connection) => ({
                value: connection.id,
                label: connection.name,
              }))}
              notFoundContent="暂无连接，请点击右侧管理"
            />
            <Button icon={<SettingOutlined />} onClick={() => setConnectionOpen(true)}>
              连接管理
            </Button>
          </div>
          <div className="header-right">
            <Tooltip title="传输设置（分片大小、并发任务数）">
              <Button
                type="text"
                icon={<SlidersOutlined />}
                onClick={() => setSettingsOpen(true)}
              />
            </Tooltip>
            <Tooltip title="设置默认下载目录">
              <Button
                type="text"
                icon={<FolderOpenOutlined />}
                onClick={() => {
                  setDirValue(downloadDir)
                  setDirOpen(true)
                }}
              />
            </Tooltip>
          </div>
        </Header>

        <Layout className="app-body">
          <Sider width={260} theme="light" className="app-sider">
            <BucketExplorer />
          </Sider>
          <Content className="app-content">
            <FileBrowser />
          </Content>
        </Layout>

        <TaskPanel />

        <ConnectionManager open={connectionOpen} onClose={() => setConnectionOpen(false)} />
        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />

        <Modal
          title="默认下载目录"
          open={dirOpen}
          onCancel={() => setDirOpen(false)}
          onOk={() => void saveDownloadDir()}
          okText="保存"
          cancelText="取消"
        >
          <Space.Compact style={{ width: '100%' }}>
            <Input
              placeholder="留空则每次下载时选择位置"
              value={dirValue}
              onChange={(event) => setDirValue(event.target.value)}
            />
            <Button
              onClick={() => {
                void api.objects.pickSavePath(undefined, true).then((dir) => {
                  if (dir) setDirValue(dir)
                })
              }}
            >
              选择…
            </Button>
          </Space.Compact>
        </Modal>
      </Layout>
    </ConfigProvider>
  )
}
