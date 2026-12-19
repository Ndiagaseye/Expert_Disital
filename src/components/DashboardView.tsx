import { useCallback, useEffect, useState } from 'react';
import {
  Users,
  Briefcase,
  Package,
  UserCheck,
  UserPlus,
  Wallet,
  TrendingUp,
  TrendingDown,
  Activity,
  CalendarDays,
  ArrowRight,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  Legend,
} from 'recharts';
import { api, extractApiError } from '../lib/api.ts';
import type { DashboardPeriod, DashboardResponse, NavSection } from '../shared/types.ts';
import { formatCurrency, formatDateTime, formatNumber } from '../lib/format.ts';
import { AnimatedCounter } from './ui/AnimatedCounter.tsx';
import { StatusLabel } from './ui/StatusText.tsx';

const PERIOD_OPTIONS: { id: DashboardPeriod; label: string }[] = [
  { id: 'today', label: "Aujourd'hui" },
  { id: 'week', label: 'Cette semaine' },
  { id: 'month', label: 'Ce mois' },
  { id: 'year', label: 'Cette année' },
  { id: 'custom', label: 'Période personnalisée' },
];

const CHART_COLORS = ['#2563EB', '#111827', '#10B981', '#3B82F6', '#64748B', '#F59E0B'];

interface DashboardViewProps {
  devise: string;
  onNavigate: (section: NavSection) => void;
  refreshTick: number;
}

export function DashboardView({ devise, onNavigate, refreshTick }: DashboardViewProps) {
  const [period, setPeriod] = useState<DashboardPeriod>('year');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string> = { period };
      if (period === 'custom' && customStart && customEnd) {
        params.start = customStart;
        params.end = customEnd;
      }
      const res = await api.get<DashboardResponse>('/dashboard', { params });
      setData(res.data);
    } catch (err) {
      setError(extractApiError(err, 'Impossible de charger les indicateurs du tableau de bord.'));
    } finally {
      setLoading(false);
    }
  }, [period, customStart, customEnd]);

  useEffect(() => {
    if (period === 'custom' && (!customStart || !customEnd)) return;
    loadDashboard();
  }, [loadDashboard, period, customStart, customEnd, refreshTick]);

  const kpis = data?.kpis;
  const kpiCards = kpis
    ? [
        {
          title: 'Total personnels',
          value: kpis.totalPersonnels.value,
          change: kpis.totalPersonnels.change,
          icon: Users,
          isCurrency: false,
          compare: 'vs période préc.',
        },
        {
          title: 'Total clients',
          value: kpis.totalClients.value,
          change: kpis.totalClients.change,
          icon: Briefcase,
          isCurrency: false,
          compare: 'vs période préc.',
        },
        {
          title: 'Packs commercialisés',
          value: kpis.totalPacks.value,
          change: kpis.totalPacks.change,
          icon: Package,
          isCurrency: false,
          compare: 'Catalogue actif',
        },
        {
          title: 'Clients actifs',
          value: kpis.clientsActifs.value,
          change: kpis.clientsActifs.change,
          icon: UserCheck,
          isCurrency: false,
          compare: 'vs période préc.',
        },
        {
          title: 'Nouveaux clients',
          value: kpis.nouveauxClients.value,
          change: kpis.nouveauxClients.change,
          icon: UserPlus,
          isCurrency: false,
          compare: 'sur la période',
        },
        {
          title: "Chiffre d'affaires total",
          value: kpis.chiffreAffairesTotal.value,
          change: kpis.chiffreAffairesTotal.change,
          icon: Wallet,
          isCurrency: true,
          compare: 'vs période préc.',
        },
        {
          title: "Chiffre d'affaires du mois",
          value: kpis.chiffreAffairesMois.value,
          change: kpis.chiffreAffairesMois.change,
          icon: TrendingUp,
          isCurrency: true,
          compare: 'vs mois dernier',
        },
        {
          title: 'Prestations en cours',
          value: kpis.prestationsEnCours.value,
          change: kpis.prestationsEnCours.change,
          icon: Activity,
          isCurrency: false,
          compare: 'vs période préc.',
        },
      ]
    : [];

  const hasClients = (data?.kpis.totalClients.value ?? 0) > 0;
  const donutData = data?.charts.clientsByPack ?? [];

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header & Temporal Filters */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Vue consolidée des opérations, revenus et prestations enregistrés en base de données.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  period === opt.id
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {period === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <CalendarDays className="w-4 h-4 text-slate-400" />
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="text-xs bg-transparent text-slate-800 dark:text-slate-200 focus:outline-none"
                aria-label="Date de début"
              />
              <span className="text-xs text-slate-400">à</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="text-xs bg-transparent text-slate-800 dark:text-slate-200 focus:outline-none"
                aria-label="Date de fin"
              />
            </div>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-[#EF4444]"
        >
          {error}
        </div>
      )}

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {loading && !data
          ? Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="h-[116px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 animate-pulse"
              >
                <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-7 w-32 bg-slate-200 dark:bg-slate-800 rounded mt-4" />
                <div className="h-3 w-20 bg-slate-100 dark:bg-slate-800/60 rounded mt-3" />
              </div>
            ))
          : kpiCards.map((card) => {
              const Icon = card.icon;
              const isPos = card.change >= 0;
              return (
                <div
                  key={card.title}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 transition-transform duration-150 hover:-translate-y-0.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {card.title}
                    </p>
                    <Icon className="w-[18px] h-[18px] text-[#2563EB] shrink-0" />
                  </div>
                  <p className="mt-3 font-display text-2xl font-bold text-[#111827] dark:text-white tracking-tight">
                    <AnimatedCounter
                      value={card.value}
                      formatter={(v) =>
                        card.isCurrency ? formatCurrency(v, devise) : formatNumber(Math.round(v))
                      }
                    />
                  </p>
                  <div className="mt-2 flex items-center gap-1.5 text-xs">
                    {isPos ? (
                      <TrendingUp className="w-3.5 h-3.5 text-[#10B981]" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5 text-[#EF4444]" />
                    )}
                    <span
                      className={`font-medium tabular-nums ${
                        isPos ? 'text-[#10B981]' : 'text-[#EF4444]'
                      }`}
                    >
                      {isPos ? `+${card.change}%` : `${card.change}%`}
                    </span>
                    <span className="text-slate-400 dark:text-slate-500">· {card.compare}</span>
                  </div>
                </div>
              );
            })}
      </div>

      {/* Onboarding hint if empty database */}
      {!loading && data && !hasClients && data.kpis.totalPersonnels.value === 0 && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Votre espace EXPERT DIGITAL est prêt
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Les 4 packs officiels sont préchargés en base de données. Ajoutez votre premier membre du personnel ou votre premier client pour alimenter les indicateurs et graphiques en temps réel.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('personnels')}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              Ajouter du personnel
            </button>
            <button
              type="button"
              onClick={() => onNavigate('clients')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-[#2563EB] hover:bg-blue-700 text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              Ajouter un client
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Chart 1: Evolution du chiffre d'affaires */}
        <div className="xl:col-span-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3 mb-5">
            <div>
              <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                Évolution du chiffre d'affaires
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Revenus contractuels et paiements encaissés sur les 6 derniers mois ({devise})
              </p>
            </div>
          </div>
          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.charts.revenueByMonth ?? []} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 12, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) =>
                    v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : v >= 1000 ? `${Math.round(v / 1000)}k` : String(v)
                  }
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatCurrency(Number(value ?? 0), devise),
                    name === 'ca' ? 'CA contractuel' : 'Encaissé',
                  ]}
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #e2e8f0',
                    backgroundColor: '#111827',
                    color: '#ffffff',
                    fontSize: 12,
                  }}
                />
                <Legend
                  formatter={(val) => (val === 'ca' ? 'CA contractuel' : 'Paiements encaissés')}
                  wrapperStyle={{ fontSize: 12 }}
                />
                <Line
                  type="monotone"
                  dataKey="ca"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: '#2563EB' }}
                  activeDot={{ r: 5 }}
                />
                <Line
                  type="monotone"
                  dataKey="encaisse"
                  stroke="#10B981"
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: '#10B981' }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Répartition des clients par pack (Donut) */}
        <div className="xl:col-span-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col">
          <div className="mb-4">
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Répartition des clients par pack
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Part de chaque catégorie de prestation
            </p>
          </div>

          {hasClients ? (
            <div className="flex-1 flex flex-col">
              <div className="h-[200px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData.filter((d) => d.count > 0)}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={54}
                      outerRadius={82}
                      paddingAngle={3}
                    >
                      {donutData
                        .filter((d) => d.count > 0)
                        .map((entry, idx) => (
                          <Cell key={entry.numero} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: unknown) => [`${val} client(s)`, 'Total']}
                      contentStyle={{
                        borderRadius: 8,
                        border: 'none',
                        backgroundColor: '#111827',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-3 space-y-2 text-xs">
                {donutData.map((d, idx) => (
                  <li key={d.numero} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                      />
                      <span className="truncate">{d.name}</span>
                    </span>
                    <span className="font-mono font-medium text-slate-900 dark:text-white shrink-0 tabular-nums">
                      {d.count} ({d.percentage}%)
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-center">
              <Package className="w-8 h-8 text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Aucun client inscrit pour le moment.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('clients')}
                className="mt-3 text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
              >
                Ajouter un premier client
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Charts Row 2 */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Chart 3: Évolution des nouveaux clients */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
          <div className="mb-5">
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Évolution des nouveaux clients
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Comparaison mensuelle avec l’année précédente
            </p>
          </div>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.charts.newClientsByMonth ?? []} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 8,
                    border: 'none',
                    backgroundColor: '#111827',
                    color: '#fff',
                    fontSize: 12,
                  }}
                />
                <Legend
                  formatter={(v) => (v === 'count' ? 'Période actuelle' : 'Année précédente')}
                  wrapperStyle={{ fontSize: 12 }}
                />
                <Bar dataKey="count" fill="#2563EB" radius={[4, 4, 0, 0]} maxBarSize={32} />
                <Bar dataKey="prevCount" fill="#CBD5E1" radius={[4, 4, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 4: Performance des prestations (Horizontal Bar) */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
          <div className="mb-5">
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Performance des prestations
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Nombre de clients associés par pack digital
            </p>
          </div>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data?.charts.packPerformance ?? []}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={118}
                  tick={{ fontSize: 12, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(value: unknown) => [`${value} client(s)`, 'Souscriptions']}
                  contentStyle={{
                    borderRadius: 8,
                    border: 'none',
                    backgroundColor: '#111827',
                    color: '#fff',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="clients" fill="#3B82F6" radius={[0, 4, 4, 0]} maxBarSize={26} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recent Activities Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Activités récentes
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Journal en temps réel des opérations effectuées sur la plateforme
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-5 py-3 whitespace-nowrap">Client / Entité</th>
                <th className="px-5 py-3 whitespace-nowrap">Action effectuée</th>
                <th className="px-5 py-3 whitespace-nowrap">Prestation / Service</th>
                <th className="px-5 py-3 whitespace-nowrap">Date</th>
                <th className="px-5 py-3 whitespace-nowrap">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {!data || data.recentActivities.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    Aucune activité enregistrée pour le moment. Les opérations CRUD apparaîtront ici automatiquement.
                  </td>
                </tr>
              ) : (
                data.recentActivities.map((act) => (
                  <tr
                    key={act.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-5 py-3 font-medium text-[#111827] dark:text-white whitespace-nowrap">
                      {act.clientNom}
                    </td>
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300">{act.action}</td>
                    <td className="px-5 py-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {act.typePrestation}
                    </td>
                    <td className="px-5 py-3 text-slate-500 dark:text-slate-400 font-mono text-xs tabular-nums whitespace-nowrap">
                      {formatDateTime(act.dateActivite)}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      <StatusLabel status={act.statut} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
