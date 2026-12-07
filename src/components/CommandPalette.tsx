import { useMemo, useState } from 'react';
import { Command, Moon, Play, Plus, Search, Settings2, Sun, Trash2, X } from 'lucide-react';
import { useModalAccessibility } from '../hooks/useModalAccessibility';

export interface CommandPaletteAction {
  id: string;
  label: string;
  hint?: string;
  section: string;
  keywords?: string;
  onSelect: () => void;
}

interface CommandPaletteProps {
  isOpen: boolean;
  theme: 'dark' | 'light';
  actions: CommandPaletteAction[];
  onClose: () => void;
}

export function CommandPalette({ isOpen, theme, actions, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const dialogRef = useModalAccessibility(isOpen, onClose);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.section.toLowerCase().includes(q) ||
        (a.keywords?.toLowerCase().includes(q) ?? false)
    );
  }, [actions, query]);

  if (!isOpen) return null;

  const activeIndex = filtered.length > 0 ? Math.min(selectedIndex, filtered.length - 1) : -1;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filtered.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      const chosen = filtered[activeIndex];
      onClose();
      chosen.onSelect();
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-16 backdrop-blur-sm"
    >
      <div className="panel-surface w-full max-w-xl overflow-hidden border-forge-border shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-forge-border px-4 py-3">
          <Search className="h-4 w-4 text-forge-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to project, trigger audit, switch theme, or export..."
            aria-label="Command search"
            className="flex-1 bg-transparent text-sm text-forge-ink placeholder:text-forge-muted outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="rounded p-1 text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-forge-muted">
              No matching commands for &quot;{query}&quot;.
            </div>
          ) : (
            <ul className="space-y-1">
              {filtered.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => {
                        onClose();
                        item.onSelect();
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent ${
                        isActive ? 'bg-forge-elevated text-forge-ink' : 'hover:bg-forge-elevated/70'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="text-forge-muted">
                          {item.id.includes('theme') ? (
                            theme === 'dark' ? (
                              <Sun className="h-3.5 w-3.5" />
                            ) : (
                              <Moon className="h-3.5 w-3.5" />
                            )
                          ) : item.id.includes('audit') || item.id.includes('demo') ? (
                            <Play className="h-3.5 w-3.5 text-forge-accent" />
                          ) : item.id.includes('new') ? (
                            <Plus className="h-3.5 w-3.5" />
                          ) : item.id.includes('clear') ? (
                            <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                          ) : item.id.includes('config') || item.id.includes('settings') ? (
                            <Settings2 className="h-3.5 w-3.5" />
                          ) : (
                            <Command className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div>
                          <p className="font-medium text-forge-ink">{item.label}</p>
                          <p className="text-[11px] text-forge-muted">{item.section}</p>
                        </div>
                      </div>
                      {item.hint && (
                        <kbd className="rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 font-mono text-[10px] text-forge-muted">
                          {item.hint}
                        </kbd>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-forge-border bg-forge-bg/60 px-4 py-2 text-[11px] text-forge-muted">
          <span>↑/↓ navigate · Enter run · J/K defects · [/] steps</span>
          <span>ESC to close</span>
        </div>
      </div>
    </div>
  );
}
