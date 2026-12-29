import { useState, type FormEvent } from 'react';
import { BookOpen, HelpCircle, Keyboard, Send, Terminal, X } from 'lucide-react';
import { BRAND } from '../../config/brand';

const FEEDBACK_STORAGE_KEY = 'qaforge.feedback.v1';

export function HelpWidget() {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<'bug' | 'feature' | 'docs'>('feature');
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    try {
      const existing = JSON.parse(window.localStorage.getItem(FEEDBACK_STORAGE_KEY) || '[]');
      window.localStorage.setItem(
        FEEDBACK_STORAGE_KEY,
        JSON.stringify([
          {
            id: `fb-${Date.now()}`,
            category,
            message: message.trim(),
            createdAt: new Date().toISOString(),
          },
          ...existing,
        ])
      );
    } catch {
      // Ignore storage quota errors
    }
    setMessage('');
    setSubmitted(true);
  };

  return (
    <div className="relative flex justify-end border-t border-forge-border bg-forge-surface px-4 py-2.5 lg:fixed lg:bottom-4 lg:right-4 lg:z-40 lg:block lg:border-t-0 lg:bg-transparent lg:p-0">
      {open && (
        <div
          role="dialog"
          aria-label="Help and Feedback"
          className="modal-panel-enter panel-surface absolute bottom-12 right-4 z-50 w-80 overflow-hidden sm:w-96 lg:static lg:mb-2.5"
        >
          <div className="flex items-center justify-between border-b border-forge-border px-4 py-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-forge-accent" />
              <h2 className="text-xs font-semibold text-forge-ink">Help, CLI &amp; Feedback</h2>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close help widget"
              className="rounded-none p-1 text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="max-h-[70vh] space-y-3 overflow-y-auto p-4 text-xs">
            <div className="panel-inset p-3">
              <p className="flex items-center gap-1.5 font-semibold text-forge-ink">
                <Terminal className="h-3.5 w-3.5 text-sky-500" />
                <span>Private-VPC CLI Quick Start</span>
              </p>
              <code className="mt-1.5 block overflow-x-auto rounded-none bg-forge-surface px-2 py-1.5 font-mono text-[10px] text-forge-accent">
                npx {BRAND.cliBin} --url https://staging.app.com --fail-on-defect
              </code>
            </div>

            <div className="panel-inset p-3">
              <p className="flex items-center gap-1.5 font-semibold text-forge-ink">
                <Keyboard className="h-3.5 w-3.5 text-emerald-500" />
                <span>Keyboard Shortcuts</span>
              </p>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[11px] text-forge-muted">
                <span>Command Palette:</span>
                <kbd className="font-mono text-forge-ink">Ctrl / Cmd + K</kbd>
                <span>Switch Defects:</span>
                <kbd className="font-mono text-forge-ink">J / K</kbd>
                <span>Scrub Steps:</span>
                <kbd className="font-mono text-forge-ink">[ / ]</kbd>
              </div>
            </div>

            {submitted ? (
              <div className="rounded-none border border-emerald-700/35 bg-emerald-500/10 p-3 text-emerald-800 dark:text-emerald-200">
                <p className="font-semibold">Feedback Saved</p>
                <p className="mt-1 text-[11px]">
                  Thanks for helping prioritize the {BRAND.name} roadmap.
                </p>
                <button
                  type="button"
                  onClick={() => setSubmitted(false)}
                  className="mt-2 font-medium underline"
                >
                  Send another note
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-2 border-t border-forge-border pt-3">
                <div className="flex items-center justify-between">
                  <label htmlFor="help-feedback-msg" className="font-semibold text-forge-ink">
                    Send Product Feedback
                  </label>
                  <select
                    aria-label="Feedback category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as 'bug' | 'feature' | 'docs')}
                    className="h-7 rounded-none border border-forge-border bg-forge-bg px-1.5 text-[11px] text-forge-ink outline-none"
                  >
                    <option value="feature">Feature Idea</option>
                    <option value="bug">Bug Report</option>
                    <option value="docs">Docs / CLI</option>
                  </select>
                </div>
                <textarea
                  id="help-feedback-msg"
                  rows={2}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Request an integration, report an edge case, or share feedback..."
                  className="w-full rounded-none border border-forge-border bg-forge-bg p-2 text-xs text-forge-ink outline-none focus:border-forge-accent"
                />
                <button
                  type="submit"
                  className="btn-press inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-none bg-forge-accent text-xs font-semibold text-white hover:brightness-110"
                >
                  <Send className="h-3 w-3" />
                  <span>Submit Feedback</span>
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Help and Feedback"
        className="btn-press inline-flex h-8 items-center gap-1.5 rounded-none border border-forge-border bg-forge-surface px-3 text-xs font-medium text-forge-ink hover:border-forge-accent"
      >
        <HelpCircle className="h-3.5 w-3.5 text-forge-accent" />
        <span className="hidden sm:inline">Help &amp; Feedback</span>
      </button>
    </div>
  );
}
