// Colour themes, shared by every GameAssetStudio app (values in ../themes.css). Saved as "gas-theme";
// inside the studio the tab bar sets it for every tab and the picker here is hidden.
export const THEMES = [
  { id: 'weave', name: 'Weave' },
  { id: 'classic', name: 'Classic' },
  { id: 'cyberpunk', name: 'Cyberpunk' },
  { id: 'fantasy', name: 'Fantasy' },
  { id: 'ege', name: 'EGE' },
] as const;
export type Theme = (typeof THEMES)[number]['id'];

const KEY = 'gas-theme';
export const isTheme = (x: unknown): x is Theme => THEMES.some((t) => t.id === x);

export function getTheme(): Theme {
  try { const s = localStorage.getItem(KEY); if (isTheme(s)) return s; } catch { /* storage blocked */ }
  return 'weave';
}

export function setTheme(t: Theme): void {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* only for this visit */ }
}
