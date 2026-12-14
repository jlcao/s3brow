/**
 * IPC 通道常量。主进程与渲染进程共享，避免字符串拼写错误。
 * 请求-响应使用 ipcRenderer.invoke；服务端推送使用 webContents.send。
 */
export const IPC = {
  // 连接配置
  CONNECTION_LIST: 'connection:list',
  CONNECTION_GET: 'connection:get',
  CONNECTION_SAVE: 'connection:save',
  CONNECTION_DELETE: 'connection:delete',
  CONNECTION_SET_ACTIVE: 'connection:set-active',
  CONNECTION_GET_ACTIVE: 'connection:get-active',
  CONNECTION_TEST: 'connection:test',

  // 桶管理
  BUCKET_LIST: 'bucket:list',
  BUCKET_CREATE: 'bucket:create',
  BUCKET_DELETE: 'bucket:delete',

  // 对象管理
  OBJECT_LIST: 'object:list',
  OBJECT_DELETE: 'object:delete',
  OBJECT_RENAME: 'object:rename',
  OBJECT_CREATE_FOLDER: 'object:create-folder',
  OBJECT_DETAIL: 'object:detail',
  OBJECT_COLLECT_KEYS: 'object:collect-keys',
  OBJECT_DOWNLOAD_PICK: 'object:download-pick',

  // 传输任务
  TRANSFER_UPLOAD: 'transfer:upload',
  TRANSFER_DOWNLOAD: 'transfer:download',
  TRANSFER_LIST: 'transfer:list',
  TRANSFER_CANCEL: 'transfer:cancel',
  TRANSFER_RETRY: 'transfer:retry',
  TRANSFER_CLEAR: 'transfer:clear',
  TRANSFER_PAUSE: 'transfer:pause',
  TRANSFER_RESUME: 'transfer:resume',

  // 应用设置
  APP_GET_DOWNLOAD_DIR: 'app:get-download-dir',
  APP_SET_DOWNLOAD_DIR: 'app:set-download-dir',
  SETTINGS_GET_TRANSFER: 'settings:get-transfer',
  SETTINGS_UPDATE_TRANSFER: 'settings:update-transfer',

  // 自绘标题栏窗口控制
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_MAXIMIZE_TOGGLE: 'window:maximize-toggle',
  WINDOW_IS_MAXIMIZED: 'window:is-maximized',
  WINDOW_CLOSE: 'window:close',

  // 主进程 → 渲染进程 事件
  EVENT_TASKS_CHANGED: 'event:tasks-changed',
  EVENT_TASK_UPDATED: 'event:task-updated',
  EVENT_TASK_ADDED: 'event:task-added',
  EVENT_LOG: 'event:log',
  EVENT_APP_STATUS: 'event:app-status',
  EVENT_WINDOW_MAXIMIZED_CHANGED: 'event:window-maximized-changed',
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]
