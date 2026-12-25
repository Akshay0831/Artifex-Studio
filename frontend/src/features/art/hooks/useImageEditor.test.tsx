import { act, renderHook, waitFor } from '@testing-library/react'
import { Canvas } from 'fabric'
import { toast } from 'react-hot-toast'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useImageEditor } from './useImageEditor'

interface CanvasSnapshot {
  objects: unknown[]
  revision: string
}

function createHarness(
  initialSnapshot: CanvasSnapshot = { objects: [], revision: 'initial' },
  editedSnapshot: CanvasSnapshot = { objects: [], revision: 'edited' },
) {
  let canvasSnapshot = initialSnapshot
  let savedCanvasData = ''
  const loadFromJSON = vi.fn(async (snapshot: unknown) => {
    canvasSnapshot = (typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot) as CanvasSnapshot
  })
  const yImage = {
    get: vi.fn((key: string) => key === 'canvasData' ? savedCanvasData : undefined),
    set: vi.fn((key: string, value: string) => {
      if (key === 'canvasData') savedCanvasData = value
    }),
    observe: vi.fn(),
    unobserve: vi.fn(),
  }
  const canvas = {
    dispose: vi.fn(async () => true),
    loadFromJSON,
    renderAll: vi.fn(),
    toObject: vi.fn(() => canvasSnapshot),
  } as unknown as Canvas
  const hook = renderHook(() => useImageEditor(yImage))

  act(() => {
    hook.result.current.fabricRef.current = canvas
    hook.result.current.pushSnapshot()
    canvasSnapshot = editedSnapshot
    hook.result.current.pushSnapshot()
  })

  return {
    ...hook,
    canvas,
    getCanvasSnapshot: () => canvasSnapshot,
    setCanvasSnapshot: (snapshot: CanvasSnapshot) => {
      canvasSnapshot = snapshot
    },
    loadFromJSON,
    yImage,
  }
}

describe('useImageEditor history restoration', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('preserves serialized image filter data through undo and redo', async () => {
    const unfilteredSnapshot: CanvasSnapshot = {
      objects: [{ type: 'Image', filters: [] }],
      revision: 'unfiltered',
    }
    const filteredSnapshot: CanvasSnapshot = {
      objects: [{ type: 'Image', filters: [{ type: 'Brightness', brightness: 0.35 }] }],
      revision: 'filtered',
    }
    const { result, loadFromJSON, yImage } = createHarness(unfilteredSnapshot, filteredSnapshot)

    act(() => result.current.undo())
    await waitFor(() => expect(result.current.canUndo).toBe(false))

    expect(loadFromJSON).toHaveBeenNthCalledWith(1, JSON.stringify(unfilteredSnapshot))
    expect(yImage.set).toHaveBeenLastCalledWith('canvasData', JSON.stringify(unfilteredSnapshot))

    act(() => result.current.redo())
    await waitFor(() => expect(result.current.canRedo).toBe(false))

    expect(loadFromJSON).toHaveBeenNthCalledWith(2, JSON.stringify(filteredSnapshot))
    expect(yImage.set).toHaveBeenLastCalledWith('canvasData', JSON.stringify(filteredSnapshot))
  })

  it('truncates the redo branch after a new mutation', async () => {
    const { result, setCanvasSnapshot, getCanvasSnapshot } = createHarness()

    act(() => result.current.undo())
    await waitFor(() => expect(result.current.canRedo).toBe(true))

    act(() => {
      setCanvasSnapshot({ objects: [{ type: 'Image' }], revision: 'branched' })
      result.current.pushSnapshot()
    })

    expect(result.current.canRedo).toBe(false)
    expect(getCanvasSnapshot().revision).toBe('branched')
  })

  it('rolls back a rejected restore and keeps undo retryable', async () => {
    const restoreError = new Error('snapshot load failed')
    const { result, canvas, loadFromJSON, yImage, getCanvasSnapshot } = createHarness()
    loadFromJSON.mockRejectedValueOnce(restoreError)
    const toastError = vi.spyOn(toast, 'error')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    act(() => result.current.undo())
    await waitFor(() => expect(toastError).toHaveBeenCalledOnce())

    expect(result.current.canUndo).toBe(true)
    expect(result.current.canRedo).toBe(false)
    expect(loadFromJSON).toHaveBeenCalledTimes(2)
    expect(canvas.renderAll).toHaveBeenCalledOnce()
    expect(yImage.set).not.toHaveBeenCalled()
    expect(getCanvasSnapshot().revision).toBe('edited')
    expect(consoleError).toHaveBeenCalledWith('Error restoring undo snapshot', restoreError)

    act(() => result.current.undo())
    await waitFor(() => expect(result.current.canUndo).toBe(false))

    expect(result.current.canRedo).toBe(true)
    expect(loadFromJSON).toHaveBeenCalledTimes(3)
    expect(yImage.set).toHaveBeenCalledOnce()
    expect(getCanvasSnapshot().revision).toBe('initial')
  })

  it('serializes project restore behind pending history and drops stale writes', async () => {
    let resolveHistoryRestore: (() => void) | undefined
    const historyRestore = new Promise<void>(resolve => {
      resolveHistoryRestore = resolve
    })
    const { result, canvas, loadFromJSON, yImage, getCanvasSnapshot } = createHarness()
    loadFromJSON.mockImplementationOnce(() => historyRestore)
    let projectRestoreStarted = false
    let projectRestore: Promise<void> | undefined

    act(() => result.current.undo())
    await waitFor(() => expect(loadFromJSON).toHaveBeenCalledOnce())
    expect(result.current.isApplyingHistoryRef.current).toBe(true)

    act(() => {
      result.current.resetHistory()
      projectRestore = result.current.enqueueCanvasRestore(async () => {
        projectRestoreStarted = true
        await canvas.loadFromJSON({ objects: [], revision: 'new-project' })
      })
    })

    expect(projectRestoreStarted).toBe(false)
    resolveHistoryRestore?.()
    await act(async () => {
      await projectRestore
    })
    await waitFor(() => expect(result.current.isApplyingHistoryRef.current).toBe(false))

    expect(projectRestoreStarted).toBe(true)
    expect(loadFromJSON).toHaveBeenCalledTimes(2)
    expect(yImage.set).not.toHaveBeenCalled()
    expect(getCanvasSnapshot().revision).toBe('new-project')
  })

  it('waits for an in-flight restore to finish before canvas disposal', async () => {
    let resolveHistoryRestore: (() => void) | undefined
    const historyRestore = new Promise<void>(resolve => {
      resolveHistoryRestore = resolve
    })
    const { result, canvas, loadFromJSON, yImage } = createHarness()
    loadFromJSON.mockImplementationOnce(() => historyRestore)

    act(() => result.current.undo())
    await waitFor(() => expect(loadFromJSON).toHaveBeenCalledOnce())

    act(() => {
      result.current.resetHistory()
      result.current.fabricRef.current = null
    })
    const disposal = result.current.enqueueCanvasRestore(async () => {
      await canvas.dispose()
    })

    expect(canvas.dispose).not.toHaveBeenCalled()
    resolveHistoryRestore?.()
    await act(async () => {
      await disposal
    })

    expect(yImage.set).not.toHaveBeenCalled()
    expect(canvas.dispose).toHaveBeenCalledOnce()
  })

  it('skips cancelled setup and serializes its replacement after disposal', async () => {
    let resolveDisposal: (() => void) | undefined
    const disposalGate = new Promise<void>(resolve => {
      resolveDisposal = resolve
    })
    const { result, canvas } = createHarness()
    let disposed = false
    let firstSetupActive = true
    let firstSetupStarted = false
    let replacementSetupStarted = false

    const disposal = result.current.enqueueCanvasRestore(async () => {
      await disposalGate
      await canvas.dispose()
      disposed = true
    })
    const cancelledSetup = result.current.enqueueCanvasRestore(async () => {
      if (firstSetupActive) firstSetupStarted = true
    })
    firstSetupActive = false
    const replacementSetup = result.current.enqueueCanvasRestore(async () => {
      replacementSetupStarted = disposed
    })

    expect(canvas.dispose).not.toHaveBeenCalled()
    resolveDisposal?.()
    await act(async () => {
      await Promise.all([disposal, cancelledSetup, replacementSetup])
    })

    expect(firstSetupStarted).toBe(false)
    expect(replacementSetupStarted).toBe(true)
    expect(canvas.dispose).toHaveBeenCalledOnce()
  })
})
