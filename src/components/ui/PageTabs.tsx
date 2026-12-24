import React from 'react';

export interface PageTab {
  id: string;
  label: string;
  count?: number;
}

interface PageTabsProps {
  tabs: PageTab[];
  active: string;
  onChange: (id: string) => void;
  /** Read out by screen readers, e.g. "Planning pages". */
  label: string;
  /** Start of each button's id and data-testid; set it when two sets of tabs share a page. */
  idPrefix?: string;
}

/**
 * The tabs of a portal: one line of underlined tabs on a computer, and a single
 * list to pick from on a phone (rows of buttons would push the page off screen).
 */
export const PageTabs: React.FC<PageTabsProps> = ({ tabs, active, onChange, label, idPrefix = 'tab' }) => {
  const text = (t: PageTab) => (t.count === undefined ? t.label : `${t.label} (${t.count})`);
  return (
    <nav aria-label={label}>
      <select
        aria-label={label}
        value={active}
        onChange={e => onChange(e.target.value)}
        className="sm:hidden mb-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-semibold text-slate-800"
      >
        {tabs.map(t => <option key={t.id} value={t.id}>{text(t)}</option>)}
      </select>
      <div className="hidden sm:flex flex-wrap border-t border-slate-200">
        {tabs.map(t => (
          <button
            key={t.id}
            type="button"
            id={`${idPrefix}-${t.id}`}
            data-testid={`${idPrefix}-${t.id}`}
            aria-current={active === t.id ? 'page' : undefined}
            onClick={() => onChange(t.id)}
            className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm cursor-pointer transition-colors ${
              active === t.id
                ? 'border-primary-600 text-primary-700 font-semibold'
                : 'border-transparent text-slate-600 font-medium hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            {text(t)}
          </button>
        ))}
      </div>
    </nav>
  );
};
