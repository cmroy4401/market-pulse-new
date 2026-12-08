// src/utils/nova/novaChartSettings.ts
import type { ChartType } from './novaChartHelpers';

export interface ChartSavedPrefs {
  timeframe: string;
  chartType: ChartType;
  theme: 'light' | 'dark';
  showTL: boolean;
  showFib: boolean;
  showNova: boolean;
  showPOI: boolean;
  showTrail: boolean;
  showPivots: boolean;
  showHUD: boolean;
  showStrat: boolean;
}

const PREFS_KEY = 'nova_chart_prefs_v1';

export function getDefaultChartPrefs(): ChartSavedPrefs {
  let legacyTheme: 'light' | 'dark' = 'light';
  try {
    if (localStorage.getItem('nova_theme') === 'dark') legacyTheme = 'dark';
  } catch {
    // ignore
  }
  return {
    timeframe: '5m',
    chartType: 'candle',
    theme: legacyTheme,
    showTL: true,
    showFib: true,
    showNova: true,
    showPOI: true,
    showTrail: false,
    showPivots: true,
    showHUD: true,
    showStrat: false,
  };
}

export function loadChartPrefs(): ChartSavedPrefs {
  const def = getDefaultChartPrefs();
  if (typeof window === 'undefined') return def;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return def;
    return {
      timeframe: typeof p.timeframe === 'string' ? p.timeframe : def.timeframe,
      chartType:
        p.chartType === 'candle' ||
        p.chartType === 'ha' ||
        p.chartType === 'line' ||
        p.chartType === 'area'
          ? p.chartType
          : def.chartType,
      theme: p.theme === 'dark' || p.theme === 'light' ? p.theme : def.theme,
      showTL: typeof p.showTL === 'boolean' ? p.showTL : def.showTL,
      showFib: typeof p.showFib === 'boolean' ? p.showFib : def.showFib,
      showNova: typeof p.showNova === 'boolean' ? p.showNova : def.showNova,
      showPOI: typeof p.showPOI === 'boolean' ? p.showPOI : def.showPOI,
      showTrail: typeof p.showTrail === 'boolean' ? p.showTrail : def.showTrail,
      showPivots: typeof p.showPivots === 'boolean' ? p.showPivots : def.showPivots,
      showHUD: typeof p.showHUD === 'boolean' ? p.showHUD : def.showHUD,
      showStrat: typeof p.showStrat === 'boolean' ? p.showStrat : def.showStrat,
    };
  } catch {
    return def;
  }
}

export function saveChartPrefs(prefs: ChartSavedPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    localStorage.setItem('nova_theme', prefs.theme);
  } catch {
    // ignore quota errors
  }
}

export function areChartPrefsEqual(a: ChartSavedPrefs, b: ChartSavedPrefs): boolean {
  return (
    a.timeframe === b.timeframe &&
    a.chartType === b.chartType &&
    a.theme === b.theme &&
    a.showTL === b.showTL &&
    a.showFib === b.showFib &&
    a.showNova === b.showNova &&
    a.showPOI === b.showPOI &&
    a.showTrail === b.showTrail &&
    a.showPivots === b.showPivots &&
    a.showHUD === b.showHUD &&
    a.showStrat === b.showStrat
  );
}