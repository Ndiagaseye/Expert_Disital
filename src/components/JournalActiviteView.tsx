import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Clock,
  FileDown,
  FileSpreadsheet,
  History,
  List,
  RefreshCw,
  Search,
  Shield,
  TrendingUp,
  Users,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import { exportToExcel, exportToPDF } from '../lib/exports.ts';
import { formatDate, formatDateTime, getInitials, roleLabel, safeUrl, todayISO } from '../lib/format.ts';
import type { ActiviteRecord, AppRole } from '../shared/types.ts';
import { Pagination } from './ui/Pagination.tsx';
import { useToast } from './ui/Toast.tsx';

interface ActivitesApiResponse {
  activites: ActiviteRecord[];
  scope: 'all' | 'self';
  stats: {
    total: number;
    filtered: number;
    today: number;
    uniqueUsers: number;
    topModule: string;
    topModuleCount: number;
  };
  modulesList: string[];
  usersList: { id: number; displayName: string; email: string; role: AppRole }[];
}

interface JournalActiviteViewProps {
  dateFormat: string;
  refreshTick: number;
}

const PAGE_SIZE = 15;

function actionColor(action: string, statut: string): string {
  const lower = `${action} ${statut}`.toLowerCase();
  if (lower.includes('supprim') || lower.includes('retir') || lower.includes('annul')) {
    return 'bg-[#EF4444]';
  }
  if (lower.includes('créat') || lower.includes('nouveau') || lower.includes('inscription') || lower.includes('paiement') || lower.includes('termin')) {
    return 'bg-[#10B981]';
  }
  if (lower.includes('modif') || lower.includes('déplac') || lower.includes('conversion') || lower.includes('mise à jour')) {
    return 'bg-[#2563EB]';
  }
  return 'bg-slate-400';
}

function dayLabel(iso: string, today: string, dateFormat: string): string {
  const day = iso.slice(0, 10);
  if (day === today) return "Aujourd'hui";
  const yest = new Date(`${today}T00:00:00Z`);
  yest.setUTCDate(yest.getUTCDate() - 1);
  if (day === yest.toISOString().slice(0, 10)) return 'Hier';
  return formatDate(day, dateFormat);
}

export function JournalActiviteView({ dateFormat, refreshTick }: JournalActiviteViewProps) {
  const { showToast } = useToast();
  const today = todayISO();

  const [activites, setActivites] = useState<ActiviteRecord[]>([]);
  const [scope, setScope] = useState<'all' | 'self'>('all');
  const [stats, setStats] = useState<ActivitesApiResponse['stats']>({
    total: 0,
    filtered: 0,
    today: 0,
    uniqueUsers: 0,
    topModule: '—',
    topModuleCount: 0,
  });
  const [modulesList, setModulesList] = useState<string[]>([]);
  const [usersList, setUsersList] = useState<ActivitesApiResponse['usersList']>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [userFilter, setUserFilter] = useState('ALL');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'timeline'>('table');
  const [page, setPage] = useState(1);

  const loadActivites = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<ActivitesApiResponse>('/activites', {
        params: {
          search: search.trim() || undefined,
          userId: userFilter !== 'ALL' ? userFilter : undefined,
          module: moduleFilter !== 'ALL' ? moduleFilter : undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          limit: 300,
        },
      });
      setActivites(res.data.activites ?? []);
      setScope(res.data.scope ?? 'all');
      setStats(res.data.stats);
      setModulesList(res.data.modulesList ?? []);
      setUsersList(res.data.usersList ?? []);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger le journal d’activité.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [search, userFilter, moduleFilter, dateFrom, dateTo, showToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadActivites();
    }, search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [loadActivites, search, refreshTick]);

  useEffect(() => {
    setPage(1);
  }, [search, userFilter, moduleFilter, dateFrom, dateTo, viewMode]);

  const paginated = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return activites.slice(start, start + PAGE_SIZE);
  }, [activites, page]);

  const groupedByDay = useMemo(() => {
    const groups: { key: string; label: string; items: ActiviteRecord[] }[] = [];
    const indexMap = new Map<string, number>();
    for (const a of activites.slice(0, 100)) {
      const day = a.dateActivite.slice(0, 10);
      let idx = indexMap.get(day);
      if (idx === undefined) {
        idx = groups.length;
        indexMap.set(day, idx);
        groups.push({ key: day, label: dayLabel(a.dateActivite, today, dateFormat), items: [] });
      }
      groups[idx].items.push(a);
    }
    return groups;
  }, [activites, today, dateFormat]);

  const handleResetFilters = () => {
    setSearch('');
    setUserFilter('ALL');
    setModuleFilter('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const hasFilters = Boolean(search || userFilter !== 'ALL' || moduleFilter !== 'ALL' || dateFrom || dateTo);

  const handleExportPDF = () => {
    exportToPDF({
      title: "Journal d'activité",
      subtitle: `${activites.length} opération(s) enregistrée(s)${scope === 'self' ? ' (vos opérations uniquement)' : ''}`,
      filename: `journal-activite-${today}`,
      columns: ['Date & heure', 'Utilisateur', 'Module', 'Opération', 'Cible / Client', 'Statut'],
      rows: activites.map((a) => [
        formatDateTime(a.dateActivite),
        a.userNom ? `${a.userNom}${a.userRole ? ` (${roleLabel(a.userRole)})` : ''}` : 'Système',
        a.typePrestation,
        a.action,
        a.clientNom,
        a.statut,
      ]),
    });
  };

  const handleExportExcel = () => {
    exportToExcel({
      title: "Journal d'activité",
      filename: `journal-activite-${today}`,
      columns: ['ID', 'Date & heure', 'Utilisateur', 'Email', 'Rôle', 'Module', 'Opération', 'Cible / Client', 'Statut'],
      rows: activites.map((a) => [
        a.id,
        formatDateTime(a.dateActivite),
        a.userNom ?? 'Système',
        a.userEmail ?? '',
        a.userRole ? roleLabel(a.userRole) : '',
        a.typePrestation,
        a.action,
        a.clientNom,
        a.statut,
      ]),
    });
  };

  return (
    <div className="space-y-6">
      {scope === 'self' && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/20 px-4 py-3 flex items-center gap-2.5 text-sm text-blue-800 dark:text-blue-300">
          <Shield className="w-4 h-4 shrink-0" />
          <span>
            Vous consultez uniquement l’historique de vos propres opérations. Les Administrateurs et Managers ont accès au journal complet de l’équipe.
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Opérations tracées
            </span>
            <Activity className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.total}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.filtered} affichée(s) avec filtres
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Aujourd’hui
            </span>
            <Clock className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.today}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Action(s) enregistrée(s) ce jour
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Utilisateurs actifs
            </span>
            <Users className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.uniqueUsers}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Ayant effectué au moins une action
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Module le plus actif
            </span>
            <TrendingUp className="w-4 h-4 text-amber-500" />
          </div>
          <p className="mt-2 font-display text-xl font-bold text-[#111827] dark:text-white truncate">
            {stats.topModule}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.topModuleCount} opération(s)
          </p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[210px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher action, utilisateur, client..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
              />
            </div>

            {scope === 'all' && (
              <select
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                aria-label="Filtrer par utilisateur"
              >
                <option value="ALL">Tous les utilisateurs</option>
                <option value="SYSTEM">Système</option>
                {usersList.map((u) => (
                  <option key={u.id} value={String(u.id)}>
                    {u.displayName} ({roleLabel(u.role)})
                  </option>
                ))}
              </select>
            )}

            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              aria-label="Filtrer par module"
            >
              <option value="ALL">Tous les modules</option>
              {modulesList.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <span>Du</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 tabular-nums"
                aria-label="Date de début"
              />
              <span>au</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 tabular-nums"
                aria-label="Date de fin"
              />
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
              >
                Réinitialiser
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-slate-700 text-[#2563EB] shadow-sm'
                    : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Tableau
              </button>
              <button
                type="button"
                onClick={() => setViewMode('timeline')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  viewMode === 'timeline'
                    ? 'bg-white dark:bg-slate-700 text-[#2563EB] shadow-sm'
                    : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                Chronologie
              </button>
            </div>

            <button
              type="button"
              onClick={() => void loadActivites()}
              disabled={loading}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              title="Actualiser"
              aria-label="Actualiser"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={handleExportPDF}
              disabled={activites.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              PDF
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={activites.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 flex flex-col items-center justify-center gap-3">
          <div className="w-7 h-7 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
          <p className="text-sm text-slate-500 dark:text-slate-400">Chargement du journal...</p>
        </div>
      ) : activites.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center">
          <History className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            Aucune opération trouvée
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Ajustez vos filtres ou effectuez une action dans l’application pour alimenter le journal.
          </p>
        </div>
      ) : viewMode === 'table' ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Date & heure</th>
                  <th className="px-4 py-3 font-semibold">Utilisateur</th>
                  <th className="px-4 py-3 font-semibold">Module</th>
                  <th className="px-4 py-3 font-semibold">Opération</th>
                  <th className="px-4 py-3 font-semibold">Cible / Client</th>
                  <th className="px-4 py-3 font-semibold">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginated.map((a) => {
                  const avatarSrc = safeUrl(a.userPhotoUrl);
                  const dot = actionColor(a.action, a.statut);
                  return (
                    <tr
                      key={a.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {formatDateTime(a.dateActivite)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[10px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                            {avatarSrc ? (
                              <img
                                src={avatarSrc}
                                alt={a.userNom ?? 'Utilisateur'}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span>{getInitials(a.userNom ?? 'SY')}</span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                              {a.userNom ?? 'Système'}
                            </p>
                            {a.userRole && (
                              <p className="text-[11px] text-slate-400">
                                {roleLabel(a.userRole)}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {a.typePrestation}
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-900 dark:text-slate-100 max-w-md">
                        <div className="flex items-start gap-2">
                          <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${dot}`} />
                          <span className="leading-snug">{a.action}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                        {a.clientNom}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {a.statut}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 pb-4">
            <Pagination page={page} totalItems={activites.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByDay.map((group) => (
            <div key={group.key} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {group.label}
                </h3>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {group.items.length} opération(s)
                </span>
              </div>
              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                {group.items.map((a) => {
                  const avatarSrc = safeUrl(a.userPhotoUrl);
                  const dot = actionColor(a.action, a.statut);
                  const timeStr = new Intl.DateTimeFormat('fr-FR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  }).format(new Date(a.dateActivite));
                  return (
                    <div
                      key={a.id}
                      className="px-4 py-3.5 flex items-start justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span className={`w-2.5 h-2.5 rounded-full mt-2 shrink-0 ${dot}`} />
                        <div className="w-8 h-8 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                          {avatarSrc ? (
                            <img
                              src={avatarSrc}
                              alt={a.userNom ?? 'Utilisateur'}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span>{getInitials(a.userNom ?? 'SY')}</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-slate-900 dark:text-white leading-snug">
                            <strong className="font-semibold">{a.userNom ?? 'Système'}</strong>{' '}
                            <span className="text-slate-600 dark:text-slate-300">— {a.action}</span>
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                            <span>{a.typePrestation}</span>
                            <span>·</span>
                            <span>{a.clientNom}</span>
                            <span>·</span>
                            <span>{a.statut}</span>
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-slate-400 tabular-nums shrink-0 mt-0.5">
                        {timeStr}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
