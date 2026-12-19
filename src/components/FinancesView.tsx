import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  Percent,
  Plus,
  Trash2,
  Pencil,
  RotateCcw,
  Search,
  Download,
  FileSpreadsheet,
  SlidersHorizontal,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Line,
  ComposedChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { api, extractApiError } from '../lib/api.ts';
import type {
  ClientRecord,
  FinanceSummaryResponse,
  FinanceTransactionRecord,
  FinanceType,
  PersonnelRecord,
} from '../shared/types.ts';
import { formatCurrency, formatDate, todayISO } from '../lib/format.ts';
import { exportToExcel, exportToPDF } from '../lib/exports.ts';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface FinancesViewProps {
  clients: ClientRecord[];
  personnels: PersonnelRecord[];
  canManage: boolean;
  devise: string;
  dateFormat: string;
  refreshTick: number;
  onRefreshGlobal: () => Promise<void>;
}

type FinancePeriod = 'today' | 'week' | 'month' | 'year' | 'all' | 'custom';

interface FinanceFormState {
  type: FinanceType;
  categorie: string;
  libelle: string;
  montant: string;
  dateTransaction: string;
  modePaiement: string;
  reference: string;
  clientId: string;
  notes: string;
}

const REVENU_CATEGORIES = [
  'Prestation client',
  'Formation',
  'Partenariat',
  'Commission',
  'Autre revenu',
];

const DEPENSE_CATEGORIES = [
  'Salaires',
  'Loyer & Charges',
  'Logiciels & SaaS',
  'Publicité & Marketing',
  'Sous-traitance',
  'Matériel',
  'Transport & Déplacements',
  'Impôts & Taxes',
  'Autre dépense',
];

const PAYMENT_MODES = [
  'Virement bancaire',
  'Wave',
  'Orange Money',
  'Espèces',
  'Chèque',
  'Carte bancaire',
];

const PIE_COLORS = ['#2563EB', '#111827', '#EF4444', '#F59E0B', '#10B981', '#64748B', '#3B82F6', '#94A3B8'];

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

function formatPdfAmount(amount: number, devise: string): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${rounded < 0 ? '-' : ''}${digits} ${devise}`;
}

function compactAxis(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

const EMPTY_FORM = (defaultType: FinanceType = 'Dépense'): FinanceFormState => ({
  type: defaultType,
  categorie: defaultType === 'Dépense' ? DEPENSE_CATEGORIES[0] : REVENU_CATEGORIES[0],
  libelle: '',
  montant: '',
  dateTransaction: todayISO(),
  modePaiement: 'Virement bancaire',
  reference: '',
  clientId: '',
  notes: '',
});

export function FinancesView({
  clients,
  personnels,
  canManage,
  devise,
  dateFormat,
  refreshTick,
  onRefreshGlobal,
}: FinancesViewProps) {
  const { showToast } = useToast();

  const [period, setPeriod] = useState<FinancePeriod>('year');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [includeClientPayments, setIncludeClientPayments] = useState(true);

  const [summary, setSummary] = useState<FinanceSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [form, setForm] = useState<FinanceFormState>(() => EMPTY_FORM('Dépense'));
  const [editingId, setEditingId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [deleteTarget, setDeleteTarget] = useState<FinanceTransactionRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const activePayroll = useMemo(
    () =>
      personnels
        .filter((p) => p.statut === 'Actif')
        .reduce((acc, p) => acc + Number(p.salaireMensuel || 0), 0),
    [personnels],
  );

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {
        period,
        includeClientPayments: includeClientPayments ? 'true' : 'false',
      };
      if (period === 'custom') {
        if (customStart) params.start = customStart;
        if (customEnd) params.end = customEnd;
      }
      const res = await api.get<FinanceSummaryResponse>('/finances/summary', { params });
      setSummary(res.data);
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors du chargement des finances.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [period, customStart, customEnd, includeClientPayments, showToast]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, refreshTick]);

  const allCategories = useMemo(() => {
    const list = summary?.transactions ?? [];
    const set = new Set<string>(list.map((t) => t.categorie));
    return Array.from(set).sort();
  }, [summary]);

  const filteredTransactions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (summary?.transactions ?? []).filter((t) => {
      if (q) {
        const hay = `${t.libelle} ${t.categorie} ${t.clientNom ?? ''} ${t.reference ?? ''} ${t.modePaiement}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterType && t.type !== filterType) return false;
      if (filterCat && t.categorie !== filterCat) return false;
      return true;
    });
  }, [summary, query, filterType, filterCat]);

  const paginated = useMemo(
    () => filteredTransactions.slice((page - 1) * pageSize, page * pageSize),
    [filteredTransactions, page],
  );

  const resetForm = (nextType: FinanceType = form.type) => {
    setForm(EMPTY_FORM(nextType));
    setEditingId(null);
  };

  const handleTypeSwitch = (nextType: FinanceType) => {
    const cats = nextType === 'Dépense' ? DEPENSE_CATEGORIES : REVENU_CATEGORIES;
    setForm((f) => ({
      ...f,
      type: nextType,
      categorie: cats.includes(f.categorie) ? f.categorie : cats[0],
    }));
  };

  const populateForEdit = (t: FinanceTransactionRecord) => {
    if (t.source !== 'manuel' || t.id <= 0) return;
    setEditingId(t.id);
    setForm({
      type: t.type,
      categorie: t.categorie,
      libelle: t.libelle,
      montant: String(t.montant),
      dateTransaction: t.dateTransaction,
      modePaiement: t.modePaiement || 'Virement bancaire',
      reference: t.reference ?? '',
      clientId: t.clientId ? String(t.clientId) : '',
      notes: t.notes ?? '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    const montant = Number(form.montant);
    if (!Number.isFinite(montant) || montant <= 0) {
      showToast('Veuillez saisir un montant valide supérieur à 0.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        type: form.type,
        categorie: form.categorie,
        libelle: form.libelle.trim(),
        montant,
        dateTransaction: form.dateTransaction,
        modePaiement: form.modePaiement,
        reference: form.reference.trim() || null,
        clientId: form.clientId ? Number(form.clientId) : null,
        notes: form.notes.trim() || null,
      };
      if (editingId) {
        await api.put(`/finances/${editingId}`, payload);
        showToast('Opération financière mise à jour.', 'success');
      } else {
        await api.post('/finances', payload);
        showToast(
          form.type === 'Revenu' ? 'Revenu enregistré.' : 'Dépense enregistrée.',
          'success',
        );
      }
      resetForm(form.type);
      await loadSummary();
      await onRefreshGlobal();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’enregistrement.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleteTarget.source !== 'manuel') return;
    setDeleting(true);
    try {
      await api.delete(`/finances/${deleteTarget.id}`);
      showToast('Opération supprimée.', 'success');
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await loadSummary();
      await onRefreshGlobal();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer cette opération.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportExcel = () => {
    exportToExcel({
      title: 'Journal financier',
      filename: `finances-expert-digital-${todayISO()}`,
      columns: ['Date', 'Type', 'Catégorie', 'Libellé', 'Source', 'Mode', 'Référence', `Montant (${devise})`],
      rows: filteredTransactions.map((t) => [
        formatDate(t.dateTransaction, dateFormat),
        t.type,
        t.categorie,
        t.libelle,
        t.source === 'paiement_client' ? 'Paiement client' : 'Saisie manuelle',
        t.modePaiement,
        t.reference ?? '—',
        t.type === 'Dépense' ? -t.montant : t.montant,
      ]),
    });
  };

  const handleExportPDF = () => {
    const k = summary?.kpis;
    const sub = k
      ? `${summary?.periodLabel ?? ''} — Revenus : ${formatPdfAmount(k.revenusTotal, devise)} | Dépenses : ${formatPdfAmount(k.depensesTotal, devise)} | Bénéfice : ${formatPdfAmount(k.beneficeNet, devise)}`
      : undefined;
    exportToPDF({
      title: 'Rapport financier — Revenus & Dépenses',
      subtitle: sub,
      filename: `finances-expert-digital-${todayISO()}`,
      columns: ['Date', 'Type', 'Catégorie', 'Libellé', 'Mode', 'Montant'],
      rows: filteredTransactions.map((t) => [
        formatDate(t.dateTransaction, dateFormat),
        t.type,
        t.categorie,
        t.libelle,
        t.modePaiement,
        `${t.type === 'Dépense' ? '-' : '+'} ${formatPdfAmount(t.montant, devise)}`,
      ]),
    });
  };

  const kpis = summary?.kpis;
  const formCategories = form.type === 'Dépense' ? DEPENSE_CATEGORIES : REVENU_CATEGORIES;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Period filter bar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'today', label: "Aujourd'hui" },
              { id: 'week', label: 'Cette semaine' },
              { id: 'month', label: 'Ce mois' },
              { id: 'year', label: 'Cette année' },
              { id: 'all', label: 'Tout' },
              { id: 'custom', label: 'Personnalisée' },
            ] as { id: FinancePeriod; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setPeriod(item.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                period === item.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {period === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
              <span className="text-xs text-slate-400">à</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          )}
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={includeClientPayments}
              onChange={(e) => setIncludeClientPayments(e.target.checked)}
              className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
            />
            Inclure paiements clients
          </label>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Revenus totaux</p>
            <TrendingUp className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#10B981] tabular-nums">
            {formatCurrency(kpis?.revenusTotal ?? 0, devise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Clients : {formatCurrency(kpis?.revenusPaiementsClients ?? 0, devise)} · Autres :{' '}
            {formatCurrency(kpis?.revenusManuels ?? 0, devise)}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Dépenses totales</p>
            <TrendingDown className="w-4 h-4 text-[#EF4444]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#EF4444] tabular-nums">
            {formatCurrency(kpis?.depensesTotal ?? 0, devise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {summary?.charts.depensesParCategorie.length ?? 0} catégorie(s) active(s)
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Bénéfice net</p>
            <Wallet className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p
            className={`mt-2 font-display text-2xl font-bold tabular-nums ${
              (kpis?.beneficeNet ?? 0) >= 0 ? 'text-[#2563EB]' : 'text-[#EF4444]'
            }`}
          >
            {formatCurrency(kpis?.beneficeNet ?? 0, devise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {summary?.periodLabel ?? 'Période en cours'}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Marge nette</p>
            <Percent className="w-4 h-4 text-slate-400" />
          </div>
          <p
            className={`mt-2 font-display text-2xl font-bold tabular-nums ${
              (kpis?.margeNette ?? 0) >= 0
                ? 'text-[#111827] dark:text-white'
                : 'text-[#EF4444]'
            }`}
          >
            {(kpis?.margeNette ?? 0).toFixed(1)}%
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {kpis?.nombreTransactions ?? 0} opération(s) comptabilisée(s)
          </p>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="mb-4">
            <h2 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
              Évolution Revenus, Dépenses & Bénéfice
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Comparaison mensuelle sur les 6 derniers mois ({devise})
            </p>
          </div>
          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={summary?.charts.monthlySeries ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={compactAxis} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} width={52} />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatCurrency(Number(value ?? 0), devise),
                    name === 'revenus'
                      ? 'Revenus'
                      : name === 'depenses'
                        ? 'Dépenses'
                        : 'Bénéfice net',
                  ]}
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Legend
                  formatter={(val) =>
                    val === 'revenus' ? 'Revenus' : val === 'depenses' ? 'Dépenses' : 'Bénéfice net'
                  }
                  wrapperStyle={{ fontSize: '12px' }}
                />
                <Bar dataKey="revenus" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={26} />
                <Bar dataKey="depenses" fill="#EF4444" radius={[4, 4, 0, 0]} maxBarSize={26} />
                <Line type="monotone" dataKey="benefice" stroke="#2563EB" strokeWidth={2.5} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col">
          <div className="mb-3">
            <h2 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
              Répartition des dépenses
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Par catégorie sur la période
            </p>
          </div>
          {(summary?.charts.depensesParCategorie.length ?? 0) === 0 ? (
            <div className="flex-1 flex items-center justify-center text-center text-xs text-slate-400 py-10">
              Aucune dépense enregistrée sur cette période.
            </div>
          ) : (
            <div className="flex-1 min-h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={summary?.charts.depensesParCategorie ?? []}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={52}
                    outerRadius={80}
                    paddingAngle={2}
                  >
                    {(summary?.charts.depensesParCategorie ?? []).map((entry, idx) => (
                      <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val: unknown) => formatCurrency(Number(val ?? 0), devise)}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #E2E8F0', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Transaction Form */}
      {canManage ? (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <SlidersHorizontal className="w-5 h-5 text-[#2563EB]" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                  {editingId ? 'Modifier une opération' : 'Ajouter un revenu ou une dépense'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Les paiements clients sont déjà comptabilisés automatiquement lorsque la case ci-dessus est activée.
                </p>
              </div>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800">
              {(['Revenu', 'Dépense'] as FinanceType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleTypeSwitch(t)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    form.type === t
                      ? t === 'Revenu'
                        ? 'bg-[#10B981] text-white'
                        : 'bg-[#EF4444] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className={labelClass}>Catégorie *</label>
              <select
                value={form.categorie}
                onChange={(e) => setForm((f) => ({ ...f, categorie: e.target.value }))}
                className={inputClass}
              >
                {formCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Libellé *</label>
              <input
                type="text"
                required
                value={form.libelle}
                onChange={(e) => setForm((f) => ({ ...f, libelle: e.target.value }))}
                placeholder={
                  form.type === 'Dépense'
                    ? 'Ex. Abonnement Figma & Google Workspace'
                    : 'Ex. Animation atelier marketing digital'
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Montant ({devise}) *</label>
              <input
                type="number"
                required
                min="1"
                step="any"
                value={form.montant}
                onChange={(e) => setForm((f) => ({ ...f, montant: e.target.value }))}
                placeholder="0"
                className={`${inputClass} tabular-nums`}
              />
              {form.type === 'Dépense' && form.categorie === 'Salaires' && activePayroll > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      montant: String(activePayroll),
                      libelle: f.libelle || `Masse salariale mensuelle (${personnels.filter((p) => p.statut === 'Actif').length} actifs)`,
                    }))
                  }
                  className="mt-1 text-[11px] font-medium text-[#2563EB] hover:underline cursor-pointer"
                >
                  Utiliser masse salariale ({formatCurrency(activePayroll, devise)})
                </button>
              )}
            </div>

            <div>
              <label className={labelClass}>Date *</label>
              <input
                type="date"
                required
                value={form.dateTransaction}
                onChange={(e) => setForm((f) => ({ ...f, dateTransaction: e.target.value }))}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Mode de paiement</label>
              <select
                value={form.modePaiement}
                onChange={(e) => setForm((f) => ({ ...f, modePaiement: e.target.value }))}
                className={inputClass}
              >
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Référence</label>
              <input
                type="text"
                value={form.reference}
                onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))}
                placeholder="N° facture / reçu"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Client associé (optionnel)</label>
              <select
                value={form.clientId}
                onChange={(e) => setForm((f) => ({ ...f, clientId: e.target.value }))}
                className={inputClass}
              >
                <option value="">Aucun</option>
                {clients.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.codeClient} – {c.nomComplet}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-4">
              <label className={labelClass}>Notes (optionnel)</label>
              <input
                type="text"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Détails complémentaires, justificatif..."
                className={inputClass}
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => resetForm(form.type)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Réinitialiser
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white disabled:opacity-60 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {submitting
                ? 'Enregistrement...'
                : editingId
                  ? 'Mettre à jour'
                  : `Enregistrer ${form.type === 'Revenu' ? 'le revenu' : 'la dépense'}`}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 text-sm text-slate-600 dark:text-slate-400">
          Consultation en lecture seule : seul un{' '}
          <strong className="text-slate-900 dark:text-white">Administrateur</strong> ou{' '}
          <strong className="text-slate-900 dark:text-white">Gestionnaire</strong> peut enregistrer des revenus ou dépenses.
        </div>
      )}

      {/* Financial Ledger Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Journal des opérations financières
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {filteredTransactions.length} opération(s) affichée(s)
              {loading ? ' · Actualisation...' : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredTransactions.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={handleExportPDF}
              disabled={filteredTransactions.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              PDF
            </button>
          </div>
        </div>

        <div className="p-4 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Rechercher libellé, catégorie, réf..."
              className={`${inputClass} pl-9`}
            />
          </div>
          <select
            value={filterType}
            onChange={(e) => {
              setFilterType(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          >
            <option value="">Tous les types</option>
            <option value="Revenu">Revenus</option>
            <option value="Dépense">Dépenses</option>
          </select>
          <select
            value={filterCat}
            onChange={(e) => {
              setFilterCat(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          >
            <option value="">Toutes les catégories</option>
            {allCategories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">Date</th>
                <th className="px-4 py-3 whitespace-nowrap">Type</th>
                <th className="px-4 py-3 whitespace-nowrap">Catégorie</th>
                <th className="px-4 py-3 whitespace-nowrap">Libellé</th>
                <th className="px-4 py-3 whitespace-nowrap">Mode</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Montant</th>
                {canManage && <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td
                    colSpan={canManage ? 7 : 6}
                    className="px-5 py-12 text-center text-sm text-slate-500"
                  >
                    Aucune opération financière sur la période sélectionnée.
                  </td>
                </tr>
              ) : (
                paginated.map((t) => (
                  <tr
                    key={`${t.source}-${t.id}`}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDate(t.dateTransaction, dateFormat)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`text-xs font-semibold ${
                          t.type === 'Revenu' ? 'text-[#10B981]' : 'text-[#EF4444]'
                        }`}
                      >
                        • {t.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {t.categorie}
                    </td>
                    <td className="px-4 py-3 max-w-[280px]">
                      <p className="text-sm font-medium text-[#111827] dark:text-white truncate">
                        {t.libelle}
                      </p>
                      {(t.reference || t.source === 'paiement_client') && (
                        <p className="text-[11px] text-slate-400 truncate">
                          {t.source === 'paiement_client' ? 'Synchro module Paiements' : ''}
                          {t.source === 'paiement_client' && t.reference ? ' · ' : ''}
                          {t.reference ?? ''}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {t.modePaiement}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                        t.type === 'Revenu' ? 'text-[#10B981]' : 'text-[#EF4444]'
                      }`}
                    >
                      {t.type === 'Revenu' ? '+' : '-'} {formatCurrency(t.montant, devise)}
                    </td>
                    {canManage && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {t.source === 'manuel' ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => populateForEdit(t)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                              title="Modifier"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(t)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              title="Supprimer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">Auto</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-5 pb-4">
          <Pagination
            page={page}
            totalItems={filteredTransactions.length}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      </div>

      {/* Revenue Sources Breakdown */}
      {(summary?.charts.revenusParCategorie.length ?? 0) > 0 && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="mb-4">
            <h2 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
              Sources de revenus
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Ventilation par catégorie sur la période sélectionnée ({devise})
            </p>
          </div>
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={summary?.charts.revenusParCategorie ?? []}
                layout="vertical"
                margin={{ left: 16, right: 24 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" tickFormatter={compactAxis} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} width={130} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(v: unknown) => formatCurrency(Number(v ?? 0), devise)}
                  contentStyle={{ borderRadius: '10px', border: '1px solid #E2E8F0', fontSize: '12px' }}
                />
                <Bar dataKey="value" fill="#2563EB" radius={[0, 4, 4, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer cette opération ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement « ${deleteTarget.libelle} » (${formatCurrency(deleteTarget.montant, devise)}).`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
