import { useEffect, useState, useSyncExternalStore } from 'react';

/** useState that is remembered in localStorage. */
export function useStoredState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage full or disabled */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

export type Theme = 'light' | 'dark';

// One theme for every screen: changing it anywhere updates them all.
let theme: Theme = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem('pref_theme') || 'null');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* ignore */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
})();
const themeListeners = new Set<() => void>();
function applyTheme() {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
}
applyTheme();

export function setTheme(next: Theme) {
  theme = next;
  try {
    localStorage.setItem('pref_theme', JSON.stringify(next));
  } catch {
    /* ignore */
  }
  applyTheme();
  themeListeners.forEach((l) => l());
}

export function useTheme() {
  const current = useSyncExternalStore(
    (l) => (themeListeners.add(l), () => themeListeners.delete(l)),
    () => theme,
  );
  return [current, () => setTheme(current === 'dark' ? 'light' : 'dark')] as const;
}

// ---------------- Appearance (colour and text size), shared by every screen ----------------

export const ACCENTS = [
  { name: 'Indigo', value: '#4f46e5' },
  { name: 'Blue', value: '#2563eb' },
  { name: 'Teal', value: '#0d9488' },
  { name: 'Green', value: '#16a34a' },
  { name: 'Orange', value: '#ea580c' },
  { name: 'Rose', value: '#e11d48' },
  { name: 'Purple', value: '#9333ea' },
  { name: 'Slate', value: '#475569' },
];

export type TextSize = 'small' | 'normal' | 'large';
export interface Appearance {
  accent: string;
  textSize: TextSize;
}

const APPEARANCE_KEY = 'pref_appearance';
const DEFAULT_APPEARANCE: Appearance = { accent: ACCENTS[0].value, textSize: 'normal' };
let appearance: Appearance = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || 'null');
    return { ...DEFAULT_APPEARANCE, ...(saved || {}) };
  } catch {
    return DEFAULT_APPEARANCE;
  }
})();
const listeners = new Set<() => void>();

function applyAppearance(a: Appearance) {
  const root = document.documentElement;
  const accent = /^#[0-9a-f]{6}$/i.test(a.accent) ? a.accent : DEFAULT_APPEARANCE.accent;
  root.style.setProperty('--color-accent', accent);
  root.style.setProperty('--color-accent-hover', `color-mix(in srgb, ${accent} 82%, black)`);
  root.style.fontSize = a.textSize === 'large' ? '17.5px' : a.textSize === 'small' ? '14.5px' : '';
}
applyAppearance(appearance);

export function setAppearance(patch: Partial<Appearance>) {
  appearance = { ...appearance, ...patch };
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearance));
  } catch {
    /* storage full or disabled */
  }
  applyAppearance(appearance);
  listeners.forEach((l) => l());
}

export function useAppearance() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => appearance,
  );
}
