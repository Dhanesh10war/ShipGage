import { BRAND } from '../../config/brand';

const FAQ_ROWS = [
  {
    q: `How does ${BRAND.name} prevent single-run CI flakiness?`,
    a: 'Any failure observed during exploration is re-executed from a clean session across two isolated browser contexts. Only issues reproducing 2/2 times escalate as blocking VERIFIED_DEFECT findings.',
  },
  {
    q: 'Are generated Playwright test files locked into any proprietary SDK?',
    a: 'No. Every exported regression file imports standard @playwright/test with semantic ARIA locators and test.step() blocks ready to commit straight into your repository.',
  },
  {
    q: 'How are authenticated cookies and 2FA seeds protected?',
    a: 'Uploaded Playwright storageState JSON and TOTP seeds are wrapped with AES-GCM-256 encryption, decrypted only inside ephemeral workers, and scrubbed from persisted logs and share links.',
  },
  {
    q: 'Can ShipGage run inside private VPC CI runners or local terminals?',
    a: `Yes. Run npx ${BRAND.cliBin} --url https://staging.internal directly inside GitHub Actions or local development machines, or deploy self-hosted workers via Docker, Fly, or Kubernetes.`,
  },
] as const;

/**
 * Native details/summary FAQ rows separated by 1px hairlines with a CSS-only plus-to-minus glyph.
 */
export function FaqBand() {
  return (
    <div className="divide-y divide-forge-border border-y border-forge-border">
      {FAQ_ROWS.map((item) => (
        <details key={item.q} className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-[22px] text-[15px] font-normal text-forge-ink transition-colors hover:text-[#6366F1] [&::-webkit-details-marker]:hidden">
            <span>{item.q}</span>
            <span className="faq-plus text-forge-muted" aria-hidden="true" />
          </summary>
          <p className="max-w-[68ch] pb-[22px] text-[14px] font-light leading-[1.65] text-forge-muted">
            {item.a}
          </p>
        </details>
      ))}
    </div>
  );
}
