import React, { useEffect, useState } from 'react';

/**
 * Splits a long list into pages. Goes back to page 1 whenever resetKey changes
 * (pass the search text and filters), and never points past the last page.
 */
export function usePager<T>(items: T[], resetKey: string, size = 25) {
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [resetKey]);
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(page, pageCount);
  return {
    rows: items.slice((current - 1) * size, current * size),
    pager: { page: current, pageCount, total: items.length, size, onPage: setPage },
  };
}

interface PagerProps {
  page: number;
  pageCount: number;
  total: number;
  size: number;
  onPage: (page: number) => void;
}

/** "1 to 25 of 208" with Previous and Next. Shows nothing when there is one page. */
export const Pager: React.FC<PagerProps> = ({ page, pageCount, total, size, onPage }) => {
  if (pageCount <= 1) return null;
  const button = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 cursor-pointer hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed';
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
      <span className="text-sm text-slate-600">
        {(page - 1) * size + 1} to {Math.min(page * size, total)} of {total}
      </span>
      <div className="flex items-center gap-2">
        <button type="button" className={button} disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <span className="text-sm text-slate-600">Page {page} of {pageCount}</span>
        <button type="button" className={button} disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
};

/** Pages a list inside JSX: <Paged items={list} resetKey={search}>{(rows, pager) => ...}</Paged> */
export function Paged<T>({ items, resetKey, size, children }: {
  items: T[];
  resetKey: string;
  size?: number;
  children: (rows: T[], pager: PagerProps) => React.ReactNode;
}) {
  const { rows, pager } = usePager<T>(items, resetKey, size);
  return <>{children(rows, pager)}</>;
}
