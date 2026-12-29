import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, Lock } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { BRAND } from '../config/brand';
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
  const [acceptedPolicies, setAcceptedPolicies] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'signup' || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    const defectHash = params.get('d');
    if (ref === 'share' && defectHash) {
      void fetch('/api/attribution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref, defectIdHash: defectHash }),
      }).catch(() => {});
    }
  }, [mode]);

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
    const providerLabel = provider === 'github' ? 'GitHub' : 'Google';
    if (mode === 'signup' && !acceptedPolicies) {
      setError(
        `Before continuing with ${providerLabel}, confirm you are at least 18 years old and accept the Terms and Privacy Policy.`
      );
      return;
    }
    const cfg = resolveActiveConfig();
    if (!cfg) {
      setShowCustomSupabase(true);
      setError(
        `${providerLabel} OAuth requires a Supabase URL & Anon Key. Enter credentials below or open the Browser Sandbox.`
      );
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
    if (mode === 'signup' && !acceptedPolicies) {
      setError('Confirm you are at least 18 years old and accept the Terms and Privacy Policy.');
      return;
    }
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
            <span className="inline-flex items-center gap-1.5 rounded-none border border-forge-border bg-forge-bg px-2.5 py-0.5 font-mono text-[11px] font-light uppercase tracking-[0.08em] text-forge-muted">
              <Lock className="h-3 w-3 text-forge-accent" />
              <span>Workspace Access</span>
            </span>
            <AppLink
              to={mode === 'login' ? '/signup' : '/login'}
              className="text-xs font-medium text-forge-accent hover:underline"
            >
              {mode === 'login' ? 'Create account' : 'Sign in instead'}
            </AppLink>
          </div>

          <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-forge-ink">
            {mode === 'login' ? `Sign in to ${BRAND.name}` : `Create your ${BRAND.name} workspace`}
          </h1>
          <p className="mt-1 text-xs text-forge-muted">
            {mode === 'login'
              ? 'Access saved targets, team CI API keys, and cloud replay artifacts.'
              : 'Set up your team workspace in under 2 minutes.'}
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-none border border-rose-700/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => handleOAuth('github')}
              className="btn-press inline-flex h-9 items-center justify-center rounded-none border border-forge-border bg-forge-elevated px-3 text-xs font-semibold text-forge-ink hover:border-forge-accent"
            >
              Continue with GitHub
            </button>
            <button
              type="button"
              onClick={() => handleOAuth('google')}
              className="btn-press inline-flex h-9 items-center justify-center rounded-none border border-forge-border bg-forge-elevated px-3 text-xs font-semibold text-forge-ink hover:border-forge-accent"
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
                  placeholder="Platform Engineering"
                  className="h-9 w-full rounded-none border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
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
                placeholder="ops@yourcompany.com"
                className="h-9 w-full rounded-none border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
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
                placeholder="Enter password"
                className="h-9 w-full rounded-none border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
              />
            </div>

            {!hostedEnv && (
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowCustomSupabase((v) => !v)}
                  className="inline-flex h-8 items-center gap-1.5 text-[11px] text-forge-muted transition-colors hover:text-forge-ink"
                >
                  <KeyRound className="h-3 w-3" />
                  <span>
                    {showCustomSupabase
                      ? 'Hide Supabase credentials'
                      : 'Self-hosted Supabase setup'}
                  </span>
                </button>
                {showCustomSupabase && (
                  <div className="mt-2 space-y-2 rounded-none border border-forge-border bg-forge-bg p-2.5">
                    <input
                      type="text"
                      aria-label="Supabase URL"
                      value={supabaseUrl}
                      onChange={(e) => setSupabaseUrl(e.target.value)}
                      placeholder="https://your-project.supabase.co"
                      className="h-8 w-full rounded-none border border-forge-border bg-forge-surface px-2.5 font-mono text-[11px] text-forge-ink outline-none"
                    />
                    <input
                      type="password"
                      aria-label="Supabase Anon Key"
                      value={anonKey}
                      onChange={(e) => setAnonKey(e.target.value)}
                      placeholder="eyJ..."
                      className="h-8 w-full rounded-none border border-forge-border bg-forge-surface px-2.5 font-mono text-[11px] text-forge-ink outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            {mode === 'signup' && (
              <div className="space-y-2 pt-1 text-[11px] text-forge-muted">
                <label className="flex items-start gap-2">
                  <input
                    id="auth-accept-policies"
                    type="checkbox"
                    checked={acceptedPolicies}
                    onChange={(e) => setAcceptedPolicies(e.target.checked)}
                    className="mt-0.5 rounded-none border border-forge-border accent-forge-accent"
                  />
                  <span>
                    I am 18 or older and agree to the{' '}
                    <AppLink to="/terms" className="text-forge-accent underline">
                      Terms of Service
                    </AppLink>{' '}
                    and{' '}
                    <AppLink to="/privacy" className="text-forge-accent underline">
                      Privacy Policy
                    </AppLink>
                    .
                  </span>
                </label>

                <label className="flex items-start gap-2">
                  <input
                    id="auth-marketing-optin"
                    type="checkbox"
                    checked={marketingOptIn}
                    onChange={(e) => setMarketingOptIn(e.target.checked)}
                    className="mt-0.5 rounded-none border border-forge-border accent-forge-accent"
                  />
                  <span>
                    Optional: Send product changelog updates and early-access emails (unsubscribe
                    anytime).
                  </span>
                </label>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="btn-press inline-flex h-10 w-full items-center justify-center gap-2 rounded-none bg-forge-accent px-4 font-mono text-[11px] font-light uppercase tracking-[0.08em] text-white hover:brightness-110 active:bg-[#4338CA] disabled:opacity-60"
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
              className="inline-flex h-8 items-center gap-1.5 font-mono text-[11px] font-light uppercase tracking-[0.08em] text-forge-ink transition-colors hover:text-forge-accent"
            >
              <span>Skip login: Launch Browser Sandbox immediately</span>
              <ArrowRight className="h-3 w-3" />
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
