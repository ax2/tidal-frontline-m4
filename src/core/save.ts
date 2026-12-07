/** 存档：永久成长、通关记录、设置与战役快照。带版本与异常数据处理。 */
import type { Snapshot } from '../game/types';

export const SAVE_KEY = 'tidal-frontline-save';
export const SAVE_VERSION = 1;

export type QualityLevel = 'low' | 'medium' | 'high';

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  quality: QualityLevel;
  shake: boolean;
  damageNumbers: boolean;
  fxLevel: number;
}

export interface SaveData {
  v: number;
  research: { points: number; levels: Record<string, number> };
  records: {
    normalCleared: boolean;
    hardCleared: boolean;
    endlessBestWave: number;
    bestScore: { normal: number; hard: number; endless: number };
    bestTime: number | null;
  };
  challenges: Record<string, boolean>;
  settings: Settings;
  snapshot: Snapshot | null;
  tutorialDone: boolean;
  runs: number;
  wins: number;
  loadout: string | null;
}

export function defaultSettings(): Settings {
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return { master: 0.8, music: 0.6, sfx: 0.8, quality: coarse ? 'medium' : 'high', shake: true, damageNumbers: true, fxLevel: 1 };
}

export function defaultSave(): SaveData {
  return {
    v: SAVE_VERSION,
    research: { points: 0, levels: {} },
    records: { normalCleared: false, hardCleared: false, endlessBestWave: 0, bestScore: { normal: 0, hard: 0, endless: 0 }, bestTime: null },
    challenges: {},
    settings: defaultSettings(),
    snapshot: null,
    tutorialDone: false,
    runs: 0,
    wins: 0,
    loadout: null
  };
}

const num = (v: any, def: number, min = -Infinity, max = Infinity) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const bool = (v: any, def: boolean) => (typeof v === 'boolean' ? v : def);

/** 把任意输入清洗成合法存档；坏数据不会导致无法进入游戏。 */
export function sanitize(raw: any): { data: SaveData; reset: boolean } {
  const d = defaultSave();
  if (!raw || typeof raw !== 'object') return { data: d, reset: true };
  const versionOk = raw.v === SAVE_VERSION;
  // 设置始终保留（即使版本不同）
  const s = raw.settings || {};
  d.settings = {
    master: num(s.master, d.settings.master, 0, 1),
    music: num(s.music, d.settings.music, 0, 1),
    sfx: num(s.sfx, d.settings.sfx, 0, 1),
    quality: (['low', 'medium', 'high'].includes(s.quality) ? s.quality : d.settings.quality) as QualityLevel,
    shake: bool(s.shake, true),
    damageNumbers: bool(s.damageNumbers, true),
    fxLevel: num(s.fxLevel, 1, 0.4, 1.5)
  };
  if (!versionOk) return { data: d, reset: true };
  const r = raw.research || {};
  d.research.points = Math.floor(num(r.points, 0, 0, 999999));
  for (const [k, v] of Object.entries(r.levels || {})) {
    const n = Math.floor(num(v, 0, 0, 5));
    if (n > 0) d.research.levels[k] = n;
  }
  const rec = raw.records || {};
  d.records.normalCleared = bool(rec.normalCleared, false);
  d.records.hardCleared = bool(rec.hardCleared, false);
  d.records.endlessBestWave = Math.floor(num(rec.endlessBestWave, 0, 0, 9999));
  d.records.bestScore = {
    normal: Math.floor(num(rec.bestScore?.normal, 0, 0)),
    hard: Math.floor(num(rec.bestScore?.hard, 0, 0)),
    endless: Math.floor(num(rec.bestScore?.endless, 0, 0))
  };
  d.records.bestTime = rec.bestTime == null ? null : num(rec.bestTime, null as any, 0);
  for (const [k, v] of Object.entries(raw.challenges || {})) if (v === true) d.challenges[k] = true;
  d.tutorialDone = bool(raw.tutorialDone, false);
  d.runs = Math.floor(num(raw.runs, 0, 0));
  d.wins = Math.floor(num(raw.wins, 0, 0));
  d.loadout = typeof raw.loadout === 'string' ? raw.loadout : null;
  const snap = raw.snapshot;
  if (snap && typeof snap === 'object' && snap.v === 2 && Array.isArray(snap.towers)) {
    d.snapshot = snap as Snapshot;
  }
  return { data: d, reset: false };
}

export function loadSave(): { data: SaveData; reset: boolean; unavailable: boolean } {
  try {
    const txt = window.localStorage.getItem(SAVE_KEY);
    if (!txt) return { data: defaultSave(), reset: false, unavailable: false };
    return { ...sanitize(JSON.parse(txt)), unavailable: false };
  } catch {
    return { data: defaultSave(), reset: true, unavailable: false };
  }
}

export function writeSave(d: SaveData): boolean {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(d));
    return true;
  } catch {
    return false;
  }
}

export function clearSave() {
  try { window.localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
}
