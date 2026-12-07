import { useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { navigate } from '../router';
import {
  buildSupabaseOAuthUrl,
  getSupabaseConfig,
  isHostedSupabaseEnvConfigured,
  saveSupabaseConfig,
  saveSupabaseSession,
  signInToSupabase,
} from '../storage/supabaseClient';

interface AuthPageProps {
  mode: 'login' | 'signup';
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function AuthPage({ mode, theme, onToggleTheme }: AuthPageProps) {
  const existingCfg = getSupabaseConfig();
  const hostedEnv = isHostedSupabaseEnvConfigured();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [supabaseUrl, setSupabaseUrl] = useState(existingCfg?.url ?? '');
  const [anonKey, setAnonKey] = useState(existingCfg?.anonKey ?? '');
  const [showCustomSupabase, setShowCustomSupabase] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolveActiveConfig = () => {
    const cfg =
      supabaseUrl.trim() && anonKey.trim()
        ? { url: supabaseUrl.trim().replace(/\/+$/, ''), anonKey: anonKey.trim() }
        : getSupabaseConfig();
    if (cfg && supabaseUrl.trim() && anonKey.trim()) {
      saveSupabaseConfig(cfg);
    }
    return cfg;
  };

  const handleOAuth = (provider: 'github' | 'google') => {
    setError(null);
    const cfg = resolveActiveConfig();
    if (!cfg) {
      setError('Configure hosted or self-hosted Supabase URL & Anon Key first, or try Sandbox.');
      return;
    }
    const url = buildSupabaseOAuthUrl({
      config: cfg,
      provider,
      redirectTo: `${window.location.origin}/dashboard`,
    });
    window.location.assign(url);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cfg = resolveActiveConfig();
    if (!cfg) {
      setError(
        'Supabase tenant URL is not configured in this environment. Use Browser Sandbox below or enter credentials.'
      );
      return;
    }
    if (!email.trim() || !password) {
      setError('Enter both email and password.');
      return;
    }
    setBusy(true);
    try {
      const session = await signInToSupabase({
        config: cfg,
        email: email.trim(),
        password,
        mode: mode === 'signup' ? 'signup' : 'signin',
        orgName: workspaceName.trim() || undefined,
      });
      saveSupabaseSession(session);
      navigate(mode === 'signup' ? '/onboarding' : '/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <MarketingLayout currentPath={`/${mode}`} theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-14 sm:px-6">
        <div className="panel-surface mx-auto max-w-md p-6 sm:p-8">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-forge-border bg-forge-bg px-2.5 py-0.5 text-[11px] font-medium text-forge-muted">
              <Lock className="h-3 w-3 text-emerald-500" />
              <span>Workspace Access</span>
            </span>
            <AppLink
              to={mode === 'login' ? '/signup' : '/login'}
              className="text-xs font-medium text-forge-accent hover:underline"
            >
              {mode === 'login' ? 'Create account' : 'Sign in instead'}
            </AppLink>
          </div>

          <h1 className="mt-4 text-2xl font-bold tracking-tight text-forge-ink">
            {mode === 'login' ? 'Sign in to QAForge' : 'Create your QAForge workspace'}
          </h1>
          <p className="mt-1 text-xs text-forge-muted">
            {mode === 'login'
              ? 'Access saved targets, team CI API keys, and cloud replay artifacts.'
              : 'Set up your team workspace in under 2 minutes.'}
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => handleOAuth('github')}
              className="btn-press inline-flex h-9 items-center justify-center rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-semibold text-forge-ink hover:border-forge-accent"
            >
              Continue with GitHub
            </button>
            <button
              type="button"
              onClick={() => handleOAuth('google')}
              className="btn-press inline-flex h-9 items-center justify-center rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-semibold text-forge-ink hover:border-forge-accent"
            >
              Continue with Google
            </button>
          </div>

          <div className="my-5 flex items-center gap-3 text-[11px] text-forge-muted">
            <div className="h-px flex-1 bg-forge-border" />
            <span>or email</span>
            <div className="h-px flex-1 bg-forge-border" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-3 text-xs">
            {mode === 'signup' && (
              <div>
                <label htmlFor="auth-workspace" className="mb-1 block font-medium text-forge-ink">
                  Workspace Name (optional)
                </label>
                <input
                  id="auth-workspace"
                  type="text"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  placeholder="Acme Engineering"
                  className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="mb-1 block font-medium text-forge-ink">
                Work Email
              </label>
              <input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="mb-1 block font-medium text-forge-ink">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
              />
            </div>

            {!hostedEnv && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowCustomSupabase((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-forge-muted hover:text-forge-ink"
                >
                  <KeyRound className="h-3 w-3" />
                  <span>
                    {showCustomSupabase
                      ? 'Hide Supabase credentials'
                      : 'Self-hosted Supabase setup'}
                  </span>
                </button>
                {showCustomSupabase && (
                  <div className="mt-2 space-y-2 rounded-lg border border-forge-border bg-forge-bg/70 p-2.5">
                    <input
                      type="text"
                      aria-label="Supabase URL"
                      value={supabaseUrl}
                      onChange={(e) => setSupabaseUrl(e.target.value)}
                      placeholder="https://your-project.supabase.co"
                      className="h-8 w-full rounded border border-forge-border bg-forge-surface px-2.5 font-mono text-[11px] text-forge-ink outline-none"
                    />
                    <input
                      type="password"
                      aria-label="Supabase Anon Key"
                      value={anonKey}
                      onChange={(e) => setAnonKey(e.target.value)}
                      placeholder="eyJ..."
                      className="h-8 w-full rounded border border-forge-border bg-forge-surface px-2.5 font-mono text-[11px] text-forge-ink outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="btn-press inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60"
            >
              <span>
                {busy
                  ? 'Authenticating...'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Workspace Account'}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </form>

          <div className="mt-5 border-t border-forge-border pt-4 text-center">
            <AppLink
              to="/dashboard"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Skip login — Launch Browser Sandbox immediately</span>
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
