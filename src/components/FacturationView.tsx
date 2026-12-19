import React, { useMemo, useState } from 'react';
import {
  Receipt,
  Plus,
  Trash2,
  Download,
  Eye,
  Pencil,
  Copy,
  RotateCcw,
  Search,
  X,
  CreditCard,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type {
  ClientRecord,
  DevisRecord,
  FactureRecord,
  FactureStatut,
  PackRecord,
  ParametresRecord,
} from '../shared/types.ts';
import { formatCurrency, formatDate, todayISO } from '../lib/format.ts';
import { exportFacturePDF } from '../lib/facturePdf.ts';
import { StatusLabel } from './ui/StatusText.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface FacturationViewProps {
  factures: FactureRecord[];
  clients: ClientRecord[];
  packs: PackRecord[];
  devisList: DevisRecord[];
  parametres: ParametresRecord | null;
  canManage: boolean;
  devise: string;
  dateFormat: string;
  onRefresh: () => Promise<void>;
}

interface LineForm {
  key: string;
  packId: number | null;
  designation: string;
  description: string;
  quantite: string;
  prixUnitaire: string;
}

interface FactureFormState {
  devisId: string;
  clientId: string;
  clientNom: string;
  clientEmail: string;
  clientTelephone: string;
  clientEntreprise: string;
  clientAdresse: string;
  objet: string;
  dateEmission: string;
  dateEcheance: string;
  modePaiement: string;
  remisePourcent: string;
  tvaPourcent: string;
  montantPaye: string;
  conditions: string;
  notes: string;
  statut: FactureStatut;
  lignes: LineForm[];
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

const FACTURE_STATUTS: FactureStatut[] = [
  'Brouillon',
  'Émise',
  'Payée',
  'Partiellement payée',
  'En retard',
  'Annulée',
];

function plusDaysISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function makeLineKey(): string {
  return `fl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

const EMPTY_LINE = (): LineForm => ({
  key: makeLineKey(),
  packId: null,
  designation: '',
  description: '',
  quantite: '1',
  prixUnitaire: '',
});

const EMPTY_FORM = (): FactureFormState => ({
  devisId: '',
  clientId: '',
  clientNom: '',
  clientEmail: '',
  clientTelephone: '',
  clientEntreprise: '',
  clientAdresse: '',
  objet: '',
  dateEmission: todayISO(),
  dateEcheance: plusDaysISO(30),
  modePaiement: 'Virement bancaire',
  remisePourcent: '0',
  tvaPourcent: '18',
  montantPaye: '0',
  conditions: 'Paiement exigible à 30 jours à compter de la date d’émission.',
  notes: '',
  statut: 'Émise',
  lignes: [EMPTY_LINE()],
});

export function FacturationView({
  factures,
  clients,
  packs,
  devisList,
  parametres,
  canManage,
  devise,
  dateFormat,
  onRefresh,
}: FacturationViewProps) {
  const { showToast } = useToast();
  const [form, setForm] = useState<FactureFormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingNumero, setEditingNumero] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [query, setQuery] = useState('');
  const [filterStatut, setFilterStatut] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [previewFacture, setPreviewFacture] = useState<FactureRecord | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<FactureRecord | null>(null);
  const [paymentMontant, setPaymentMontant] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayISO());
  const [paymentMode, setPaymentMode] = useState('Virement bancaire');
  const [savingPayment, setSavingPayment] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<FactureRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const today = todayISO();

  const liveTotals = useMemo(() => {
    const sousTotalHt = form.lignes.reduce((acc, l) => {
      const q = Number(l.quantite) || 0;
      const p = Number(l.prixUnitaire) || 0;
      return acc + Math.round(q * p);
    }, 0);
    const remisePct = Math.min(100, Math.max(0, Number(form.remisePourcent) || 0));
    const tvaPct = Math.min(100, Math.max(0, Number(form.tvaPourcent) || 0));
    const montantRemise = Math.round((sousTotalHt * remisePct) / 100);
    const totalHtNet = Math.max(0, sousTotalHt - montantRemise);
    const montantTva = Math.round((totalHtNet * tvaPct) / 100);
    const totalTtc = totalHtNet + montantTva;
    return { sousTotalHt, remisePct, tvaPct, montantRemise, totalHtNet, montantTva, totalTtc };
  }, [form.lignes, form.remisePourcent, form.tvaPourcent]);

  const stats = useMemo(() => {
    const active = factures.filter((f) => f.statut !== 'Annulée');
    const totalTtc = active.reduce((acc, f) => acc + Number(f.totalTtc || 0), 0);
    const totalEncaisse = active.reduce((acc, f) => acc + Number(f.montantPaye || 0), 0);
    const resteAEncaisser = Math.max(0, totalTtc - totalEncaisse);
    const enRetard = active.filter(
      (f) =>
        f.statut === 'En retard' ||
        ((f.statut === 'Émise' || f.statut === 'Partiellement payée') &&
          f.dateEcheance &&
          f.dateEcheance < today),
    ).length;
    return { total: factures.length, totalTtc, totalEncaisse, resteAEncaisser, enRetard };
  }, [factures, today]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return factures.filter((f) => {
      if (q) {
        const hay = `${f.numero} ${f.devisNumero ?? ''} ${f.clientNom} ${f.clientEntreprise ?? ''} ${f.objet}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterStatut && f.statut !== filterStatut) return false;
      return true;
    });
  }, [factures, query, filterStatut]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page],
  );

  const handleSelectClient = (clientId: string) => {
    const c = clients.find((item) => String(item.id) === clientId);
    if (!c) {
      setForm((f) => ({ ...f, clientId: '' }));
      return;
    }
    setForm((f) => ({
      ...f,
      clientId,
      clientNom: c.nomComplet,
      clientEmail: c.email,
      clientTelephone: c.telephone,
      clientEntreprise: c.nomEntreprise ?? '',
      clientAdresse: c.adresse ?? '',
      modePaiement: c.modePaiement || f.modePaiement,
    }));
  };

  const handleImportDevis = (devisIdStr: string) => {
    if (!devisIdStr) {
      setForm((f) => ({ ...f, devisId: '' }));
      return;
    }
    const d = devisList.find((item) => String(item.id) === devisIdStr);
    if (!d) return;
    setForm((f) => ({
      ...f,
      devisId: String(d.id),
      clientId: d.clientId ? String(d.clientId) : '',
      clientNom: d.clientNom,
      clientEmail: d.clientEmail ?? '',
      clientTelephone: d.clientTelephone ?? '',
      clientEntreprise: d.clientEntreprise ?? '',
      clientAdresse: d.clientAdresse ?? '',
      objet: d.objet,
      remisePourcent: String(d.remisePourcent ?? 0),
      tvaPourcent: String(d.tvaPourcent ?? 18),
      conditions: d.conditions || f.conditions,
      notes: d.notes ?? '',
      lignes:
        d.lignes && d.lignes.length > 0
          ? d.lignes.map((l) => ({
              key: makeLineKey(),
              packId: l.packId,
              designation: l.designation,
              description: l.description ?? '',
              quantite: String(l.quantite),
              prixUnitaire: String(l.prixUnitaire),
            }))
          : [EMPTY_LINE()],
    }));
    showToast(`Données importées depuis le devis ${d.numero}.`, 'info');
  };

  const handleAddPackLine = (packIdStr: string) => {
    if (!packIdStr) return;
    const pack = packs.find((p) => String(p.id) === packIdStr);
    if (!pack) return;
    const line: LineForm = {
      key: makeLineKey(),
      packId: pack.id,
      designation: `${pack.numero} – ${pack.nom}`,
      description: pack.description,
      quantite: '1',
      prixUnitaire: String(pack.prix),
    };
    setForm((f) => {
      const onlyBlank =
        f.lignes.length === 1 && !f.lignes[0].designation.trim() && !f.lignes[0].prixUnitaire;
      return {
        ...f,
        objet: f.objet || `Facturation ${pack.nom}`,
        lignes: onlyBlank ? [line] : [...f.lignes, line],
      };
    });
  };

  const updateLine = (key: string, patch: Partial<LineForm>) => {
    setForm((f) => ({
      ...f,
      lignes: f.lignes.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }));
  };

  const removeLine = (key: string) => {
    setForm((f) => ({
      ...f,
      lignes: f.lignes.length > 1 ? f.lignes.filter((l) => l.key !== key) : f.lignes,
    }));
  };

  const resetForm = () => {
    setForm(EMPTY_FORM());
    setEditingId(null);
    setEditingNumero(null);
  };

  const populateFormFromFacture = (f: FactureRecord, asDuplicate = false) => {
    setEditingId(asDuplicate ? null : f.id);
    setEditingNumero(asDuplicate ? null : f.numero);
    setForm({
      devisId: !asDuplicate && f.devisId ? String(f.devisId) : '',
      clientId: f.clientId ? String(f.clientId) : '',
      clientNom: f.clientNom,
      clientEmail: f.clientEmail ?? '',
      clientTelephone: f.clientTelephone ?? '',
      clientEntreprise: f.clientEntreprise ?? '',
      clientAdresse: f.clientAdresse ?? '',
      objet: asDuplicate ? `${f.objet} (copie)` : f.objet,
      dateEmission: asDuplicate ? todayISO() : f.dateEmission,
      dateEcheance: asDuplicate ? plusDaysISO(30) : f.dateEcheance,
      modePaiement: f.modePaiement || 'Virement bancaire',
      remisePourcent: String(f.remisePourcent ?? 0),
      tvaPourcent: String(f.tvaPourcent ?? 18),
      montantPaye: asDuplicate ? '0' : String(f.montantPaye ?? 0),
      conditions: f.conditions ?? '',
      notes: f.notes ?? '',
      statut: asDuplicate ? 'Brouillon' : f.statut,
      lignes:
        f.lignes && f.lignes.length > 0
          ? f.lignes.map((l) => ({
              key: makeLineKey(),
              packId: l.packId,
              designation: l.designation,
              description: l.description ?? '',
              quantite: String(l.quantite),
              prixUnitaire: String(l.prixUnitaire),
            }))
          : [EMPTY_LINE()],
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;

    const validLignes = form.lignes
      .filter((l) => l.designation.trim().length > 0)
      .map((l) => ({
        packId: l.packId,
        designation: l.designation.trim(),
        description: l.description.trim() || null,
        quantite: Number(l.quantite || 1),
        prixUnitaire: Number(l.prixUnitaire || 0),
      }));

    if (validLignes.length === 0) {
      showToast('Veuillez ajouter au moins une ligne à la facture.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        devisId: form.devisId ? Number(form.devisId) : null,
        clientId: form.clientId ? Number(form.clientId) : null,
        clientNom: form.clientNom,
        clientEmail: form.clientEmail || null,
        clientTelephone: form.clientTelephone || null,
        clientEntreprise: form.clientEntreprise || null,
        clientAdresse: form.clientAdresse || null,
        objet: form.objet,
        dateEmission: form.dateEmission,
        dateEcheance: form.dateEcheance,
        modePaiement: form.modePaiement,
        remisePourcent: Number(form.remisePourcent || 0),
        tvaPourcent: Number(form.tvaPourcent || 0),
        montantPaye: Number(form.montantPaye || 0),
        conditions: form.conditions || null,
        notes: form.notes || null,
        statut: form.statut,
        lignes: validLignes,
      };
      if (editingId) {
        await api.put(`/factures/${editingId}`, payload);
        showToast(`Facture ${editingNumero ?? ''} mise à jour.`, 'success');
      } else {
        const res = await api.post<{ facture: FactureRecord }>('/factures', payload);
        showToast(`Facture ${res.data.facture.numero} créée avec succès.`, 'success');
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’enregistrement de la facture.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (f: FactureRecord, statut: FactureStatut) => {
    try {
      await api.patch(`/factures/${f.id}/statut`, { statut });
      showToast(`Statut de ${f.numero} : ${statut}.`, 'success');
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de modifier le statut.'), 'error');
    }
  };

  const openPaymentModal = (f: FactureRecord) => {
    const remaining = Math.max(0, Number(f.totalTtc || 0) - Number(f.montantPaye || 0));
    setPaymentTarget(f);
    setPaymentMontant(remaining > 0 ? String(remaining) : '');
    setPaymentDate(todayISO());
    setPaymentMode(f.modePaiement || 'Virement bancaire');
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTarget) return;
    const montant = Number(paymentMontant);
    if (!Number.isFinite(montant) || montant <= 0) {
      showToast('Veuillez saisir un montant valide supérieur à 0.', 'error');
      return;
    }
    setSavingPayment(true);
    try {
      await api.post(`/factures/${paymentTarget.id}/paiement`, {
        montant,
        datePaiement: paymentDate,
        modePaiement: paymentMode,
      });
      showToast(`Paiement enregistré sur ${paymentTarget.numero}.`, 'success');
      setPaymentTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible d’enregistrer le paiement.'), 'error');
    } finally {
      setSavingPayment(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/factures/${deleteTarget.id}`);
      showToast(`Facture ${deleteTarget.numero} supprimée.`, 'success');
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer la facture.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total facturé TTC</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {formatCurrency(stats.totalTtc, devise)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.total} facture(s) au total
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total encaissé</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#10B981] tabular-nums">
            {formatCurrency(stats.totalEncaisse, devise)}
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Reste à encaisser</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#2563EB] tabular-nums">
            {formatCurrency(stats.resteAEncaisser, devise)}
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Factures en retard</p>
          <p
            className={`mt-2 font-display text-2xl font-bold tabular-nums ${
              stats.enRetard > 0 ? 'text-[#EF4444]' : 'text-[#111827] dark:text-white'
            }`}
          >
            {stats.enRetard}
          </p>
        </div>
      </div>

      {/* Invoice Generator Form */}
      {canManage ? (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Receipt className="w-5 h-5 text-[#2563EB]" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                  {editingId ? `Modifier la facture ${editingNumero ?? ''}` : 'Créer une nouvelle facture'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Numérotation automatique (FAC-AAAA-XXXX), calcul TVA et remises en temps réel, export PDF professionnel.
                </p>
              </div>
            </div>
            {!editingId && devisList.length > 0 && (
              <select
                value={form.devisId}
                onChange={(e) => handleImportDevis(e.target.value)}
                className="text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                aria-label="Importer un devis"
              >
                <option value="">Importer depuis un devis...</option>
                {devisList.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.numero} – {d.clientNom} ({formatCurrency(d.totalTtc, devise)})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Client & Invoice Meta */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Sélectionner un client existant (optionnel)</label>
              <select
                value={form.clientId}
                onChange={(e) => handleSelectClient(e.target.value)}
                className={inputClass}
              >
                <option value="">Saisie manuelle</option>
                {clients.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.codeClient} – {c.nomComplet}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Date d’émission *</label>
              <input
                type="date"
                required
                value={form.dateEmission}
                onChange={(e) => setForm((f) => ({ ...f, dateEmission: e.target.value }))}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Date d’échéance *</label>
              <input
                type="date"
                required
                value={form.dateEcheance}
                onChange={(e) => setForm((f) => ({ ...f, dateEcheance: e.target.value }))}
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>Nom complet / Contact *</label>
              <input
                type="text"
                required
                value={form.clientNom}
                onChange={(e) => setForm((f) => ({ ...f, clientNom: e.target.value }))}
                placeholder="Ex. Fatou Ndiaye"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Entreprise</label>
              <input
                type="text"
                value={form.clientEntreprise}
                onChange={(e) => setForm((f) => ({ ...f, clientEntreprise: e.target.value }))}
                placeholder="Raison sociale"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>E-mail</label>
              <input
                type="email"
                value={form.clientEmail}
                onChange={(e) => setForm((f) => ({ ...f, clientEmail: e.target.value }))}
                placeholder="client@entreprise.sn"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Téléphone</label>
              <input
                type="tel"
                value={form.clientTelephone}
                onChange={(e) => setForm((f) => ({ ...f, clientTelephone: e.target.value }))}
                placeholder="+221 77 000 00 00"
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>Objet de la facture *</label>
              <input
                type="text"
                required
                value={form.objet}
                onChange={(e) => setForm((f) => ({ ...f, objet: e.target.value }))}
                placeholder="Ex. Gestion réseaux sociaux & campagne Meta Ads"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Adresse client</label>
              <input
                type="text"
                value={form.clientAdresse}
                onChange={(e) => setForm((f) => ({ ...f, clientAdresse: e.target.value }))}
                placeholder="Dakar, Sénégal"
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
              <label className={labelClass}>Statut</label>
              <select
                value={form.statut}
                onChange={(e) => setForm((f) => ({ ...f, statut: e.target.value as FactureStatut }))}
                className={inputClass}
              >
                {FACTURE_STATUTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Déjà réglé ({devise})</label>
              <input
                type="number"
                min="0"
                step="100"
                value={form.montantPaye}
                onChange={(e) => setForm((f) => ({ ...f, montantPaye: e.target.value }))}
                className={`${inputClass} tabular-nums`}
              />
            </div>
          </div>

          {/* Line items */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
                Lignes facturées
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  defaultValue=""
                  onChange={(e) => {
                    handleAddPackLine(e.target.value);
                    e.target.value = '';
                  }}
                  className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  aria-label="Ajouter un pack existant"
                >
                  <option value="">+ Importer un pack...</option>
                  {packs.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.numero} – {p.nom} ({formatCurrency(p.prix, devise)})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, lignes: [...f.lignes, EMPTY_LINE()] }))}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Ajouter une ligne
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 min-w-[200px]">Désignation</th>
                    <th className="px-3 py-2.5 min-w-[200px]">Description</th>
                    <th className="px-3 py-2.5 w-24">Qté</th>
                    <th className="px-3 py-2.5 w-36">P.U. HT ({devise})</th>
                    <th className="px-3 py-2.5 w-36 text-right">Total HT</th>
                    <th className="px-2 py-2.5 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {form.lignes.map((line) => {
                    const lineTotal = Math.round(
                      (Number(line.quantite) || 0) * (Number(line.prixUnitaire) || 0),
                    );
                    return (
                      <tr key={line.key} className="align-top">
                        <td className="p-2">
                          <input
                            type="text"
                            required
                            value={line.designation}
                            onChange={(e) => updateLine(line.key, { designation: e.target.value })}
                            placeholder="Nom de la prestation"
                            className={inputClass}
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={line.description}
                            onChange={(e) => updateLine(line.key, { description: e.target.value })}
                            placeholder="Détails optionnels"
                            className={inputClass}
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            required
                            min="0.01"
                            step="any"
                            value={line.quantite}
                            onChange={(e) => updateLine(line.key, { quantite: e.target.value })}
                            className={`${inputClass} tabular-nums`}
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            required
                            min="0"
                            step="100"
                            value={line.prixUnitaire}
                            onChange={(e) => updateLine(line.key, { prixUnitaire: e.target.value })}
                            placeholder="0"
                            className={`${inputClass} tabular-nums`}
                          />
                        </td>
                        <td className="p-2 pt-4 text-right font-mono text-xs font-semibold text-[#111827] dark:text-white tabular-nums whitespace-nowrap">
                          {formatCurrency(lineTotal, devise)}
                        </td>
                        <td className="p-2 pt-3 text-right">
                          <button
                            type="button"
                            onClick={() => removeLine(line.key)}
                            disabled={form.lignes.length <= 1}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-[#EF4444] disabled:opacity-30 cursor-pointer"
                            aria-label="Retirer la ligne"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Totals + Conditions */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="lg:col-span-7 space-y-4">
              <div>
                <label className={labelClass}>Conditions de paiement</label>
                <textarea
                  rows={2}
                  value={form.conditions}
                  onChange={(e) => setForm((f) => ({ ...f, conditions: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Notes / Mentions légales</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="IBAN / coordonnées de paiement, référence bon de commande..."
                  className={inputClass}
                />
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-5 space-y-3">
              <div className="grid grid-cols-2 gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
                <div>
                  <label className={labelClass}>Remise (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={form.remisePourcent}
                    onChange={(e) => setForm((f) => ({ ...f, remisePourcent: e.target.value }))}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelClass}>TVA (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={form.tvaPourcent}
                    onChange={(e) => setForm((f) => ({ ...f, tvaPourcent: e.target.value }))}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
              </div>

              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Sous-total HT</span>
                  <span className="font-mono tabular-nums text-[#111827] dark:text-white">
                    {formatCurrency(liveTotals.sousTotalHt, devise)}
                  </span>
                </div>
                {liveTotals.remisePct > 0 && (
                  <div className="flex justify-between text-[#EF4444]">
                    <span>Remise ({liveTotals.remisePct}%)</span>
                    <span className="font-mono tabular-nums">
                      - {formatCurrency(liveTotals.montantRemise, devise)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Total HT net</span>
                  <span className="font-mono tabular-nums text-[#111827] dark:text-white">
                    {formatCurrency(liveTotals.totalHtNet, devise)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>TVA ({liveTotals.tvaPct}%)</span>
                  <span className="font-mono tabular-nums text-[#111827] dark:text-white">
                    {formatCurrency(liveTotals.montantTva, devise)}
                  </span>
                </div>
                <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
                  <span className="font-display font-bold text-[#111827] dark:text-white">
                    Total TTC
                  </span>
                  <span className="font-display text-xl font-bold text-[#2563EB] tabular-nums">
                    {formatCurrency(liveTotals.totalTtc, devise)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Réinitialiser
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Annuler
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? 'Enregistrement...'
                : editingId
                  ? 'Mettre à jour la facture'
                  : 'Générer la facture'}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 text-sm text-slate-600 dark:text-slate-400">
          Consultation en lecture seule : seul un{' '}
          <strong className="text-slate-900 dark:text-white">Administrateur</strong> ou{' '}
          <strong className="text-slate-900 dark:text-white">Gestionnaire</strong> peut créer ou modifier des factures.
        </div>
      )}

      {/* Invoices Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Historique des factures
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {filtered.length} facture(s) affichée(s) sur {factures.length}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Rechercher N°, client, objet..."
                className={`${inputClass} pl-9`}
              />
            </div>
            <select
              value={filterStatut}
              onChange={(e) => {
                setFilterStatut(e.target.value);
                setPage(1);
              }}
              className={`${inputClass} w-auto`}
              aria-label="Filtrer par statut"
            >
              <option value="">Tous les statuts</option>
              {FACTURE_STATUTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">Numéro</th>
                <th className="px-4 py-3 whitespace-nowrap">Client</th>
                <th className="px-4 py-3 whitespace-nowrap">Objet</th>
                <th className="px-4 py-3 whitespace-nowrap">Émission / Échéance</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Total TTC</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Reste dû</th>
                <th className="px-4 py-3 whitespace-nowrap">Statut</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-sm text-slate-500">
                    {factures.length === 0
                      ? 'Aucune facture enregistrée pour le moment. Créez votre première facture ci-dessus ou convertissez un devis.'
                      : 'Aucune facture ne correspond à votre recherche.'}
                  </td>
                </tr>
              ) : (
                paginated.map((f) => {
                  const reste = Math.max(0, Number(f.totalTtc || 0) - Number(f.montantPaye || 0));
                  const isOverdue =
                    f.statut !== 'Payée' &&
                    f.statut !== 'Annulée' &&
                    f.dateEcheance &&
                    f.dateEcheance < today;
                  return (
                    <tr
                      key={f.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="font-mono text-xs font-semibold text-[#2563EB]">{f.numero}</p>
                        {f.devisNumero && (
                          <p className="font-mono text-[10px] text-slate-400 mt-0.5">
                            Devis {f.devisNumero}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="font-medium text-[#111827] dark:text-white leading-tight">
                          {f.clientEntreprise || f.clientNom}
                        </p>
                        {f.clientEntreprise && f.clientNom !== f.clientEntreprise && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {f.clientNom}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 max-w-[240px] truncate">
                        {f.objet}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums whitespace-nowrap">
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatDate(f.dateEmission, dateFormat)}
                        </span>
                        <span className="text-slate-400"> → </span>
                        <span
                          className={
                            isOverdue
                              ? 'text-[#EF4444] font-semibold'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {formatDate(f.dateEcheance, dateFormat)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#111827] dark:text-white tabular-nums whitespace-nowrap">
                        {formatCurrency(f.totalTtc, devise)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono text-xs font-medium tabular-nums whitespace-nowrap ${
                          reste === 0 || f.statut === 'Annulée'
                            ? 'text-[#10B981]'
                            : isOverdue
                              ? 'text-[#EF4444]'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {f.statut === 'Annulée' ? '—' : formatCurrency(reste, devise)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {canManage ? (
                          <select
                            value={f.statut}
                            onChange={(e) => handleStatusChange(f, e.target.value as FactureStatut)}
                            className="text-xs px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                          >
                            {FACTURE_STATUTS.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <StatusLabel status={f.statut} />
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewFacture(f)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                            title="Aperçu"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canManage && reste > 0 && f.statut !== 'Annulée' && (
                            <button
                              type="button"
                              onClick={() => openPaymentModal(f)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                              title="Enregistrer un paiement"
                            >
                              <CreditCard className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => exportFacturePDF(f, parametres, dateFormat)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                            title="Télécharger en PDF"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => populateFormFromFacture(f, false)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                title="Modifier"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => populateFormFromFacture(f, true)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Dupliquer"
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(f)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                title="Supprimer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="px-5 pb-4">
          <Pagination
            page={page}
            totalItems={filtered.length}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      </div>

      {/* Payment Modal */}
      {paymentTarget && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRecordPayment}
            className="animate-modal-in w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-[#111827] dark:text-white">
                  Enregistrer un paiement
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">{paymentTarget.numero}</p>
              </div>
              <button
                type="button"
                onClick={() => setPaymentTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex justify-between text-xs bg-slate-50 dark:bg-slate-800/60 rounded-lg px-3 py-2.5">
                <span className="text-slate-500">Reste à payer</span>
                <span className="font-mono font-semibold text-[#111827] dark:text-white tabular-nums">
                  {formatCurrency(
                    Math.max(0, Number(paymentTarget.totalTtc) - Number(paymentTarget.montantPaye)),
                    devise,
                  )}
                </span>
              </div>
              <div>
                <label className={labelClass}>Montant encaissé ({devise}) *</label>
                <input
                  type="number"
                  required
                  min="1"
                  step="any"
                  value={paymentMontant}
                  onChange={(e) => setPaymentMontant(e.target.value)}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelClass}>Date de paiement *</label>
                <input
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Mode de paiement</label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value)}
                  className={inputClass}
                >
                  {PAYMENT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/40 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPaymentTarget(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingPayment}
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-[#10B981] hover:bg-emerald-600 text-white disabled:opacity-60 cursor-pointer"
              >
                {savingPayment ? 'Validation...' : 'Valider le paiement'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Preview Modal */}
      {previewFacture && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#111827] text-white flex items-center justify-between shrink-0">
              <div>
                <p className="text-xs text-blue-300 font-mono">
                  {previewFacture.numero}
                  {previewFacture.devisNumero ? ` · Réf. devis ${previewFacture.devisNumero}` : ''}
                </p>
                <h3 className="font-display text-lg font-bold">{previewFacture.objet}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewFacture(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-6 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs font-semibold text-[#2563EB] mb-1">ÉMETTEUR</p>
                  <p className="font-semibold text-[#111827] dark:text-white">
                    {parametres?.nomEntreprise ?? 'EXPERT DIGITAL'}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">{parametres?.adresse}</p>
                  <p className="text-xs text-slate-500">
                    {parametres?.email} · {parametres?.telephone}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#2563EB] mb-1">FACTURÉ À</p>
                  <p className="font-semibold text-[#111827] dark:text-white">
                    {previewFacture.clientEntreprise || previewFacture.clientNom}
                  </p>
                  {previewFacture.clientEntreprise &&
                    previewFacture.clientNom !== previewFacture.clientEntreprise && (
                      <p className="text-xs text-slate-500">{previewFacture.clientNom}</p>
                    )}
                  <p className="text-xs text-slate-500">
                    {[previewFacture.clientEmail, previewFacture.clientTelephone]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {previewFacture.clientAdresse && (
                    <p className="text-xs text-slate-500">{previewFacture.clientAdresse}</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
                <span className="tabular-nums">
                  Émise le :{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {formatDate(previewFacture.dateEmission, dateFormat)}
                  </strong>
                </span>
                <span className="tabular-nums">
                  Échéance :{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {formatDate(previewFacture.dateEcheance, dateFormat)}
                  </strong>
                </span>
                <span>
                  Mode :{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {previewFacture.modePaiement}
                  </strong>
                </span>
                <StatusLabel status={previewFacture.statut} />
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Désignation</th>
                      <th className="px-4 py-2.5 text-center">Qté</th>
                      <th className="px-4 py-2.5 text-right">P.U. HT</th>
                      <th className="px-4 py-2.5 text-right">Total HT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {previewFacture.lignes.map((l, idx) => (
                      <tr key={l.id ?? idx}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#111827] dark:text-white">{l.designation}</p>
                          {l.description && (
                            <p className="text-slate-500 mt-0.5">{l.description}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center tabular-nums">{l.quantite}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatCurrency(l.prixUnitaire, devise)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-[#111827] dark:text-white">
                          {formatCurrency(l.totalLigne, devise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <div className="w-full max-w-xs space-y-2 text-xs">
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Sous-total HT</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(previewFacture.sousTotalHt, devise)}
                    </span>
                  </div>
                  {previewFacture.remisePourcent > 0 && (
                    <div className="flex justify-between text-[#EF4444]">
                      <span>Remise ({previewFacture.remisePourcent}%)</span>
                      <span className="font-mono tabular-nums">
                        - {formatCurrency(previewFacture.montantRemise, devise)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>TVA ({previewFacture.tvaPourcent}%)</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(previewFacture.montantTva, devise)}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex justify-between text-sm font-bold text-[#2563EB]">
                    <span>TOTAL TTC</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(previewFacture.totalTtc, devise)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#10B981]">
                    <span>Déjà réglé</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(previewFacture.montantPaye, devise)}
                    </span>
                  </div>
                  <div className="flex justify-between font-semibold text-slate-900 dark:text-white">
                    <span>Reste à payer</span>
                    <span className="font-mono tabular-nums">
                      {formatCurrency(
                        Math.max(
                          0,
                          Number(previewFacture.totalTtc) - Number(previewFacture.montantPaye),
                        ),
                        devise,
                      )}
                    </span>
                  </div>
                </div>
              </div>

              {(previewFacture.conditions || previewFacture.notes) && (
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-400">
                  {previewFacture.conditions && (
                    <p>
                      <strong className="text-slate-900 dark:text-white">Conditions : </strong>
                      {previewFacture.conditions}
                    </p>
                  )}
                  {previewFacture.notes && (
                    <p>
                      <strong className="text-slate-900 dark:text-white">Notes : </strong>
                      {previewFacture.notes}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => exportFacturePDF(previewFacture, parametres, dateFormat)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Télécharger PDF
              </button>
              <button
                type="button"
                onClick={() => setPreviewFacture(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer cette facture ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement la facture ${deleteTarget.numero} (${deleteTarget.clientNom}).`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
