import type { IpcResult } from '../shared/types'

declare global {
  interface Window {
    api: {
      platform: string
      invoke<T>(channel: string, payload?: unknown): Promise<IpcResult<T>>
      on(channel: string, listener: (payload: unknown) => void): () => void
      getPathForFile(file: File): string
    }
  }
}

export {}
