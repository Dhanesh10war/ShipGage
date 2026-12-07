import { useCallback, useEffect, useState } from 'react';

export type QAForgeRoutePath =
  | '/'
  | '/features'
  | '/pricing'
  | '/demo'
  | '/terms'
  | '/privacy'
  | '/login'
  | '/signup'
  | '/onboarding'
  | '/dashboard'
  | '/settings'
  | '/settings/billing';

const NAV_EVENT = 'qaforge:navigate';

export function normalizeRoutePath(rawPathname: string): string {
  const cleaned = rawPathname.replace(/\/+$/, '');
  return cleaned || '/';
}

export function navigate(to: string): void {
  if (typeof window === 'undefined') return;
  const targetUrl = new URL(to, window.location.origin);
  const next = `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`;
  window.history.pushState({}, '', next);
  window.dispatchEvent(new CustomEvent(NAV_EVENT));
  if (typeof navigator === 'undefined' || !navigator.userAgent.toLowerCase().includes('jsdom')) {
    if (typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0 });
    }
  }
}

export function useRouteLocation() {
  const [loc, setLoc] = useState(() => ({
    pathname:
      typeof window !== 'undefined' ? normalizeRoutePath(window.location.pathname) : '/dashboard',
    search: typeof window !== 'undefined' ? window.location.search : '',
  }));

  useEffect(() => {
    const sync = () => {
      setLoc({
        pathname: normalizeRoutePath(window.location.pathname),
        search: window.location.search,
      });
    };
    window.addEventListener('popstate', sync);
    window.addEventListener(NAV_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(NAV_EVENT, sync);
    };
  }, []);

  const go = useCallback((to: string) => navigate(to), []);

  return {
    pathname: loc.pathname,
    search: loc.search,
    navigate: go,
  };
}
