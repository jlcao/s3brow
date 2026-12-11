import { useCallback, useRef, useState, type DragEvent } from 'react'

export interface PickedFile {
  file: File
  /** 相对路径（含子目录），用于还原文件夹结构 */
  relativePath: string
}

/** 递归读取目录条目（readEntries 单次最多返回 100 项，需循环读取） */
async function readEntry(entry: FileSystemEntry, basePath: string): Promise<PickedFile[]> {
  if (entry.isFile) {
    const file = await new Promise<File | null>((resolve) => {
      ;(entry as FileSystemFileEntry).file(resolve, () => resolve(null))
    })
    return file ? [{ file, relativePath: `${basePath}${entry.name}` }] : []
  }

  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const children: FileSystemEntry[] = []
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) => {
        reader.readEntries(resolve, () => resolve([]))
      })
      if (!batch.length) break
      children.push(...batch)
    }
    const results: PickedFile[] = []
    for (const child of children) {
      results.push(...(await readEntry(child, `${basePath}${entry.name}/`)))
    }
    return results
  }

  return []
}

/** 从 DragEvent 中递归收集文件与文件夹，保留相对目录结构 */
export async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<PickedFile[]> {
  const entries = Array.from(dataTransfer.items)
    .map((item) => {
      try {
        return item.webkitGetAsEntry?.() ?? null
      } catch {
        return null
      }
    })
    .filter((entry): entry is FileSystemEntry => entry !== null)

  if (entries.length > 0) {
    const groups = await Promise.all(entries.map((entry) => readEntry(entry, '')))
    return groups.flat()
  }

  return Array.from(dataTransfer.files).map((file) => ({ file, relativePath: file.name }))
}

/** 拖拽状态 hook：返回绑定属性与是否正在拖拽 */
export function useDropZone(onFilesDropped: (files: PickedFile[]) => void | Promise<void>) {
  const [isDragging, setIsDragging] = useState(false)
  const depthRef = useRef(0)

  const onDragEnter = useCallback((event: DragEvent) => {
    event.preventDefault()
    event.stopPropagation()
    depthRef.current += 1
    if (Array.from(event.dataTransfer.types).includes('Files')) setIsDragging(true)
  }, [])

  const onDragOver = useCallback((event: DragEvent) => {
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
  }, [])

  const onDragLeave = useCallback((event: DragEvent) => {
    event.preventDefault()
    event.stopPropagation()
    depthRef.current -= 1
    if (depthRef.current <= 0) {
      depthRef.current = 0
      setIsDragging(false)
    }
  }, [])

  const onDrop = useCallback(
    async (event: DragEvent) => {
      event.preventDefault()
      event.stopPropagation()
      depthRef.current = 0
      setIsDragging(false)
      const files = await collectDroppedFiles(event.dataTransfer)
      if (files.length) await onFilesDropped(files)
    },
    [onFilesDropped]
  )

  return {
    isDragging,
    dragProps: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  }
}
