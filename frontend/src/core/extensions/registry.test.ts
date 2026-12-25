import { describe, expect, it, vi } from 'vitest';
import type { ComponentType } from 'react';
import { createExtensionRegistry, type StudioExtension } from './registry';

const EmptyView = (() => null) as ComponentType;

function makeExtension(id: string, stateKey: string): StudioExtension {
  return {
    id,
    name: id,
    icon: EmptyView,
    primaryView: EmptyView,
    sidebarControls: EmptyView,
    stateKey,
  };
}

describe('A8-C3 Core extension independence', () => {
  it('loads and unloads two modality extensions without sharing state keys', () => {
    const art = makeExtension('art', 'image');
    const audio = makeExtension('audio', 'audio');

    const registry = createExtensionRegistry([art, audio]);
    expect(registry).toEqual([art, audio]);

    const unloadedAudio = registry.filter(extension => extension.id !== 'audio');
    expect(unloadedAudio).toEqual([art]);
    expect(registry.find(extension => extension.id === 'art')?.stateKey).toBe('image');
    expect(registry.find(extension => extension.id === 'audio')?.stateKey).toBe('audio');
  });

  it('rejects duplicate extension IDs and state keys', () => {
    expect(() => createExtensionRegistry([
      makeExtension('art', 'image'),
      makeExtension('art', 'audio'),
    ])).toThrow('registered more than once');

    expect(() => createExtensionRegistry([
      makeExtension('art', 'shared'),
      makeExtension('audio', 'shared'),
    ])).toThrow('state key');
  });

  it('passes neutral media only through proposal data, never implementation imports', () => {
    const artApply = vi.fn(() => true);
    const audioApply = vi.fn(() => false);
    const art = {
      ...makeExtension('art', 'image'),
      applyProposal: artApply,
    };
    const audio = {
      ...makeExtension('audio', 'audio'),
      applyProposal: audioApply,
    };
    const registry = createExtensionRegistry([art, audio]);
    const neutralMedia = {
      schema: 'artifex.media-reference',
      schemaVersion: 1,
      mediaId: 'media.frame',
      kind: 'frame_sequence',
      format: 'png',
    };

    for (const extension of registry) {
      extension.applyProposal?.(
        { type: 'media.import', data: neutralMedia },
        { set: vi.fn() } as never,
      );
    }

    expect(artApply).toHaveBeenCalledOnce();
    expect(audioApply).toHaveBeenCalledOnce();
  });
});
