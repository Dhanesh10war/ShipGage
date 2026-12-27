import { PlatformPage } from './PlatformPage';

interface FeaturesPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function FeaturesPage({ theme, onToggleTheme }: FeaturesPageProps) {
  return <PlatformPage currentPath="/features" theme={theme} onToggleTheme={onToggleTheme} />;
}
