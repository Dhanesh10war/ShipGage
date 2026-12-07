import { useEffect } from 'react';
import { useTheme } from './hooks/useTheme';
import { DashboardPage } from './pages/DashboardPage';
import { DemoPage } from './pages/DemoPage';
import { FeaturesPage } from './pages/FeaturesPage';
import { HomePage } from './pages/HomePage';
import { LegalPage } from './pages/LegalPage';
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

  if (pathname === '/features') {
    return <FeaturesPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/pricing') {
    return <PricingPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/demo') {
    return <DemoPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/terms') {
    return <LegalPage topic="terms" theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/privacy') {
    return <LegalPage topic="privacy" theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/dashboard') {
    return <DashboardPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  return <RoutePreviewPage pathname={pathname} theme={theme} onToggleTheme={toggleTheme} />;
}
