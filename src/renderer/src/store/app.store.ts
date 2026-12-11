import { create } from 'zustand'
import { api } from '../api/client'
import type {
  BucketInfo,
  ObjectEntry,
  S3Connection,
  S3ConnectionInput,
  TransferSettings,
  TransferTask,
} from '@shared/types'

interface AppState {
  // 连接
  connections: S3Connection[]
  activeConnection: S3Connection | null
  // 桶与对象
  buckets: BucketInfo[]
  activeBucket: string | null
  currentPrefix: string
  entries: ObjectEntry[]
  selectedKeys: string[]
  // 任务
  tasks: TransferTask[]
  // 加载态
  loadingConnections: boolean
  loadingBuckets: boolean
  loadingObjects: boolean
  // 设置
  downloadDir: string
  transferSettings: TransferSettings | null

  init: () => Promise<void>
  refreshConnections: () => Promise<void>
  saveConnection: (input: S3ConnectionInput & { id?: string }) => Promise<void>
  removeConnection: (id: string) => Promise<void>
  switchConnection: (id: string) => Promise<void>
  refreshBuckets: () => Promise<void>
  selectBucket: (name: string) => Promise<void>
  navigate: (prefix: string) => Promise<void>
  navigateUp: () => Promise<void>
  refreshObjects: () => Promise<void>
  setSelectedKeys: (keys: string[]) => void
  setTasks: (tasks: TransferTask[]) => void
  cancelTask: (id: string) => Promise<void>
  retryTask: (id: string) => Promise<void>
  clearFinishedTasks: () => Promise<void>
  updateTransferSettings: (patch: Partial<TransferSettings>) => Promise<void>
}

export const useAppStore = create<AppState>((set, get) => ({
  connections: [],
  activeConnection: null,
  buckets: [],
  activeBucket: null,
  currentPrefix: '',
  entries: [],
  selectedKeys: [],
  tasks: [],
  loadingConnections: false,
  loadingBuckets: false,
  loadingObjects: false,
  downloadDir: '',
  transferSettings: null,

  init: async () => {
    set({ loadingConnections: true })
    try {
      const [connections, activeConnection, tasks, downloadDir, transferSettings] = await Promise.all([
        api.connections.list(),
        api.connections.getActive(),
        api.transfers.list(),
        api.app.getDownloadDir(),
        api.settings.getTransfer(),
      ])
      set({ connections, activeConnection, tasks, downloadDir, transferSettings })
      if (activeConnection) await get().refreshBuckets()
    } finally {
      set({ loadingConnections: false })
    }
  },

  refreshConnections: async () => {
    const connections = await api.connections.list()
    set({ connections })
  },

  saveConnection: async (input) => {
    const connections = await api.connections.save(input)
    const activeConnection = connections.find((c) => c.id === get().activeConnection?.id) ?? null
    set({ connections, activeConnection })
  },

  removeConnection: async (id) => {
    const connections = await api.connections.remove(id)
    const active = await api.connections.getActive()
    set({ connections, activeConnection: active })
    if (!active) set({ buckets: [], activeBucket: null, entries: [] })
    else await get().refreshBuckets()
  },

  switchConnection: async (id) => {
    const activeConnection = await api.connections.setActive(id)
    set({ activeConnection, activeBucket: null, currentPrefix: '', entries: [], selectedKeys: [] })
    await get().refreshBuckets()
  },

  refreshBuckets: async () => {
    const connection = get().activeConnection
    if (!connection) {
      set({ buckets: [], activeBucket: null })
      return
    }
    set({ loadingBuckets: true })
    try {
      const buckets = await api.buckets.list(connection.id)
      const activeBucket = buckets.some((b) => b.name === get().activeBucket) ? get().activeBucket : null
      set({ buckets, activeBucket })
      if (!activeBucket) set({ entries: [], currentPrefix: '' })
    } finally {
      set({ loadingBuckets: false })
    }
  },

  selectBucket: async (name) => {
    set({ activeBucket: name, currentPrefix: '', selectedKeys: [] })
    await get().refreshObjects()
  },

  navigate: async (prefix) => {
    set({ currentPrefix: prefix, selectedKeys: [] })
    await get().refreshObjects()
  },

  navigateUp: async () => {
    const prefix = get().currentPrefix
    const trimmed = prefix.replace(/\/$/, '')
    const index = trimmed.lastIndexOf('/')
    await get().navigate(index >= 0 ? `${trimmed.slice(0, index)}/` : '')
  },

  refreshObjects: async () => {
    const { activeConnection, activeBucket, currentPrefix } = get()
    if (!activeConnection || !activeBucket) {
      set({ entries: [] })
      return
    }
    set({ loadingObjects: true })
    try {
      const result = await api.objects.list(activeConnection.id, activeBucket, currentPrefix)
      set({ entries: result.entries })
    } finally {
      set({ loadingObjects: false })
    }
  },

  setSelectedKeys: (keys) => set({ selectedKeys: keys }),
  setTasks: (tasks) => set({ tasks }),

  cancelTask: async (id) => {
    const updated = await api.transfers.cancel(id)
    set({ tasks: get().tasks.map((task) => (task.id === id ? updated : task)) })
  },

  retryTask: async (id) => {
    const updated = await api.transfers.retry(id)
    set({ tasks: get().tasks.map((task) => (task.id === id ? updated : task)) })
  },

  clearFinishedTasks: async () => {
    await api.transfers.clear()
    set({ tasks: get().tasks.filter((task) => !['success', 'failed', 'cancelled'].includes(task.status)) })
  },

  updateTransferSettings: async (patch) => {
    const transferSettings = await api.settings.updateTransfer(patch)
    set({ transferSettings })
  },
}))
