import React, { useMemo, useState } from 'react';
import {
  Wallet,
  Plus,
  Trash2,
  Pencil,
  RotateCcw,
  Search,
  History,
  X,
  Download,
  FileSpreadsheet,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type {
  ClientRecord,
  FactureRecord,
  PaiementRecord,
} from '../shared/types.ts';
import { formatCurrency, formatDate, todayISO } from '../lib/format.ts';
import { exportToExcel, exportToPDF } from '../lib/exports.ts';
import { StatusLabel } from './ui/StatusText.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface PaiementsViewProps {
  paiements: PaiementRecord[];
  clients: ClientRecord[];
  factures: FactureRecord[];
  canManage: boolean;
  devise: string;
  dateFormat: string;
  onRefresh: () => Promise<void>;
}

interface PaymentFormState {
  clientId: string;
  factureId: string;
  montant: string;
  datePaiement: string;
  modePaiement: string;
  reference: string;
  notes: string;
}

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

const PAYMENT_MODES = [
  'Virement bancaire',
  'Wave',
  'Orange Money',
  'Espèces',
  'Chèque',
  'Carte bancaire',
];

function formatPdfAmount(amount: number, devise: string): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${rounded < 0 ? '-' : ''}${digits} ${devise}`;
}

const EMPTY_FORM = (): PaymentFormState => ({
  clientId: '',
  factureId: '',
  montant: '',
  datePaiement: todayISO(),
  modePaiement: 'Virement bancaire',
  reference: '',
  notes: '',
});

export function PaiementsView({
  paiements,
  clients,
  factures,
  canManage,
  devise,
  dateFormat,
  onRefresh,
}: PaiementsViewProps) {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<'soldes' | 'historique'>('soldes');

  const [form, setForm] = useState<PaymentFormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Filters: Soldes tab
  const [soldeQuery, setSoldeQuery] = useState('');
  const [soldeStatut, setSoldeStatut] = useState('');
  const [soldePage, setSoldePage] = useState(1);

  // Filters: Historique tab
  const [histQuery, setHistQuery] = useState('');
  const [histClient, setHistClient] = useState('');
  const [histMode, setHistMode] = useState('');
  const [histFrom, setHistFrom] = useState('');
  const [histTo, setHistTo] = useState('');
  const [histPage, setHistPage] = useState(1);

  const pageSize = 8;

  // Client history modal
  const [historyClientId, setHistoryClientId] = useState<number | null>(null);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<PaiementRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Compute live per-client balance rows from clients + paiements
  const clientBalances = useMemo(() => {
    const byClient = new Map<number, { total: number; count: number; lastDate: string | null }>();
    for (const p of paiements) {
      const prev = byClient.get(p.clientId) ?? { total: 0, count: 0, lastDate: null };
      prev.total += Number(p.montant || 0);
      prev.count += 1;
      if (!prev.lastDate || p.datePaiement > prev.lastDate) {
        prev.lastDate = p.datePaiement;
      }
      byClient.set(p.clientId, prev);
    }

    return clients.map((c) => {
      const stats = byClient.get(c.id) ?? { total: 0, count: 0, lastDate: null };
      const totalDu = Math.max(0, Number(c.montantContrat || 0));
      const totalPaye = stats.total;
      const soldeRestant = Math.max(0, totalDu - totalPaye);
      const progress = totalDu > 0 ? Math.min(100, Math.round((totalPaye / totalDu) * 100)) : totalPaye > 0 ? 100 : 0;
      const statut: 'Payé' | 'Partiellement payé' | 'Impayé' =
        totalPaye > 0 && (totalDu === 0 || totalPaye >= totalDu)
          ? 'Payé'
          : totalPaye > 0
            ? 'Partiellement payé'
            : 'Impayé';

      return {
        client: c,
        totalDu,
        totalPaye,
        soldeRestant,
        progress,
        paymentCount: stats.count,
        lastPaymentDate: stats.lastDate,
        statut,
      };
    });
  }, [clients, paiements]);

  const kpis = useMemo(() => {
    const totalEncaisse = paiements.reduce((acc, p) => acc + Number(p.montant || 0), 0);
    const totalContrats = clientBalances.reduce((acc, row) => acc + row.totalDu, 0);
    const soldeGlobal = clientBalances.reduce((acc, row) => acc + row.soldeRestant, 0);
    const soldesCount = clientBalances.filter((r) => r.statut === 'Payé').length;
    const partielsCount = clientBalances.filter((r) => r.statut === 'Partiellement payé').length;
    const impayesCount = clientBalances.filter((r) => r.statut === 'Impayé').length;
    const tauxRecouvrement =
      totalContrats > 0 ? Math.min(100, Math.round((totalEncaisse / totalContrats) * 100)) : 0;

    return {
      totalEncaisse,
      soldeGlobal,
      soldesCount,
      partielsCount,
      impayesCount,
      tauxRecouvrement,
    };
  }, [paiements, clientBalances]);

  // Invoices matching selected client inside the payment form
  const clientFactures = useMemo(() => {
    if (!form.clientId) return [];
    const cid = Number(form.clientId);
    return factures.filter((f) => f.clientId === cid && f.statut !== 'Annulée');
  }, [factures, form.clientId]);

  const selectedBalance = useMemo(() => {
    if (!form.clientId) return null;
    if (form.factureId) {
      const fac = factures.find((f) => String(f.id) === form.factureId);
      if (fac) {
        const reste = Math.max(0, Number(fac.totalTtc || 0) - Number(fac.montantPaye || 0));
        return {
          label: `Reste facture ${fac.numero}`,
          reste,
          total: Number(fac.totalTtc || 0),
        };
      }
    }
    const row = clientBalances.find((r) => String(r.client.id) === form.clientId);
    if (!row) return null;
    return {
      label: `Solde contrat ${row.client.codeClient}`,
      reste: row.soldeRestant,
      total: row.totalDu,
    };
  }, [form.clientId, form.factureId, factures, clientBalances]);

  // Filtered Soldes rows
  const filteredSoldes = useMemo(() => {
    const q = soldeQuery.trim().toLowerCase();
    return clientBalances
      .filter((r) => {
        if (q) {
          const hay = `${r.client.codeClient} ${r.client.nomComplet} ${r.client.nomEntreprise ?? ''} ${r.client.email}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (soldeStatut && r.statut !== soldeStatut) return false;
        return true;
      })
      .sort((a, b) => b.soldeRestant - a.soldeRestant);
  }, [clientBalances, soldeQuery, soldeStatut]);

  const paginatedSoldes = useMemo(
    () => filteredSoldes.slice((soldePage - 1) * pageSize, soldePage * pageSize),
    [filteredSoldes, soldePage],
  );

  // Filtered Historique rows
  const filteredHistorique = useMemo(() => {
    const q = histQuery.trim().toLowerCase();
    return paiements.filter((p) => {
      if (q) {
        const hay = `${p.clientNom ?? ''} ${p.clientCode ?? ''} ${p.clientEntreprise ?? ''} ${p.factureNumero ?? ''} ${p.reference ?? ''} ${p.modePaiement} ${p.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (histClient && String(p.clientId) !== histClient) return false;
      if (histMode && p.modePaiement !== histMode) return false;
      if (histFrom && p.datePaiement < histFrom) return false;
      if (histTo && p.datePaiement > histTo) return false;
      return true;
    });
  }, [paiements, histQuery, histClient, histMode, histFrom, histTo]);

  const paginatedHistorique = useMemo(
    () => filteredHistorique.slice((histPage - 1) * pageSize, histPage * pageSize),
    [filteredHistorique, histPage],
  );

  const historyModalData = useMemo(() => {
    if (!historyClientId) return null;
    const row = clientBalances.find((r) => r.client.id === historyClientId);
    if (!row) return null;
    const list = paiements.filter((p) => p.clientId === historyClientId);
    return { ...row, list };
  }, [historyClientId, clientBalances, paiements]);

  const resetForm = () => {
    setForm(EMPTY_FORM());
    setEditingId(null);
  };

  const prefillForClient = (clientId: number) => {
    const row = clientBalances.find((r) => r.client.id === clientId);
    setEditingId(null);
    setForm({
      clientId: String(clientId),
      factureId: '',
      montant: row && row.soldeRestant > 0 ? String(row.soldeRestant) : '',
      datePaiement: todayISO(),
      modePaiement: row?.client.modePaiement || 'Virement bancaire',
      reference: '',
      notes: '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const populateFormForEdit = (p: PaiementRecord) => {
    setEditingId(p.id);
    setForm({
      clientId: String(p.clientId),
      factureId: p.factureId ? String(p.factureId) : '',
      montant: String(p.montant),
      datePaiement: p.datePaiement,
      modePaiement: p.modePaiement || 'Virement bancaire',
      reference: p.reference ?? '',
      notes: p.notes ?? '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const applyPartialRatio = (ratio: number) => {
    if (!selectedBalance || selectedBalance.reste <= 0) return;
    const amount = Math.round(selectedBalance.reste * ratio);
    setForm((f) => ({ ...f, montant: String(Math.max(1, amount)) }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (!form.clientId) {
      showToast('Veuillez sélectionner un client.', 'error');
      return;
    }
    const montant = Number(form.montant);
    if (!Number.isFinite(montant) || montant <= 0) {
      showToast('Veuillez saisir un montant valide supérieur à 0.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        clientId: Number(form.clientId),
        factureId: form.factureId ? Number(form.factureId) : null,
        montant,
        datePaiement: form.datePaiement,
        modePaiement: form.modePaiement,
        reference: form.reference.trim() || null,
        notes: form.notes.trim() || null,
      };
      if (editingId) {
        await api.put(`/paiements/${editingId}`, payload);
        showToast('Paiement mis à jour et soldes recalculés.', 'success');
      } else {
        await api.post('/paiements', payload);
        showToast('Paiement enregistré et soldes mis à jour.', 'success');
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’enregistrement du paiement.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/paiements/${deleteTarget.id}`);
      showToast('Paiement supprimé et soldes recalculés.', 'success');
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer ce paiement.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportExcel = () => {
    exportToExcel({
      title: 'Historique des paiements',
      filename: `paiements-expert-digital-${todayISO()}`,
      columns: ['Date', 'Client', 'Code', 'Facture', 'Mode', 'Référence', `Montant (${devise})`, 'Notes'],
      rows: filteredHistorique.map((p) => [
        formatDate(p.datePaiement, dateFormat),
        p.clientEntreprise || p.clientNom || '—',
        p.clientCode ?? '—',
        p.factureNumero ?? '—',
        p.modePaiement,
        p.reference ?? '—',
        Number(p.montant || 0),
        p.notes ?? '',
      ]),
    });
  };

  const handleExportPDF = () => {
    const totalFiltered = filteredHistorique.reduce((acc, p) => acc + Number(p.montant || 0), 0);
    exportToPDF({
      title: 'Historique des paiements clients',
      subtitle: `${filteredHistorique.length} règlement(s) — Total : ${formatPdfAmount(totalFiltered, devise)}`,
      filename: `paiements-expert-digital-${todayISO()}`,
      columns: ['Date', 'Client', 'Facture', 'Mode', 'Référence', 'Montant'],
      rows: filteredHistorique.map((p) => [
        formatDate(p.datePaiement, dateFormat),
        p.clientEntreprise || p.clientNom || '—',
        p.factureNumero ?? '—',
        p.modePaiement,
        p.reference ?? '—',
        formatPdfAmount(Number(p.montant || 0), devise),
      ]),
    });
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total encaissé</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#10B981] tabular-nums">
            {formatCurrency(kpis.totalEncaisse, devise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {paiements.length} règlement(s) · Taux {kpis.tauxRecouvrement}%
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Solde restant global</p>
          <p
            className={`mt-2 font-display text-2xl font-bold tabular-nums ${
              kpis.soldeGlobal > 0 ? 'text-[#2563EB]' : 'text-[#111827] dark:text-white'
            }`}
          >
            {formatCurrency(kpis.soldeGlobal, devise)}
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Clients soldés</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {kpis.soldesCount}
            <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
              / {clients.length}
            </span>
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Partiels / impayés
          </p>
          <p className="mt-2 font-display text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
            {kpis.partielsCount}
            <span className="mx-1.5 text-slate-300 dark:text-slate-600 font-normal">/</span>
            <span className={kpis.impayesCount > 0 ? 'text-[#EF4444]' : 'text-slate-400'}>
              {kpis.impayesCount}
            </span>
          </p>
        </div>
      </div>

      {/* Record / Edit Payment Form */}
      {canManage ? (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Wallet className="w-5 h-5 text-[#2563EB]" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                  {editingId ? 'Modifier le paiement' : 'Enregistrer un paiement client'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Accepte les règlements partiels ou complets. Les soldes client et facture liée sont recalculés automatiquement.
                </p>
              </div>
            </div>
            {selectedBalance && (
              <div className="text-right">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{selectedBalance.label}</p>
                <p
                  className={`font-mono text-sm font-bold tabular-nums ${
                    selectedBalance.reste > 0 ? 'text-[#2563EB]' : 'text-[#10B981]'
                  }`}
                >
                  {formatCurrency(selectedBalance.reste, devise)} restant
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Client *</label>
              <select
                required
                value={form.clientId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const row = clientBalances.find((r) => String(r.client.id) === nextId);
                  setForm((f) => ({
                    ...f,
                    clientId: nextId,
                    factureId: '',
                    modePaiement: row?.client.modePaiement || f.modePaiement,
                  }));
                }}
                className={inputClass}
              >
                <option value="">Sélectionner un client...</option>
                {clientBalances.map((r) => (
                  <option key={r.client.id} value={String(r.client.id)}>
                    {r.client.codeClient} – {r.client.nomComplet} (reste :{' '}
                    {formatCurrency(r.soldeRestant, devise)})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>Facture associée (optionnel)</label>
              <select
                value={form.factureId}
                onChange={(e) => {
                  const fid = e.target.value;
                  const fac = clientFactures.find((item) => String(item.id) === fid);
                  setForm((f) => ({
                    ...f,
                    factureId: fid,
                    reference: f.reference || fac?.numero || '',
                  }));
                }}
                disabled={!form.clientId || clientFactures.length === 0}
                className={`${inputClass} disabled:opacity-60`}
              >
                <option value="">
                  {!form.clientId
                    ? 'Sélectionnez d’abord un client'
                    : clientFactures.length === 0
                      ? 'Aucune facture active pour ce client'
                      : 'Paiement général sur contrat client'}
                </option>
                {clientFactures.map((fac) => {
                  const resteFac = Math.max(0, Number(fac.totalTtc || 0) - Number(fac.montantPaye || 0));
                  return (
                    <option key={fac.id} value={String(fac.id)}>
                      {fac.numero} – {fac.objet} (reste : {formatCurrency(resteFac, devise)})
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className={labelClass}>Montant reçu ({devise}) *</label>
              <input
                type="number"
                required
                min="1"
                step="any"
                value={form.montant}
                onChange={(e) => setForm((f) => ({ ...f, montant: e.target.value }))}
                placeholder="Ex. 150000"
                className={`${inputClass} tabular-nums`}
              />
              {selectedBalance && selectedBalance.reste > 0 && (
                <div className="flex items-center gap-1.5 mt-1.5">
                  <button
                    type="button"
                    onClick={() => applyPartialRatio(0.25)}
                    className="px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    25%
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPartialRatio(0.5)}
                    className="px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    50%
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPartialRatio(1)}
                    className="px-2 py-0.5 text-[11px] font-medium rounded border border-blue-200 dark:border-blue-800 text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                  >
                    Solde
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className={labelClass}>Date de paiement *</label>
              <input
                type="date"
                required
                value={form.datePaiement}
                onChange={(e) => setForm((f) => ({ ...f, datePaiement: e.target.value }))}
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
              <label className={labelClass}>Référence / Reçu</label>
              <input
                type="text"
                value={form.reference}
                onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))}
                placeholder="Ex. VIR-2026-041"
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-4">
              <label className={labelClass}>Notes (optionnel)</label>
              <input
                type="text"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Ex. Acompte tranche 1/3, paiement partiel convenu..."
                className={inputClass}
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={resetForm}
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
                  : 'Enregistrer le paiement'}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 text-sm text-slate-600 dark:text-slate-400">
          Consultation en lecture seule : seul un{' '}
          <strong className="text-slate-900 dark:text-white">Administrateur</strong> ou{' '}
          <strong className="text-slate-900 dark:text-white">Gestionnaire</strong> peut enregistrer ou modifier des paiements.
        </div>
      )}

      {/* Main Tabbed Ledger */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Tabs header */}
        <div className="px-5 pt-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab('soldes')}
              className={`pb-3 text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'soldes'
                  ? 'border-[#2563EB] text-[#2563EB]'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Soldes clients ({clients.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('historique')}
              className={`pb-3 text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'historique'
                  ? 'border-[#2563EB] text-[#2563EB]'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Historique des paiements ({paiements.length})
            </button>
          </div>

          {activeTab === 'historique' && (
            <div className="flex items-center gap-2 pb-3">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={filteredHistorique.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={handleExportPDF}
                disabled={filteredHistorique.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                PDF
              </button>
            </div>
          )}
        </div>

        {/* Tab 1: Client Balances */}
        {activeTab === 'soldes' && (
          <>
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={soldeQuery}
                  onChange={(e) => {
                    setSoldeQuery(e.target.value);
                    setSoldePage(1);
                  }}
                  placeholder="Rechercher un client, code, e-mail..."
                  className={`${inputClass} pl-9`}
                />
              </div>
              <select
                value={soldeStatut}
                onChange={(e) => {
                  setSoldeStatut(e.target.value);
                  setSoldePage(1);
                }}
                className={`${inputClass} w-auto`}
                aria-label="Filtrer par statut de paiement"
              >
                <option value="">Tous les statuts</option>
                <option value="Impayé">Impayé</option>
                <option value="Partiellement payé">Partiellement payé</option>
                <option value="Payé">Payé</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Client</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Montant contrat</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Total payé</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Solde restant</th>
                    <th className="px-4 py-3 min-w-[140px] whitespace-nowrap">Progression</th>
                    <th className="px-4 py-3 whitespace-nowrap">Statut</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedSoldes.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                        {clients.length === 0
                          ? 'Aucun client enregistré. Ajoutez un client pour suivre ses paiements et soldes.'
                          : 'Aucun client ne correspond à votre recherche.'}
                      </td>
                    </tr>
                  ) : (
                    paginatedSoldes.map((row) => (
                      <tr
                        key={row.client.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p className="font-medium text-[#111827] dark:text-white leading-tight">
                            {row.client.nomEntreprise || row.client.nomComplet}
                          </p>
                          <p className="font-mono text-[11px] text-slate-400 mt-0.5">
                            {row.client.codeClient}
                            {row.paymentCount > 0 ? ` · ${row.paymentCount} paiement(s)` : ''}
                            {row.lastPaymentDate ? ` · dernier le ${formatDate(row.lastPaymentDate, dateFormat)}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {formatCurrency(row.totalDu, devise)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#10B981] tabular-nums whitespace-nowrap">
                          {formatCurrency(row.totalPaye, devise)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                            row.soldeRestant > 0 ? 'text-[#2563EB]' : 'text-[#10B981]'
                          }`}
                        >
                          {formatCurrency(row.soldeRestant, devise)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  row.progress >= 100
                                    ? 'bg-[#10B981]'
                                    : row.progress > 0
                                      ? 'bg-[#2563EB]'
                                      : 'bg-slate-300 dark:bg-slate-700'
                                }`}
                                style={{ width: `${row.progress}%` }}
                              />
                            </div>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums w-8 text-right">
                              {row.progress}%
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <StatusLabel status={row.statut} />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setHistoryClientId(row.client.id)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                              title="Voir l’historique du client"
                            >
                              <History className="w-4 h-4" />
                            </button>
                            {canManage && row.soldeRestant > 0 && (
                              <button
                                type="button"
                                onClick={() => prefillForClient(row.client.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Encaisser
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-5 pb-4">
              <Pagination
                page={soldePage}
                totalItems={filteredSoldes.length}
                pageSize={pageSize}
                onPageChange={setSoldePage}
              />
            </div>
          </>
        )}

        {/* Tab 2: Global Payment History */}
        {activeTab === 'historique' && (
          <>
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={histQuery}
                  onChange={(e) => {
                    setHistQuery(e.target.value);
                    setHistPage(1);
                  }}
                  placeholder="Rechercher réf., facture..."
                  className={`${inputClass} pl-9`}
                />
              </div>
              <select
                value={histClient}
                onChange={(e) => {
                  setHistClient(e.target.value);
                  setHistPage(1);
                }}
                className={inputClass}
                aria-label="Filtrer par client"
              >
                <option value="">Tous les clients</option>
                {clients.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.codeClient} – {c.nomComplet}
                  </option>
                ))}
              </select>
              <select
                value={histMode}
                onChange={(e) => {
                  setHistMode(e.target.value);
                  setHistPage(1);
                }}
                className={inputClass}
                aria-label="Filtrer par mode de paiement"
              >
                <option value="">Tous les modes</option>
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={histFrom}
                onChange={(e) => {
                  setHistFrom(e.target.value);
                  setHistPage(1);
                }}
                aria-label="Date de début"
                className={inputClass}
              />
              <input
                type="date"
                value={histTo}
                onChange={(e) => {
                  setHistTo(e.target.value);
                  setHistPage(1);
                }}
                aria-label="Date de fin"
                className={inputClass}
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Date</th>
                    <th className="px-4 py-3 whitespace-nowrap">Client</th>
                    <th className="px-4 py-3 whitespace-nowrap">Facture</th>
                    <th className="px-4 py-3 whitespace-nowrap">Mode</th>
                    <th className="px-4 py-3 whitespace-nowrap">Référence</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Montant</th>
                    {canManage && (
                      <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedHistorique.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canManage ? 7 : 6}
                        className="px-5 py-12 text-center text-sm text-slate-500"
                      >
                        {paiements.length === 0
                          ? 'Aucun paiement enregistré pour le moment.'
                          : 'Aucun paiement ne correspond aux filtres sélectionnés.'}
                      </td>
                    </tr>
                  ) : (
                    paginatedHistorique.map((p) => (
                      <tr
                        key={p.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {formatDate(p.datePaiement, dateFormat)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p className="font-medium text-[#111827] dark:text-white leading-tight">
                            {p.clientEntreprise || p.clientNom || `Client #${p.clientId}`}
                          </p>
                          {p.clientCode && (
                            <p className="font-mono text-[11px] text-slate-400">{p.clientCode}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[#2563EB] whitespace-nowrap">
                          {p.factureNumero ?? '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {p.modePaiement}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 max-w-[180px] truncate">
                          {p.reference || '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#10B981] tabular-nums whitespace-nowrap">
                          + {formatCurrency(p.montant, devise)}
                        </td>
                        {canManage && (
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => populateFormForEdit(p)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                title="Modifier"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(p)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                title="Supprimer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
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
                page={histPage}
                totalItems={filteredHistorique.length}
                pageSize={pageSize}
                onPageChange={setHistPage}
              />
            </div>
          </>
        )}
      </div>

      {/* Client Payment History Modal */}
      {historyModalData && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#111827] text-white flex items-center justify-between shrink-0">
              <div>
                <p className="text-xs font-mono text-blue-300">
                  {historyModalData.client.codeClient}
                </p>
                <h3 className="font-display text-lg font-bold">
                  {historyModalData.client.nomEntreprise || historyModalData.client.nomComplet}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHistoryClientId(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-5">
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3">
                  <p className="text-slate-500">Montant contrat</p>
                  <p className="mt-1 font-mono font-bold text-[#111827] dark:text-white tabular-nums">
                    {formatCurrency(historyModalData.totalDu, devise)}
                  </p>
                </div>
                <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 p-3">
                  <p className="text-slate-500">Total payé</p>
                  <p className="mt-1 font-mono font-bold text-[#10B981] tabular-nums">
                    {formatCurrency(historyModalData.totalPaye, devise)}
                  </p>
                </div>
                <div className="rounded-lg bg-blue-50/70 dark:bg-blue-950/30 p-3">
                  <p className="text-slate-500">Solde restant</p>
                  <p className="mt-1 font-mono font-bold text-[#2563EB] tabular-nums">
                    {formatCurrency(historyModalData.soldeRestant, devise)}
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Mode</th>
                      <th className="px-4 py-2.5">Facture / Réf.</th>
                      <th className="px-4 py-2.5 text-right">Montant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {historyModalData.list.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                          Aucun paiement enregistré pour ce client.
                        </td>
                      </tr>
                    ) : (
                      historyModalData.list.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap">
                            {formatDate(p.datePaiement, dateFormat)}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">{p.modePaiement}</td>
                          <td className="px-4 py-2.5 text-slate-500">
                            {p.factureNumero || p.reference || '—'}
                            {p.notes && <p className="text-[11px] text-slate-400">{p.notes}</p>}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#10B981] tabular-nums whitespace-nowrap">
                            {formatCurrency(p.montant, devise)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-end gap-2 shrink-0">
              {canManage && historyModalData.soldeRestant > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const cid = historyModalData.client.id;
                    setHistoryClientId(null);
                    prefillForClient(cid);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Ajouter un paiement
                </button>
              )}
              <button
                type="button"
                onClick={() => setHistoryClientId(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer ce paiement ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement ce règlement de ${formatCurrency(deleteTarget.montant, devise)} et recalculera automatiquement les soldes associés.`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
