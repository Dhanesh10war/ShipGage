import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

export interface DataTableColumn<T> {
  key: keyof T & string;
  label: string;
  align?: 'left' | 'right';
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  render?: (row: T) => ReactNode;
}

interface DataTableProps<T> {
  rows: readonly T[];
  columns: ReadonlyArray<DataTableColumn<T>>;
  getRowKey: (row: T) => string;
  filterPlaceholder?: string;
  filterBy?: (row: T, query: string) => boolean;
  caption?: string;
}

export function DataTable<T>({
  rows,
  columns,
  getRowKey,
  filterPlaceholder,
  filterBy,
  caption,
}: DataTableProps<T>) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const processed = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered =
      q && filterBy
        ? rows.filter((row) => filterBy(row, q))
        : q
          ? rows.filter((row) =>
              columns.some((col) =>
                String((row as Record<string, unknown>)[col.key] ?? '')
                  .toLowerCase()
                  .includes(q)
              )
            )
          : [...rows];

    if (!sortKey) return filtered;
    const col = columns.find((c) => c.key === sortKey);
    if (!col) return filtered;

    return [...filtered].sort((a, b) => {
      const av = col.sortValue
        ? col.sortValue(a)
        : String((a as Record<string, unknown>)[col.key] ?? '');
      const bv = col.sortValue
        ? col.sortValue(b)
        : String((b as Record<string, unknown>)[col.key] ?? '');
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [columns, filterBy, query, rows, sortDir, sortKey]);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  return (
    <div className="panel-surface overflow-hidden">
      {(filterPlaceholder || caption) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-4 py-3">
          {caption && (
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
              {caption}
            </span>
          )}
          {filterPlaceholder && (
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={filterPlaceholder}
              aria-label={filterPlaceholder}
              className="h-8 w-full max-w-xs rounded-[3px] border border-forge-border bg-forge-bg px-2.5 text-xs text-forge-ink placeholder:text-forge-muted outline-none focus:border-forge-accent"
            />
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-forge-border bg-forge-elevated/60 font-mono text-[11px] uppercase tracking-[0.1em] text-forge-muted">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`px-4 py-3 ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                >
                  {col.sortable ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={`inline-flex items-center gap-1 hover:text-forge-ink ${
                        col.align === 'right' ? 'flex-row-reverse' : ''
                      }`}
                    >
                      <span>{col.label}</span>
                      {sortKey === col.key &&
                        (sortDir === 'asc' ? (
                          <ArrowUp className="h-3 w-3 text-forge-accent" aria-hidden="true" />
                        ) : (
                          <ArrowDown className="h-3 w-3 text-forge-accent" aria-hidden="true" />
                        ))}
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-forge-border">
            {processed.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-4 py-6 text-center font-mono text-xs text-forge-muted"
                >
                  No matching rows found.
                </td>
              </tr>
            ) : (
              processed.map((row) => (
                <tr key={getRowKey(row)} className="hover:bg-forge-elevated/40">
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3.5 ${col.align === 'right' ? 'tabular-metrics text-right font-mono' : ''}`}
                    >
                      {col.render
                        ? col.render(row)
                        : String((row as Record<string, unknown>)[col.key] ?? '')}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
