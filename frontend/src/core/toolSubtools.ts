export const TOOL_SUBTOOL_SCHEMA_VERSION = 1;

export interface ToolSubtoolDefinition {
  subtoolId: string;
  toolId: string;
  name: string;
  shortcut: '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';
  enabled: boolean;
}

export type ToolSubtoolResolution =
  | { ok: true; subtools: ToolSubtoolDefinition[] }
  | { ok: false; error: string };

export function resolveToolSubtools(
  toolId: string,
  candidates: readonly ToolSubtoolDefinition[],
): ToolSubtoolResolution {
  if (!/^[a-z0-9][a-z0-9.-]{0,63}$/.test(toolId)) {
    return { ok: false, error: 'Tool subtool registry has an invalid toolId.' };
  }

  const ids = new Set<string>();
  const shortcuts = new Set<string>();
  const subtools: ToolSubtoolDefinition[] = [];

  for (const candidate of candidates) {
    if (
      candidate.toolId !== toolId ||
      !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(candidate.subtoolId) ||
      candidate.name.trim().length < 1 ||
      candidate.name.length > 64 ||
      !/^[1-9]$/.test(candidate.shortcut)
    ) {
      return { ok: false, error: 'Tool subtool registry contains an invalid subtool.' };
    }
    if (ids.has(candidate.subtoolId)) {
      return { ok: false, error: `Duplicate subtoolId: ${candidate.subtoolId}.` };
    }
    if (shortcuts.has(candidate.shortcut)) {
      return { ok: false, error: `Duplicate subtool shortcut: ${candidate.shortcut}.` };
    }
    ids.add(candidate.subtoolId);
    shortcuts.add(candidate.shortcut);
    subtools.push({ ...candidate, name: candidate.name.trim() });
  }

  return { ok: true, subtools };
}

export function findToolSubtoolByShortcut(
  subtools: readonly ToolSubtoolDefinition[],
  key: string,
): ToolSubtoolDefinition | null {
  return subtools.find(subtool => subtool.enabled && subtool.shortcut === key) ?? null;
}
