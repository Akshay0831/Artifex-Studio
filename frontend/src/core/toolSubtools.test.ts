import { describe, expect, it } from 'vitest';
import {
  findToolSubtoolByShortcut,
  resolveToolSubtools,
  type ToolSubtoolDefinition,
} from './toolSubtools';

const shapeSubtools: ToolSubtoolDefinition[] = [
  { subtoolId: 'rectangle', toolId: 'shape', name: 'Rectangle', shortcut: '1', enabled: true },
  { subtoolId: 'circle', toolId: 'shape', name: 'Circle', shortcut: '2', enabled: true },
  { subtoolId: 'triangle', toolId: 'shape', name: 'Triangle', shortcut: '3', enabled: true },
];

describe('Core tool subtool registry', () => {
  it('accepts one unique subtool per digit and resolves disabled subtools safely', () => {
    expect(resolveToolSubtools('shape', shapeSubtools)).toEqual({
      ok: true,
      subtools: shapeSubtools,
    });
    expect(findToolSubtoolByShortcut(shapeSubtools, '2')?.subtoolId).toBe('circle');

    const disabled = shapeSubtools.map((subtool, index) =>
      index === 1 ? { ...subtool, enabled: false } : subtool,
    );
    expect(findToolSubtoolByShortcut(disabled, '2')).toBeNull();
  });

  it('rejects duplicate IDs, shortcut collisions, and foreign tool IDs', () => {
    expect(resolveToolSubtools('shape', [shapeSubtools[0], shapeSubtools[0]]).ok).toBe(false);
    expect(resolveToolSubtools('shape', [
      shapeSubtools[0],
      { ...shapeSubtools[1], shortcut: '1' },
    ])).toEqual({
      ok: false,
      error: 'Duplicate subtool shortcut: 1.',
    });
    expect(resolveToolSubtools('shape', [
      { ...shapeSubtools[0], toolId: 'brush' },
    ]).ok).toBe(false);
  });
});
