import { useEffect } from 'react';
import { useTheme } from './hooks/useTheme';
import { DashboardPage } from './pages/DashboardPage';
import { HomePage } from './pages/HomePage';
import { PricingPage } from './pages/PricingPage';
import { RoutePreviewPage } from './pages/RoutePreviewPage';
import { navigate, useRouteLocation } from './router';

export default function App() {
  const { pathname } = useRouteLocation();
  const { theme, toggleTheme } = useTheme();

  // Handle Supabase OAuth callback hashes automatically and route into /dashboard
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash.includes('access_token=')) {
      if (pathname !== '/dashboard') {
        navigate(`/dashboard${window.location.hash}`);
      }
    }
  }, [pathname]);

  if (pathname === '/') {
    return <HomePage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/pricing') {
    return <PricingPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/dashboard') {
    return <DashboardPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  return <RoutePreviewPage pathname={pathname} theme={theme} onToggleTheme={toggleTheme} />;
}
