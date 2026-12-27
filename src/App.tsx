import { useEffect } from 'react';
import { useTheme } from './hooks/useTheme';
import { AuthPage } from './pages/AuthPage';
import { BillingPage } from './pages/BillingPage';
import { DashboardPage } from './pages/DashboardPage';
import { DemoPage } from './pages/DemoPage';
import { DocsPage } from './pages/DocsPage';
import { Error500Page } from './pages/Error500Page';
import { FeaturesPage } from './pages/FeaturesPage';
import { HomePage } from './pages/HomePage';
import { LegalPage } from './pages/LegalPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { PlatformPage } from './pages/PlatformPage';
import { PricingPage } from './pages/PricingPage';
import { SecurityPage } from './pages/SecurityPage';
import { SettingsPage } from './pages/SettingsPage';
import { SharePage } from './pages/SharePage';
import { extractShareTokenFromPath, navigate, useRouteLocation } from './router';
import { isFeatureEnabled } from './lib/featureFlags';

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

  if (pathname === '/platform') {
    return <PlatformPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/features') {
    return <FeaturesPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/docs') {
    return <DocsPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/security') {
    return <SecurityPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/500') {
    return <Error500Page theme={theme} onToggleTheme={toggleTheme} />;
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

  if (pathname === '/cookies') {
    return <LegalPage topic="cookies" theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/refunds') {
    return <LegalPage topic="refunds" theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/login') {
    return <AuthPage mode="login" theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/signup') {
    return <AuthPage mode="signup" theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/onboarding') {
    return <OnboardingPage />;
  }

  if (pathname === '/settings') {
    return <SettingsPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/settings/billing') {
    return <BillingPage />;
  }

  const shareToken = extractShareTokenFromPath(pathname);
  if (shareToken && isFeatureEnabled('FF_SHARE')) {
    return <SharePage token={shareToken} theme={theme} onToggleTheme={toggleTheme} />;
  }

  if (pathname === '/dashboard') {
    return <DashboardPage theme={theme} onToggleTheme={toggleTheme} />;
  }

  return <NotFoundPage pathname={pathname} theme={theme} onToggleTheme={toggleTheme} />;
}
