import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import AudioMixer from './AudioMixer'

const { trackNodesMap, togglePlay, stop, playAuditionNote, initOrUpdateLayerNodes } = vi.hoisted(() => ({
  trackNodesMap: new Map(),
  togglePlay: vi.fn(),
  stop: vi.fn(),
  playAuditionNote: vi.fn(),
  initOrUpdateLayerNodes: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('../../core/useStudioStore', () => ({
  useStudioStore: () => ({ featureMaps: { audio: null } }),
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

describe('AudioMixer workspace modes', () => {
  it('shows elapsed zero-time and gives the console the full dock workspace', () => {
    const { container } = render(<AudioMixer />)
    expect(screen.getByText(/TIME: 0:00/)).toBeTruthy()
    expect(container.querySelectorAll('.dock-panel').length).toBe(2)

    fireEvent.click(screen.getByRole('button', { name: 'Mixer' }))

    expect(container.querySelectorAll('.dock-panel').length).toBe(1)
    expect(container.querySelector('.dock-split')).toBeNull()
    expect(screen.getByText('Console Mixer')).toBeTruthy()
    expect(screen.queryByText('Track Detail')).toBeNull()
  })
})
