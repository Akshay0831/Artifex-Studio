import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import AudioLayersManager from './AudioLayersManager'
import { DEFAULT_AUDIO_LAYERS, DEFAULT_SONG_ZONES } from './types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe('AudioLayersManager timeline ruler', () => {
  it('aligns bar and beat markers to the shared track grid, including a partial final bar', () => {
    const zones = [
      { ...DEFAULT_SONG_ZONES[0], id: 'zone-start', startStep: 0, lengthSteps: 32 },
      { ...DEFAULT_SONG_ZONES[0], id: 'zone-tail', startStep: 130, lengthSteps: 3 },
    ]
    const { container } = render(
      <AudioLayersManager
        layers={DEFAULT_AUDIO_LAYERS}
        zones={zones}
        selectedLayerIds={[DEFAULT_AUDIO_LAYERS[0].id]}
        activeZoneId={zones[0].id}
        selectionRange={{ startStep: 0, endStep: 31 }}
        currentStep={0}
        isPlaying={false}
        onSelectLayer={vi.fn()}
        onSelectZone={vi.fn()}
        onUpdateLayer={vi.fn()}
        onAddLayer={vi.fn()}
        onDeleteLayer={vi.fn()}
        onAddZone={vi.fn()}
        onUpdateZones={vi.fn()}
      />,
    )

    const ruler = screen.getByRole('group', { name: 'Song timeline ruler' })
    const bars = ruler.querySelectorAll('[data-audio-timeline-bar]')
    const firstBar = bars[0] as HTMLElement
    const secondBar = bars[1] as HTMLElement
    const secondBeat = firstBar.querySelector(
      '[data-audio-timeline-beat="2"]',
    ) as HTMLElement
    const grids = container.querySelectorAll('[data-audio-timeline-grid]')

    expect(bars.length).toBe(9)
    expect(firstBar.style.left).toBe('0px')
    expect(secondBar.style.left).toBe('384px')
    expect(secondBeat.style.left).toBe('96px')
    expect(grids.length).toBe(DEFAULT_AUDIO_LAYERS.length + 1)
    expect(grids[0].getAttribute('style')).toContain('384px 100%, 96px 100%, 24px 100%')
    expect(grids[1].getAttribute('style')).toContain('384px 100%, 96px 100%, 24px 100%')
  })
})
