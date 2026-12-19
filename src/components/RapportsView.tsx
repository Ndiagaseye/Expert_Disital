import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Printer,
  CalendarDays,
  BarChart3,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { api, extractApiError } from '../lib/api.ts';
import type { DashboardPeriod, ReportSummaryResponse } from '../shared/types.ts';
import { exportToExcel, exportToPDF } from '../lib/exports.ts';
import { formatDateTime } from '../lib/format.ts';

const REPORT_TYPES = [
  { id: 'general', label: 'Rapport général' },
  { id: 'personnels', label: 'Personnel' },
  { id: 'clients', label: 'Clients' },
  { id: 'ventes', label: 'Ventes & prestations' },
  { id: 'ca', label: "Chiffre d'affaires" },
  { id: 'paiements', label: 'Paiements' },
  { id: 'packs', label: 'Performance par pack' },
];

const PERIODS: { id: DashboardPeriod; label: string }[] = [
  { id: 'today', label: "Aujourd'hui" },
  { id: 'week', label: 'Cette semaine' },
  { id: 'month', label: 'Ce mois' },
  { id: 'year', label: 'Cette année' },
  { id: 'custom', label: 'Personnalisée' },
];

export function RapportsView() {
  const [type, setType] = useState('general');
  const [period, setPeriod] = useState<DashboardPeriod>('year');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [report, setReport] = useState<ReportSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string> = { type, period };
      if (period === 'custom' && customStart && customEnd) {
        params.start = customStart;
        params.end = customEnd;
      }
      const res = await api.get<ReportSummaryResponse>('/reports', { params });
      setReport(res.data);
    } catch (err) {
      setError(extractApiError(err, 'Erreur lors de la génération du rapport.'));
    } finally {
      setLoading(false);
    }
  }, [type, period, customStart, customEnd]);

  useEffect(() => {
    if (period === 'custom' && (!customStart || !customEnd)) return;
    loadReport();
  }, [loadReport, period, customStart, customEnd]);

  const activeLabel = REPORT_TYPES.find((r) => r.id === type)?.label ?? 'Rapport';

  const handleExportPDF = () => {
    if (!report) return;
    exportToPDF({
      title: `${activeLabel} – EXPERT DIGITAL`,
      subtitle: `Période : ${report.periodLabel}`,
      filename: `expert-digital-rapport-${type}`,
      columns: report.columns,
      rows: report.rows,
    });
  };

  const handleExportExcel = () => {
    if (!report) return;
    exportToExcel({
      title: activeLabel,
      filename: `expert-digital-rapport-${type}`,
      columns: report.columns,
      rows: report.rows,
    });
  };

  const handlePrint = () => {
    window.print();
  };

  const hasSecondarySeries = report?.chartData.some((d) => d.secondary !== undefined) ?? false;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Toolbar */}
      <div className="no-print space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {REPORT_TYPES.map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => setType(rt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  type === rt.id
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {rt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportPDF}
              disabled={!report || report.rows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export PDF
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={!report || report.rows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#111827] dark:bg-slate-700 hover:bg-slate-800 text-white whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimer
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  period === p.id
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {p.label}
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
              />
              <span className="text-xs text-slate-400">à</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="text-xs bg-transparent text-slate-800 dark:text-slate-200 focus:outline-none"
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

      {/* Report Printable Surface */}
      <div className="space-y-6">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
            <div>
              <p className="text-xs font-medium text-[#2563EB]">
                EXPERT DIGITAL · {report?.periodLabel ?? 'Période'}
              </p>
              <h2 className="font-display text-xl font-bold text-[#111827] dark:text-white mt-0.5">
                {activeLabel}
              </h2>
            </div>
            {report && (
              <p className="text-xs text-slate-400 font-mono tabular-nums">
                Généré le {formatDateTime(report.generatedAt)}
              </p>
            )}
          </div>

          {/* Summary KPI Strip */}
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {loading && !report
              ? Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-16 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ))
              : (report?.metrics ?? []).map((m) => (
                  <div
                    key={m.label}
                    className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400">{m.label}</p>
                    <p className="mt-1 font-display text-lg font-bold text-[#111827] dark:text-white tabular-nums">
                      {m.value}
                    </p>
                  </div>
                ))}
          </div>

          {/* Chart */}
          <div className="mt-6 pt-6 border-t border-slate-100 dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white mb-4 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#2563EB]" />
              Synthèse visuelle
            </h3>
            {report && report.chartData.length > 0 ? (
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={report.chartData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 8,
                        border: 'none',
                        backgroundColor: '#111827',
                        color: '#fff',
                        fontSize: 12,
                      }}
                    />
                    {hasSecondarySeries && <Legend wrapperStyle={{ fontSize: 12 }} />}
                    <Bar
                      dataKey="value"
                      name={type === 'ca' ? 'CA contractuel' : 'Valeur'}
                      fill="#2563EB"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={42}
                    />
                    {hasSecondarySeries && (
                      <Bar
                        dataKey="secondary"
                        name={type === 'ca' ? 'Encaissé' : 'Clients'}
                        fill="#10B981"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={42}
                      />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-slate-500">
                Aucune donnée chiffrée disponible pour ce graphique sur la période sélectionnée.
              </p>
            )}
          </div>
        </div>

        {/* Detailed Statistical Table */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Tableau détaillé
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  {(report?.columns ?? []).map((col) => (
                    <th key={col} className="px-5 py-3 whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {!report || report.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Math.max(1, report?.columns.length ?? 1)}
                      className="px-5 py-10 text-center text-sm text-slate-500"
                    >
                      Aucune donnée enregistrée pour cette période.
                    </td>
                  </tr>
                ) : (
                  report.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className={`px-5 py-3 whitespace-nowrap ${
                            typeof cell === 'number'
                              ? 'font-mono text-xs tabular-nums text-[#111827] dark:text-white font-medium'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {typeof cell === 'number'
                            ? new Intl.NumberFormat('fr-FR').format(cell)
                            : cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
