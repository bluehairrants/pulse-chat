// Eight built-in themes plus user-editable custom themes.
// Themes only change presentation; nothing here is security-relevant.

export const BUILT_IN_THEMES = [
  {
    id: 'midnight',
    name: 'Midnight',
    vars: {
      '--bg': '#0b141a', '--bg-soft': '#111b21', '--panel': '#202c33', '--panel-2': '#2a3942',
      '--text': '#e9edef', '--muted': '#8696a0', '--line': '#2a3942',
      '--accent': '#00a884', '--accent-ink': '#0b141a', '--bubble-in': '#202c33', '--bubble-out': '#005c4b',
    },
  },
  {
    id: 'daylight',
    name: 'Daylight',
    vars: {
      '--bg': '#efeae2', '--bg-soft': '#f7f5f2', '--panel': '#ffffff', '--panel-2': '#f0f2f5',
      '--text': '#111b21', '--muted': '#667781', '--line': '#e0e0e0',
      '--accent': '#00a884', '--accent-ink': '#ffffff', '--bubble-in': '#ffffff', '--bubble-out': '#d9fdd3',
    },
  },
  {
    id: 'forest',
    name: 'Forest',
    vars: {
      '--bg': '#0d1a12', '--bg-soft': '#122318', '--panel': '#183324', '--panel-2': '#1f4130',
      '--text': '#e6f4ea', '--muted': '#8fae9b', '--line': '#1f4130',
      '--accent': '#4ade80', '--accent-ink': '#06210f', '--bubble-in': '#183324', '--bubble-out': '#166534',
    },
  },
  {
    id: 'ocean',
    name: 'Ocean',
    vars: {
      '--bg': '#071a26', '--bg-soft': '#0b2434', '--panel': '#123247', '--panel-2': '#17435c',
      '--text': '#e2f1f8', '--muted': '#7fa8bd', '--line': '#17435c',
      '--accent': '#38bdf8', '--accent-ink': '#04121a', '--bubble-in': '#123247', '--bubble-out': '#0e5c85',
    },
  },
  {
    id: 'grape',
    name: 'Grape',
    vars: {
      '--bg': '#150e1f', '--bg-soft': '#1d1429', '--panel': '#2a1d3d', '--panel-2': '#372752',
      '--text': '#f0e9f8', '--muted': '#a894bf', '--line': '#372752',
      '--accent': '#c084fc', '--accent-ink': '#180a24', '--bubble-in': '#2a1d3d', '--bubble-out': '#5b2d8e',
    },
  },
  {
    id: 'ember',
    name: 'Ember',
    vars: {
      '--bg': '#1a0f0b', '--bg-soft': '#241511', '--panel': '#35201a', '--panel-2': '#452a22',
      '--text': '#f8ece7', '--muted': '#bb968a', '--line': '#452a22',
      '--accent': '#fb923c', '--accent-ink': '#1f0d05', '--bubble-in': '#35201a', '--bubble-out': '#8a3a12',
    },
  },
  {
    id: 'slate',
    name: 'Slate',
    vars: {
      '--bg': '#0f172a', '--bg-soft': '#141f36', '--panel': '#1e293b', '--panel-2': '#2a3b52',
      '--text': '#e2e8f0', '--muted': '#94a3b8', '--line': '#2a3b52',
      '--accent': '#60a5fa', '--accent-ink': '#08111f', '--bubble-in': '#1e293b', '--bubble-out': '#1e40af',
    },
  },
  {
    id: 'rose',
    name: 'Rose',
    vars: {
      '--bg': '#1f1014', '--bg-soft': '#2a161b', '--panel': '#3a1f26', '--panel-2': '#4c2831',
      '--text': '#fbe9ed', '--muted': '#c495a2', '--line': '#4c2831',
      '--accent': '#fb7185', '--accent-ink': '#210a10', '--bubble-in': '#3a1f26', '--bubble-out': '#9f1239',
    },
  },
];

export const THEME_VARS = [
  '--bg', '--bg-soft', '--panel', '--panel-2', '--text',
  '--muted', '--line', '--accent', '--accent-ink', '--bubble-in', '--bubble-out',
];

export function themeById(id, customThemes = []) {
  return (
    BUILT_IN_THEMES.find((t) => t.id === id) ||
    customThemes.find((t) => t.id === id) ||
    BUILT_IN_THEMES[0]
  );
}

export function applyTheme(theme) {
  const root = document.documentElement;
  for (const [key, value] of Object.entries(theme.vars || {})) {
    if (key.startsWith('--') && typeof value === 'string') root.style.setProperty(key, value);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && theme.vars?.['--bg']) meta.setAttribute('content', theme.vars['--bg']);
}
