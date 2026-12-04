// Preset bookkeeping: built-in + user presets, naming, import/export. Pure functions.

import { BUILTIN_PRESETS, DEFAULT_PRESET_ID, builtinPreset, cloneSettings, normalizeSettings } from './settings.js';

export const EXPORT_APP = 'tidyreader';
export const EXPORT_VERSION = 1;

export const isBuiltin = (id) => typeof id === 'string' && id.startsWith('builtin:');

/** Looks a preset up by id in built-ins first, then in the user's map. */
export function findPreset(id, userPresets) {
  return builtinPreset(id) || (userPresets && userPresets[id]
    ? { ...userPresets[id], settings: normalizeSettings(userPresets[id].settings) }
    : null);
}

/** [{ id, name, builtin }] with built-ins first, then user presets by name. */
export function listPresets(userPresets) {
  const mine = Object.values(userPresets || {})
    .map((p) => ({ id: p.id, name: p.name, builtin: false }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return [...BUILTIN_PRESETS.map((p) => ({ id: p.id, name: p.name, builtin: true })), ...mine];
}

/** "Name", then "Name (2)", "Name (3)" ... so names stay unique (case-insensitive). */
export function uniqueName(wanted, userPresets, ignoreId = null) {
  const base = (wanted || '').trim().slice(0, 60) || 'Untitled preset';
  const taken = new Set(
    [...BUILTIN_PRESETS.map((p) => p.name), ...Object.values(userPresets || {}).filter((p) => p.id !== ignoreId).map((p) => p.name)]
      .map((n) => n.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function newPresetId() {
  return 'user:' + crypto.randomUUID();
}

export function makePreset(name, settings, userPresets) {
  return {
    id: newPresetId(),
    name: uniqueName(name, userPresets),
    settings: cloneSettings(settings),
    updated: Date.now(),
  };
}

export function serializeExport(presets) {
  return JSON.stringify(
    {
      app: EXPORT_APP,
      version: EXPORT_VERSION,
      presets: presets.map((p) => ({ name: p.name, settings: normalizeSettings(p.settings) })),
    },
    null,
    2,
  );
}

/** Parses an export file. Throws an Error with a readable message for anything that is not one. */
export function parseImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error('That file is not valid JSON.');
  }
  if (!data || data.app !== EXPORT_APP || !Array.isArray(data.presets)) {
    throw new Error('That file is not a TidyReader preset export.');
  }
  const out = data.presets
    .filter((p) => p && typeof p.name === 'string' && p.settings && typeof p.settings === 'object')
    .slice(0, 200)
    .map((p) => ({ name: p.name, settings: normalizeSettings(p.settings) }));
  if (!out.length) throw new Error('That file does not contain any presets.');
  return out;
}

/** Adds imported presets to a copy of the user's map. Returns { presets, added }. */
export function addImported(userPresets, imported) {
  const presets = { ...userPresets };
  const added = [];
  for (const item of imported) {
    const preset = makePreset(item.name, item.settings, presets);
    presets[preset.id] = preset;
    added.push(preset);
  }
  return { presets, added };
}

export { DEFAULT_PRESET_ID };
