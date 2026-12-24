import { useEffect, useState } from 'react';

export function currentPath(): string {
  const h = window.location.hash.replace(/^#/, '');
  return h || '/';
}

/*
 * Android's back button closes an open sheet instead of leaving the screen. While any sheet is open,
 * one extra history entry sits on top; going back pops it and we close the topmost sheet.
 */
const sheets: (() => void)[] = [];
let ownBack = false;
let afterBack: (() => void) | null = null;
let syncTimer = 0;
const guarded = () => !!window.history.state?.sheet;

function popGuard(then: (() => void) | null = null) {
  if (then) afterBack = then;
  if (ownBack) return;
  ownBack = true;
  window.history.back();
}

/** Deferred so that one sheet closing as another opens counts as no change. */
function syncGuard() {
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    if (ownBack) return;
    if (sheets.length && !guarded()) window.history.pushState({ sheet: true }, '');
    else if (!sheets.length && guarded()) popGuard();
  });
}

export function openSheet(close: () => void): () => void {
  sheets.push(close);
  syncGuard();
  return () => {
    sheets.splice(sheets.indexOf(close), 1);
    syncGuard();
  };
}

if (typeof window !== 'undefined') {
  if (guarded()) window.history.replaceState(null, '');
  window.addEventListener('popstate', () => {
    if (ownBack) {
      ownBack = false;
      const next = afterBack;
      afterBack = null;
      next?.();
    } else if (sheets.length && !guarded()) sheets[sheets.length - 1]();
    syncGuard();
  });
}

export function navigate(path: string, replace = false): void {
  const go = () => {
    const url = `#${path}`;
    if (replace) window.history.replaceState(null, '', url);
    else window.history.pushState(null, '', url);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
  if (guarded() || ownBack) popGuard(go);
  else go();
}

export function back(fallback = '/'): void {
  if (window.history.length > 1) window.history.back();
  else navigate(fallback, true);
}

export function useRoute(): string {
  const [path, setPath] = useState(currentPath());
  useEffect(() => {
    const on = () => setPath(currentPath());
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('popstate', on);
    };
  }, []);
  return path;
}

/** Matches "/templates/:id" style patterns. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean);
  const a = path.split('?')[0].split('/').filter(Boolean);
  if (p.length !== a.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) out[p[i].slice(1)] = decodeURIComponent(a[i]);
    else if (p[i] !== a[i]) return null;
  }
  return out;
}
