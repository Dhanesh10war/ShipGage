import { FileText, Lock, ShieldCheck, X } from 'lucide-react';
import { BRAND } from '../config/brand';
import { useModalAccessibility } from '../hooks/useModalAccessibility';

export type LegalTopic = 'terms' | 'privacy' | 'security';

interface LegalModalProps {
  topic: LegalTopic | null;
  onClose: () => void;
}

export function LegalModal({ topic, onClose }: LegalModalProps) {
  const dialogRef = useModalAccessibility(Boolean(topic), onClose);
  if (!topic) return null;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div className="modal-panel-enter panel-surface w-full max-w-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-forge-border px-5 py-4">
          <div className="flex items-center gap-2">
            {topic === 'security' ? (
              <ShieldCheck className="h-4 w-4 text-forge-accent" />
            ) : topic === 'privacy' ? (
              <Lock className="h-4 w-4 text-forge-accent" />
            ) : (
              <FileText className="h-4 w-4 text-forge-accent" />
            )}
            <h2
              id="legal-modal-title"
              className="text-base font-semibold capitalize text-forge-ink"
            >
              {BRAND.name} {topic} Policy &amp; Compliance
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal policy modal"
            className="rounded-[3px] p-1 text-forge-muted transition hover:bg-forge-elevated hover:text-forge-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-3 overflow-y-auto p-5 text-xs leading-relaxed text-forge-muted">
          {topic === 'security' && (
            <>
              <p className="font-semibold text-forge-ink">Security &amp; Infrastructure Controls</p>
              <ul className="list-disc space-y-1.5 pl-4">
                <li>
                  All Playwright browser audits run inside isolated Chromium contexts with private
                  IP, metadata (`169.254.169.254`), and DNS-rebinding SSRF request blocking.
                </li>
                <li>
                  Stored authentication cookies &amp; TOTP secrets are AES-GCM-256 encrypted (or
                  envelope-KMS wrapped) prior to persistence.
                </li>
                <li>
                  Destructive UI mutations (`Delete`, `Cancel`, `Drop`, `Revoke`) are halted
                  deterministically by default unless explicitly permitted per project.
                </li>
              </ul>
            </>
          )}
          {topic === 'privacy' && (
            <>
              <p className="font-semibold text-forge-ink">Privacy, Retention &amp; Subprocessors</p>
              <ul className="list-disc space-y-1.5 pl-4">
                <li>
                  {BRAND.name} captures DOM summaries, console/network errors, screenshots, traces,
                  and WebM replays strictly for authorized staging domains configured by your
                  workspace.
                </li>
                <li>
                  Media artifacts uploaded to private Cloudflare R2 buckets are served via
                  time-limited presigned URLs (`X-Amz-Expires`). Local workspace data and telemetry
                  opt-outs can be purged inside Settings &rarr; Privacy Controls, or via{' '}
                  <span className="font-mono text-forge-ink">
                    {!BRAND.supportEmail.startsWith('[TO FILL')
                      ? BRAND.supportEmail
                      : '[TO FILL: privacy@yourdomain.com]'}
                  </span>
                  .
                </li>
                <li>
                  Subprocessors: Supabase (multi-tenant Postgres &amp; Auth with RLS), Fly.io
                  (Chromium worker compute), Cloudflare R2 (encrypted artifact store), Stripe
                  (billing).
                </li>
              </ul>
            </>
          )}
          {topic === 'terms' && (
            <>
              <p className="font-semibold text-forge-ink">Terms of Service</p>
              <ul className="list-disc space-y-1.5 pl-4">
                <li>
                  Customers may only trigger {BRAND.name} crawls against staging, preview, or
                  production web properties they own or have explicit written authorization to test.
                </li>
                <li>
                  Monthly run quotas and concurrent Chromium limits apply per subscribed plan tier
                  (`Starter`, `Growth`, `Enterprise`).
                </li>
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
