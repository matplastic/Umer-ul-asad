import React, { useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { ProjectRow } from '../lib/projectRows';

interface ProjectsListProps {
  projects: ProjectRow[];
  onDelete?: (id: string) => void;
}

type SortKey = 'name' | 'remaining' | 'progress';

const percent = (part: number, whole: number) => Math.round((part / (whole || 1)) * 100);

const Progress: React.FC<{ p: ProjectRow }> = ({ p }) => {
  const delivered = Math.min(100, percent(p.deliveredPools, p.totalPools));
  const made = Math.min(100, percent(p.producedPools, p.totalPools));
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
        <div className="h-full bg-primary-600" style={{ width: `${delivered}%` }} />
        <div className="h-full bg-amber-400" style={{ width: `${Math.max(0, made - delivered)}%` }} />
      </div>
      <p className="mt-1 text-xs text-slate-500">{delivered}% delivered, {made}% made</p>
    </div>
  );
};

/** Management > Overview > Projects: how many pools each project has, and how many are left to deliver. */
export const ProjectsList: React.FC<ProjectsListProps> = ({ projects, onDelete }) => {
  const [query, setQuery] = useState('');
  const [orientation, setOrientation] = useState('all');
  const [sort, setSort] = useState<SortKey>('name');

  const q = query.trim().toLowerCase();
  const shown = projects
    .filter(p => (orientation === 'all' || p.orientation === orientation) && p.projectName.toLowerCase().includes(q))
    .sort((a, b) =>
      (sort === 'remaining' ? b.remainingPools - a.remainingPools
        : sort === 'progress' ? percent(b.deliveredPools, b.totalPools) - percent(a.deliveredPools, a.totalPools)
          : 0) || a.projectName.localeCompare(b.projectName));

  const sum = (pick: (p: ProjectRow) => number) => shown.reduce((n, p) => n + pick(p), 0);
  const totals = [
    { label: 'Total pools', value: sum(p => p.totalPools), dot: '' },
    { label: 'Made', value: sum(p => p.producedPools), dot: 'bg-amber-400' },
    { label: 'Delivered', value: sum(p => p.deliveredPools), dot: 'bg-primary-600' },
    { label: 'Left to deliver', value: sum(p => p.remainingPools), dot: '' },
  ];

  const remove = (p: ProjectRow) => {
    if (window.confirm(`Delete the project "${p.projectName}"? This cannot be undone.`)) onDelete?.(p.id);
  };
  const deleteButton = (p: ProjectRow) => onDelete && (
    <button
      type="button"
      onClick={() => remove(p)}
      aria-label={`Delete ${p.projectName}`}
      title="Delete project"
      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
    >
      <Trash2 className="h-4 w-4" />
    </button>
  );
  const details = (p: ProjectRow) =>
    [p.poolType, p.orientation === 'Both' ? 'Normal and mirror' : p.orientation].filter(Boolean).join(', ');

  const field = 'h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800';

  return (
    <section id="mgmt-project-portal-container" aria-labelledby="projects-title" className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-col gap-3 p-4 sm:p-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 id="projects-title" className="text-lg font-bold text-slate-900">Projects</h2>
          <p className="text-sm text-slate-500">Pools made and delivered for each project.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
            <input
              type="search"
              aria-label="Search projects"
              placeholder="Search projects"
              value={query}
              onChange={e => setQuery(e.target.value)}
              className={`${field} w-full pl-9`}
            />
          </div>
          <select aria-label="Pool direction" value={orientation} onChange={e => setOrientation(e.target.value)} className={`${field} min-w-0 flex-1 sm:flex-none`}>
            <option value="all">All directions</option>
            <option value="Normal">Normal</option>
            <option value="Mirror">Mirror</option>
            <option value="Both">Normal and mirror</option>
          </select>
          <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value as SortKey)} className={`${field} min-w-0 flex-1 sm:flex-none`}>
            <option value="name">Sort: name</option>
            <option value="remaining">Sort: most left to deliver</option>
            <option value="progress">Sort: most delivered</option>
          </select>
        </div>
      </div>

      <dl className="grid grid-cols-2 border-y border-slate-200 sm:grid-cols-4">
        {totals.map(t => (
          <div key={t.label} className="px-4 py-3 sm:px-5">
            <dt className="flex items-center gap-2 text-sm text-slate-500">
              {t.dot && <span className={`h-2 w-2 rounded-full ${t.dot}`} aria-hidden="true" />}{t.label}
            </dt>
            <dd className="text-2xl font-bold tabular-nums text-slate-900">{t.value}</dd>
          </div>
        ))}
      </dl>

      {shown.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-slate-500">
          {projects.length === 0 ? 'No projects yet. Add one in the Planning portal.' : 'No projects match your search.'}
        </p>
      ) : (
        <>
          {/* Computer and tablet */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className="px-5">Project</th>
                  <th className="px-3 text-right">Total pools</th>
                  <th className="px-3 text-right">Made</th>
                  <th className="px-3 text-right">Delivered</th>
                  <th className="px-3 text-right">Left to deliver</th>
                  <th className="w-56 px-5">Progress</th>
                  {onDelete && <th className="w-14 px-3"><span className="sr-only">Delete</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {shown.map(p => (
                  <tr key={p.id}>
                    <td className="px-5 py-3">
                      <span className="block font-semibold text-slate-900">{p.projectName}</span>
                      <span className="text-xs text-slate-500">{details(p)}</span>
                    </td>
                    <td className="px-3 py-3 text-right text-slate-800">
                      {p.totalPools}
                      {p.contractPools !== undefined && <span className="block text-xs text-slate-500">Contract {p.contractPools}</span>}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-800">{p.producedPools}</td>
                    <td className="px-3 py-3 text-right text-slate-800">{p.deliveredPools}</td>
                    <td className="px-3 py-3 text-right text-base font-bold text-slate-900">{p.remainingPools}</td>
                    <td className="px-5 py-3"><Progress p={p} /></td>
                    {onDelete && <td className="px-3 py-3 text-right">{deleteButton(p)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phone */}
          <ul className="divide-y divide-slate-200 md:hidden">
            {shown.map(p => (
              <li key={p.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{p.projectName}</p>
                    <p className="text-xs text-slate-500">
                      {details(p)}{p.contractPools !== undefined && `, contract ${p.contractPools}`}
                    </p>
                  </div>
                  {deleteButton(p)}
                </div>
                <dl className="grid grid-cols-4 gap-2 text-center">
                  {([['Total', p.totalPools], ['Made', p.producedPools], ['Delivered', p.deliveredPools], ['Left', p.remainingPools]] as const).map(([label, value]) => (
                    <div key={label}>
                      <dd className="text-lg font-bold tabular-nums text-slate-900">{value}</dd>
                      <dt className="text-xs text-slate-500">{label}</dt>
                    </div>
                  ))}
                </dl>
                <Progress p={p} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
};
