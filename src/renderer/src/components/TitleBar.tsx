import { useEffect, useState } from 'react'
import {
  CloseOutlined,
  CloudOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  MinusOutlined,
} from '@ant-design/icons'
import { api } from '../api/client'

/** 自绘窗口标题栏：macOS 保留系统标题栏，Linux / Windows 使用无边框窗口 */
export function TitleBar(): JSX.Element | null {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    let active = true
    void api.windowControls.isMaximized().then((value) => {
      if (active) setMaximized(value)
    }).catch(() => undefined)
    const unsubscribe = api.windowControls.onMaximizedChange(setMaximized)
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  if (window.api.platform === 'darwin') return null

  return (
    <div
      className="app-titlebar"
      onDoubleClick={() => void api.windowControls.toggleMaximize()}
    >
      <div className="titlebar-brand">
        <CloudOutlined />
        <span>S3Brow</span>
      </div>
      <div className="titlebar-title">对象存储管理</div>
      <div className="titlebar-controls">
        <button
          type="button"
          className="titlebar-btn"
          title="最小化"
          aria-label="最小化"
          onClick={() => void api.windowControls.minimize()}
        >
          <MinusOutlined />
        </button>
        <button
          type="button"
          className="titlebar-btn"
          title={maximized ? '还原' : '最大化'}
          aria-label={maximized ? '还原' : '最大化'}
          onClick={() => void api.windowControls.toggleMaximize()}
        >
          {maximized ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
        </button>
        <button
          type="button"
          className="titlebar-btn titlebar-btn-close"
          title="关闭"
          aria-label="关闭"
          onClick={() => void api.windowControls.close()}
        >
          <CloseOutlined />
        </button>
      </div>
    </div>
  )
}
