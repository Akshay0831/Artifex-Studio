import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import AudioMixer from './AudioMixer'
import { AudioAiTools } from './AudioControls'
import {
  applyAudioAutomationRange,
  DEFAULT_AUDIO_LAYERS,
  DEFAULT_SONG_ZONES,
  getAudioAutomationValue,
  type AudioAutomationLane,
} from './types'

const {
  trackNodesMap,
  togglePlay,
  stop,
  playAuditionNote,
  initOrUpdateLayerNodes,
  renderTrackZoneAudio,
  encodeWav,
  downloadAudioFile,
  encodedWav,
  toastError,
  waveformBuffers,
} = vi.hoisted(() => {
  const encodedWav = new ArrayBuffer(0)
  const waveformBuffers: (AudioBuffer | null)[] = []
  return {
    trackNodesMap: new Map(),
    togglePlay: vi.fn(),
    stop: vi.fn(),
    playAuditionNote: vi.fn(),
    initOrUpdateLayerNodes: vi.fn(),
    renderTrackZoneAudio: vi.fn(),
    encodeWav: vi.fn(() => encodedWav),
    downloadAudioFile: vi.fn(),
    encodedWav,
    toastError: vi.fn(),
    waveformBuffers,
  }
})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { reason?: string }) =>
      options?.reason ? `${key}: ${options.reason}` : key,
  }),
}))

vi.mock('../../core/useStudioStore', () => ({
  useStudioStore: () => ({ featureMaps: { audio: null } }),
}))

vi.mock('../../core/useProjectConfig', () => ({
  useProjectConfig: () => ({
    autoSyncAudio: false,
    sceneMetadata: null,
    isAnalyzingScene: false,
    sceneAnalysisError: null,
    sceneAnalysisRevision: 0,
    updateConfig: vi.fn(),
    analyzeScene: vi.fn(),
  }),
}))

vi.mock('./AiSongRecreator', () => ({
  default: (props: { activeLayerId: string }) => (
    <div data-testid="audio-ai-session">{props.activeLayerId}</div>
  ),
}))

vi.mock('./hooks/useAudioEngine', () => ({
  useAudioEngine: () => ({
    isPlaying: false,
    currentStep: 0,
    activeZoneIndex: 0,
    loopCurrentZoneOnly: true,
    setLoopCurrentZoneOnly: vi.fn(),
    togglePlay,
    stop,
    playAuditionNote,
    initOrUpdateLayerNodes,
    masterMeter: null,
    trackNodesMap,
  }),
}))

vi.mock('tone', () => ({
  getTransport: () => ({ bpm: { value: 120 } }),
}))

vi.mock('./audioExport', () => ({
  renderTrackZoneAudio,
  encodeWav,
  downloadAudioFile,
}))

vi.mock('./WaveformDisplay', () => ({
  default: (props: { audioBuffer: AudioBuffer | null }) => {
    waveformBuffers.push(props.audioBuffer)
    return null
  },
}))

vi.mock('react-hot-toast', () => ({
  toast: {
    error: toastError,
    success: vi.fn(),
  },
}))

describe('AudioMixer workspace modes', () => {
  it('hosts MIDI and text-model tools in the AI Tools panel', async () => {
    render(
      <>
        <AudioMixer />
        <AudioAiTools />
      </>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('audio-ai-session').textContent).toBe(DEFAULT_AUDIO_LAYERS[0].id)
    })
    expect(screen.queryByRole('button', { name: 'editor.openMidiTemplates' })).toBeNull()
  })

  it('shows elapsed zero-time and gives the console the full dock workspace', () => {
    const { container } = render(<AudioMixer />)
    expect(screen.getByText(/TIME: 0:00/)).toBeTruthy()
    expect(container.querySelectorAll('.dock-panel').length).toBe(2)
    const addSection = screen.getByRole('button', { name: 'editor.addSongSection' })
    expect(addSection.textContent).toContain('editor.sectionLabel')

    fireEvent.click(screen.getByRole('button', { name: 'Mixer' }))

    expect(container.querySelectorAll('.dock-panel').length).toBe(1)
    expect(container.querySelector('.dock-split')).toBeNull()
    expect(screen.getByText('Console Mixer')).toBeTruthy()
    expect(screen.queryByText('Track Detail')).toBeNull()
  })

  it('toggles transport once per Space press without stealing control input', () => {
    togglePlay.mockClear()
    render(<AudioMixer />)

    const initialPress = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      code: 'Space',
      key: ' ',
    })
    fireEvent(document.body, initialPress)

    expect(initialPress.defaultPrevented).toBe(true)
    expect(togglePlay).toHaveBeenCalledOnce()

    const repeatedPress = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      code: 'Space',
      key: ' ',
      repeat: true,
    })
    fireEvent(document.body, repeatedPress)
    const button = document.createElement('button')
    document.body.appendChild(button)
    const buttonPress = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      code: 'Space',
      key: ' ',
    })
    fireEvent(button, buttonPress)
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'plaintext-only')
    document.body.appendChild(editable)
    fireEvent.keyDown(editable, {
      bubbles: true,
      cancelable: true,
      code: 'Space',
      key: ' ',
    })

    expect(buttonPress.defaultPrevented).toBe(false)
    expect(repeatedPress.defaultPrevented).toBe(true)
    expect(togglePlay).toHaveBeenCalledOnce()

    button.remove()
    editable.remove()
  })

  it('applies automation to the exact selected steps and preserves surrounding values', () => {
    const zone = DEFAULT_SONG_ZONES[0]
    const lane: AudioAutomationLane = {
      id: 'existing-pan',
      zoneId: zone.id,
      target: 'track.pan',
      points: [
        { step: 0, value: -0.5 },
        { step: 2, value: 0 },
        { step: 8, value: 0.5 },
      ],
    }
    const otherZoneLane: AudioAutomationLane = {
      id: 'other-zone-pan',
      zoneId: DEFAULT_SONG_ZONES[1].id,
      target: 'track.pan',
      points: [{ step: 2, value: -0.75 }],
    }
    const otherTargetLane: AudioAutomationLane = {
      id: 'volume-lane',
      zoneId: zone.id,
      target: 'track.volume',
      points: [{ step: 2, value: -12 }],
    }
    const layer = {
      ...DEFAULT_AUDIO_LAYERS[1],
      automation: [lane, otherZoneLane, otherTargetLane],
    }
    const originalBefore = getAudioAutomationValue(lane, 1, 0)
    const originalAfter = getAudioAutomationValue(lane, 5, 0)

    const updated = applyAudioAutomationRange(
      layer,
      zone,
      'track.pan',
      { startStep: 2, endStep: 4 },
      0.8,
    )
    const updatedLane = updated.automation?.find(item => item.id === lane.id)

    expect(updatedLane).toBeDefined()
    expect(getAudioAutomationValue(updatedLane, 1, 0)).toBe(originalBefore)
    expect(getAudioAutomationValue(updatedLane, 2, 0)).toBe(0.8)
    expect(getAudioAutomationValue(updatedLane, 3, 0)).toBe(0.8)
    expect(getAudioAutomationValue(updatedLane, 4, 0)).toBe(0.8)
    expect(getAudioAutomationValue(updatedLane, 5, 0)).toBe(originalAfter)
    expect(updated.automation?.[1]).toBe(otherZoneLane)
    expect(updated.automation?.[2]).toBe(otherTargetLane)
    expect(layer.automation?.[0].points).toEqual([
      { step: 0, value: -0.5 },
      { step: 2, value: 0 },
      { step: 8, value: 0.5 },
    ])
  })

  it('applies a single-step automation range at the final zone step', () => {
    const zone = DEFAULT_SONG_ZONES[0]
    const layer = DEFAULT_AUDIO_LAYERS[1]
    const lastStep = zone.lengthSteps - 1
    const updated = applyAudioAutomationRange(
      layer,
      zone,
      'track.pan',
      { startStep: lastStep, endStep: lastStep },
      0.6,
    )
    const lane = updated.automation?.find(item =>
      item.zoneId === zone.id && item.target === 'track.pan',
    )

    expect(getAudioAutomationValue(lane, lastStep - 1, layer.pan)).toBe(layer.pan)
    expect(getAudioAutomationValue(lane, lastStep, layer.pan)).toBe(0.6)
    expect(getAudioAutomationValue(lane, lastStep + 1, layer.pan)).toBe(layer.pan)
  })

  it('applies automation only to selected tracks in the active zone', () => {
    const { container } = render(<AudioMixer />)
    const trackRows = container.querySelectorAll('[data-audio-timeline-grid="track"]')
    fireEvent.click(trackRows[0])
    fireEvent.click(trackRows[1], { shiftKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'editor.tabAutomation' }))
    fireEvent.click(screen.getByRole('button', { name: 'editor.automation.apply' }))

    expect(container.querySelectorAll(
      'svg[aria-label="editor.automation.targets.reverbWet automation"]',
    )).toHaveLength(2)
  })

  it('renders and downloads the selected track and active zone', async () => {
    renderTrackZoneAudio.mockReset()
    encodeWav.mockClear()
    downloadAudioFile.mockClear()
    waveformBuffers.length = 0
    const renderedBuffer: AudioBuffer = {
      duration: 1 / 48_000,
      length: 1,
      numberOfChannels: 1,
      sampleRate: 48_000,
      getChannelData: () => new Float32Array([0]),
      copyFromChannel: () => {},
      copyToChannel: () => {},
    }
    renderTrackZoneAudio.mockImplementation(async () => renderedBuffer)

    const { container } = render(<AudioMixer />)
    const tracks = container.querySelectorAll('[data-audio-timeline-grid="track"]')
    fireEvent.click(tracks[1])

    const ruler = container.querySelector('[data-audio-timeline-grid="ruler"]')
    const verse = Array.from(ruler?.querySelectorAll('.audio-zone-block') ?? [])
      .find(zone => zone.textContent?.includes('Verse'))
    if (!verse) throw new Error('Expected the Verse zone in the timeline ruler.')
    fireEvent.click(verse)

    fireEvent.click(screen.getByRole('button', { name: 'editor.tabWaveform' }))
    fireEvent.click(screen.getByRole('button', { name: 'editor.renderSectionWav' }))

    await waitFor(() => expect(renderTrackZoneAudio).toHaveBeenCalledOnce())
    expect(renderTrackZoneAudio).toHaveBeenCalledWith(
      expect.objectContaining({ id: DEFAULT_AUDIO_LAYERS[1].id }),
      expect.objectContaining({ id: DEFAULT_SONG_ZONES[1].id }),
      120,
    )
    expect(encodeWav).toHaveBeenCalledWith(renderedBuffer)
    expect(downloadAudioFile).toHaveBeenCalledWith(
      encodedWav,
      expect.stringContaining('verse'),
      'audio/wav',
    )
    await waitFor(() => {
      expect(waveformBuffers[waveformBuffers.length - 1]).toBe(renderedBuffer)
    })
  })

  it('surfaces render failures and does not download a missing render', async () => {
    renderTrackZoneAudio.mockReset()
    encodeWav.mockClear()
    downloadAudioFile.mockClear()
    toastError.mockClear()
    waveformBuffers.length = 0
    renderTrackZoneAudio.mockRejectedValue(new Error('offline render failed'))

    render(<AudioMixer />)
    fireEvent.click(screen.getByRole('button', { name: 'editor.tabWaveform' }))
    fireEvent.click(screen.getByRole('button', { name: 'editor.renderSectionWav' }))

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(
      'editor.renderSectionWavFailed: offline render failed',
    ))
    expect(encodeWav).not.toHaveBeenCalled()
    expect(downloadAudioFile).not.toHaveBeenCalled()
    expect(waveformBuffers[waveformBuffers.length - 1]).toBeNull()
  })
})
