import React, { useMemo, useState } from 'react';
import {
  Search,
  Download,
  FileSpreadsheet,
  Eye,
  Pencil,
  Trash2,
  X,
  RotateCcw,
  UserPlus,
  ArrowUpDown,
  Plus,
  Check,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type { ClientDetailResponse, ClientRecord, PackRecord } from '../shared/types.ts';
import { exportToExcel, exportToPDF } from '../lib/exports.ts';
import { formatCurrency, formatDate, formatDateTime, getInitials, safeUrl, todayISO } from '../lib/format.ts';
import { ImageUpload } from './ui/ImageUpload.tsx';
import { StatusLabel } from './ui/StatusText.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface ClientsViewProps {
  clients: ClientRecord[];
  packs: PackRecord[];
  canManage: boolean;
  devise: string;
  dateFormat: string;
  onRefresh: () => Promise<void>;
}

interface ClientFormState {
  photoUrl: string | null;
  nomComplet: string;
  typeClient: 'Particulier' | 'Entreprise';
  telephone: string;
  email: string;
  adresse: string;
  secteurActivite: string;
  nomEntreprise: string;
  packId: string;
  dateSouscription: string;
  dateDebut: string;
  dateFin: string;
  montantContrat: string;
  modePaiement: string;
  statutPaiement: 'Payé' | 'Partiellement payé' | 'Impayé';
  statutClient: 'Actif' | 'En attente' | 'Inactif';
  description: string;
}

const EMPTY_FORM = (): ClientFormState => ({
  photoUrl: null,
  nomComplet: '',
  typeClient: 'Entreprise',
  telephone: '',
  email: '',
  adresse: '',
  secteurActivite: '',
  nomEntreprise: '',
  packId: '',
  dateSouscription: todayISO(),
  dateDebut: todayISO(),
  dateFin: '',
  montantContrat: '',
  modePaiement: 'Virement bancaire',
  statutPaiement: 'Impayé',
  statutClient: 'Actif',
  description: '',
});

const MODES_PAIEMENT = [
  'Virement bancaire',
  'Wave',
  'Orange Money',
  'Espèces',
  'Chèque',
  'Carte bancaire',
];

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

type SortKey = 'dateSouscription' | 'montantContrat' | 'nomComplet';

export function ClientsView({
  clients,
  packs,
  canManage,
  devise,
  dateFormat,
  onRefresh,
}: ClientsViewProps) {
  const { showToast } = useToast();
  const [form, setForm] = useState<ClientFormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [query, setQuery] = useState('');
  const [filterPack, setFilterPack] = useState('');
  const [filterStatut, setFilterStatut] = useState('');
  const [filterPaiement, setFilterPaiement] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('dateSouscription');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [detail, setDetail] = useState<ClientDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<'contrat' | 'prestations' | 'paiements' | 'activites'>('contrat');

  // Inline payment / prestation forms inside Client Detail modal
  const [newPayAmount, setNewPayAmount] = useState('');
  const [newPayDate, setNewPayDate] = useState(todayISO());
  const [newPayMode, setNewPayMode] = useState('Virement bancaire');
  const [newPayRef, setNewPayRef] = useState('');
  const [newPayNotes, setNewPayNotes] = useState('');

  const [newPrestTitre, setNewPrestTitre] = useState('');
  const [newPrestStatut, setNewPrestStatut] = useState<'Planifiée' | 'En cours' | 'En pause' | 'Terminée'>('En cours');
  const [newPrestDebut, setNewPrestDebut] = useState(todayISO());
  const [newPrestFin, setNewPrestFin] = useState('');
  const [newPrestNotes, setNewPrestNotes] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<ClientRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const selectedPack = useMemo(
    () => packs.find((p) => String(p.id) === form.packId),
    [packs, form.packId],
  );

  const handlePackChange = (nextPackId: string) => {
    const pack = packs.find((p) => String(p.id) === nextPackId);
    setForm((f) => ({
      ...f,
      packId: nextPackId,
      montantContrat: pack ? String(pack.prix) : f.montantContrat,
    }));
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = clients.filter((c) => {
      if (q) {
        const hay = `${c.codeClient} ${c.nomComplet} ${c.nomEntreprise ?? ''} ${c.email} ${c.telephone} ${c.packNom ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterPack && String(c.packId ?? '') !== filterPack) return false;
      if (filterStatut && c.statutClient !== filterStatut) return false;
      if (filterPaiement && c.statutPaiement !== filterPaiement) return false;
      return true;
    });

    return list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'montantContrat') {
        cmp = Number(a.montantContrat) - Number(b.montantContrat);
      } else if (sortKey === 'nomComplet') {
        cmp = a.nomComplet.localeCompare(b.nomComplet, 'fr');
      } else {
        cmp = a.dateSouscription.localeCompare(b.dateSouscription);
      }
      return sortAsc ? cmp : -cmp;
    });
  }, [clients, query, filterPack, filterStatut, filterPaiement, sortKey, sortAsc]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page],
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'nomComplet');
    }
  };

  const resetForm = () => {
    setForm(EMPTY_FORM());
    setEditingId(null);
  };

  const handleEdit = (c: ClientRecord) => {
    setEditingId(c.id);
    setForm({
      photoUrl: c.photoUrl,
      nomComplet: c.nomComplet,
      typeClient: c.typeClient,
      telephone: c.telephone,
      email: c.email,
      adresse: c.adresse ?? '',
      secteurActivite: c.secteurActivite ?? '',
      nomEntreprise: c.nomEntreprise ?? '',
      packId: c.packId ? String(c.packId) : '',
      dateSouscription: c.dateSouscription,
      dateDebut: c.dateDebut ?? '',
      dateFin: c.dateFin ?? '',
      montantContrat: String(c.montantContrat ?? 0),
      modePaiement: c.modePaiement,
      statutPaiement: c.statutPaiement,
      statutClient: c.statutClient,
      description: c.description ?? '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSubmitting(true);
    try {
      const payload = {
        ...form,
        packId: form.packId ? Number(form.packId) : null,
        montantContrat: Number(form.montantContrat || 0),
        adresse: form.adresse || null,
        secteurActivite: form.secteurActivite || null,
        nomEntreprise: form.nomEntreprise || null,
        dateDebut: form.dateDebut || null,
        dateFin: form.dateFin || null,
        description: form.description || null,
      };
      if (editingId) {
        await api.put(`/clients/${editingId}`, payload);
        showToast('Client mis à jour avec succès.', 'success');
      } else {
        await api.post('/clients', payload);
        showToast('Client enregistré avec succès.', 'success');
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’enregistrement du client.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openDetail = async (id: number) => {
    setDetailLoading(true);
    setDetailTab('contrat');
    try {
      const res = await api.get<ClientDetailResponse>(`/clients/${id}`);
      setDetail(res.data);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger la fiche client.'), 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await api.post(`/clients/${detail.client.id}/paiements`, {
        montant: Number(newPayAmount),
        datePaiement: newPayDate,
        modePaiement: newPayMode,
        reference: newPayRef || null,
        notes: newPayNotes || null,
      });
      setNewPayAmount('');
      setNewPayRef('');
      setNewPayNotes('');
      showToast('Paiement enregistré. Le statut du contrat a été mis à jour.', 'success');
      await openDetail(detail.client.id);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’ajout du paiement.'), 'error');
    }
  };

  const handleDeletePayment = async (paymentId: number) => {
    if (!detail) return;
    try {
      await api.delete(`/paiements/${paymentId}`);
      showToast('Paiement supprimé.', 'success');
      await openDetail(detail.client.id);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer le paiement.'), 'error');
    }
  };

  const handleAddPrestation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await api.post(`/clients/${detail.client.id}/prestations`, {
        packId: detail.client.packId,
        titre: newPrestTitre,
        statut: newPrestStatut,
        dateDebut: newPrestDebut,
        dateFin: newPrestFin || null,
        notes: newPrestNotes || null,
      });
      setNewPrestTitre('');
      setNewPrestFin('');
      setNewPrestNotes('');
      showToast('Prestation ajoutée au dossier client.', 'success');
      await openDetail(detail.client.id);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible d’ajouter la prestation.'), 'error');
    }
  };

  const handleUpdatePrestationStatut = async (
    prest: ClientDetailResponse['prestations'][number],
    nextStatut: 'Planifiée' | 'En cours' | 'En pause' | 'Terminée',
  ) => {
    if (!detail) return;
    try {
      await api.put(`/prestations/${prest.id}`, {
        packId: prest.packId,
        titre: prest.titre,
        statut: nextStatut,
        dateDebut: prest.dateDebut,
        dateFin: prest.dateFin,
        notes: prest.notes,
      });
      showToast('Statut de la prestation mis à jour.', 'success');
      await openDetail(detail.client.id);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de la mise à jour.'), 'error');
    }
  };

  const handleDeletePrestation = async (prestId: number) => {
    if (!detail) return;
    try {
      await api.delete(`/prestations/${prestId}`);
      showToast('Prestation supprimée.', 'success');
      await openDetail(detail.client.id);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer la prestation.'), 'error');
    }
  };

  const handleDeleteClient = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/clients/${deleteTarget.id}`);
      showToast('Client supprimé avec succès.', 'success');
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer le client.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportPDF = () => {
    exportToPDF({
      title: 'Liste des clients – EXPERT DIGITAL',
      subtitle: `${filtered.length} client(s) affiché(s)`,
      filename: 'expert-digital-clients',
      columns: ['ID', 'Client', 'Téléphone', 'E-mail', 'Pack', 'Montant', 'Souscription', 'Paiement', 'Statut'],
      rows: filtered.map((c) => [
        c.codeClient,
        c.nomComplet,
        c.telephone,
        c.email,
        c.packNom ?? '—',
        formatCurrency(c.montantContrat, devise),
        formatDate(c.dateSouscription, dateFormat),
        c.statutPaiement,
        c.statutClient,
      ]),
    });
  };

  const handleExportExcel = () => {
    exportToExcel({
      title: 'Clients',
      filename: 'expert-digital-clients',
      columns: ['Code', 'Client', 'Type', 'Entreprise', 'Téléphone', 'E-mail', 'Pack', `Montant (${devise})`, 'Souscription', 'Paiement', 'Statut'],
      rows: filtered.map((c) => [
        c.codeClient,
        c.nomComplet,
        c.typeClient,
        c.nomEntreprise ?? '',
        c.telephone,
        c.email,
        c.packNom ?? '',
        c.montantContrat,
        c.dateSouscription,
        c.statutPaiement,
        c.statutClient,
      ]),
    });
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Add/Edit Client Form */}
      {canManage ? (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <UserPlus className="w-5 h-5 text-[#2563EB]" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                  {editingId ? 'Modifier le dossier client' : 'Ajouter un nouveau client'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  La sélection d’un pack charge automatiquement ses prestations et son tarif de référence.
                </p>
              </div>
            </div>
            {editingId && (
              <span className="text-xs font-medium text-[#2563EB]">
                Édition en cours (#{editingId})
              </span>
            )}
          </div>

          <div className="mb-5">
            <ImageUpload
              label="Photo ou logo du client"
              value={form.photoUrl}
              fallbackName={form.nomComplet || 'CL'}
              shape="rounded"
              onChange={(url) => setForm((f) => ({ ...f, photoUrl: url }))}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Nom complet ou raison sociale *</label>
              <input
                type="text"
                required
                value={form.nomComplet}
                onChange={(e) => setForm((f) => ({ ...f, nomComplet: e.target.value }))}
                placeholder="Ex. Teranga Groupe SARL"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Type de client</label>
              <select
                value={form.typeClient}
                onChange={(e) =>
                  setForm((f) => ({ ...f, typeClient: e.target.value as ClientFormState['typeClient'] }))
                }
                className={inputClass}
              >
                <option value="Entreprise">Entreprise</option>
                <option value="Particulier">Particulier</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Nom de l’entreprise</label>
              <input
                type="text"
                value={form.nomEntreprise}
                onChange={(e) => setForm((f) => ({ ...f, nomEntreprise: e.target.value }))}
                placeholder="Si applicable"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>Téléphone *</label>
              <input
                type="tel"
                required
                value={form.telephone}
                onChange={(e) => setForm((f) => ({ ...f, telephone: e.target.value }))}
                placeholder="+221 77 000 00 00"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Adresse e-mail *</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="contact@client.com"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Secteur d’activité</label>
              <input
                type="text"
                value={form.secteurActivite}
                onChange={(e) => setForm((f) => ({ ...f, secteurActivite: e.target.value }))}
                placeholder="Ex. Immobilier, Commerce, Santé"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Adresse</label>
              <input
                type="text"
                value={form.adresse}
                onChange={(e) => setForm((f) => ({ ...f, adresse: e.target.value }))}
                placeholder="Ville, quartier"
                className={inputClass}
              />
            </div>

            {/* Linked Pack selector */}
            <div className="sm:col-span-2">
              <label className={labelClass}>Pack souscrit (lié à Nos Packs)</label>
              <select
                value={form.packId}
                onChange={(e) => handlePackChange(e.target.value)}
                className={inputClass}
              >
                <option value="">Sélectionner un pack...</option>
                {packs.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.numero} – {p.nom} ({formatCurrency(p.prix, devise)} · {p.duree})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Montant du contrat ({devise}) *</label>
              <input
                type="number"
                required
                min="0"
                step="100"
                value={form.montantContrat}
                onChange={(e) => setForm((f) => ({ ...f, montantContrat: e.target.value }))}
                placeholder="Ex. 250000"
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div>
              <label className={labelClass}>Mode de paiement</label>
              <select
                value={form.modePaiement}
                onChange={(e) => setForm((f) => ({ ...f, modePaiement: e.target.value }))}
                className={inputClass}
              >
                {MODES_PAIEMENT.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {/* Auto-loaded pack info banner */}
            {selectedPack && (
              <div className="sm:col-span-2 lg:col-span-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <p className="text-xs font-semibold text-[#111827] dark:text-white">
                    {selectedPack.numero} – {selectedPack.nom} · {selectedPack.duree}
                  </p>
                  <span className="text-xs font-mono font-medium text-[#2563EB] tabular-nums">
                    Tarif catalogue : {formatCurrency(selectedPack.prix, devise)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mb-2">
                  {selectedPack.description}
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                  {(selectedPack.prestations ?? []).slice(0, 6).map((item, idx) => (
                    <span key={idx} className="inline-flex items-center gap-1">
                      <Check className="w-3 h-3 text-[#10B981]" />
                      {item}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className={labelClass}>Date de souscription *</label>
              <input
                type="date"
                required
                value={form.dateSouscription}
                onChange={(e) => setForm((f) => ({ ...f, dateSouscription: e.target.value }))}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Début de prestation</label>
              <input
                type="date"
                value={form.dateDebut}
                onChange={(e) => setForm((f) => ({ ...f, dateDebut: e.target.value }))}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Fin de prestation</label>
              <input
                type="date"
                value={form.dateFin}
                onChange={(e) => setForm((f) => ({ ...f, dateFin: e.target.value }))}
                className={inputClass}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Paiement</label>
                <select
                  value={form.statutPaiement}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      statutPaiement: e.target.value as ClientFormState['statutPaiement'],
                    }))
                  }
                  className={inputClass}
                >
                  <option value="Payé">Payé</option>
                  <option value="Partiellement payé">Partiel</option>
                  <option value="Impayé">Impayé</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Statut client</label>
                <select
                  value={form.statutClient}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      statutClient: e.target.value as ClientFormState['statutClient'],
                    }))
                  }
                  className={inputClass}
                >
                  <option value="Actif">Actif</option>
                  <option value="En attente">En attente</option>
                  <option value="Inactif">Inactif</option>
                </select>
              </div>
            </div>

            <div className="sm:col-span-2 lg:col-span-4">
              <label className={labelClass}>Description / Observations</label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Objectifs du client, modalités contractuelles ou remarques particulières"
                className={inputClass}
              />
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Réinitialiser
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                Annuler
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {submitting
                ? 'Enregistrement...'
                : editingId
                  ? 'Mettre à jour'
                  : 'Enregistrer'}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 text-sm text-slate-600 dark:text-slate-400">
          Consultation en lecture seule : contactez un <strong className="text-slate-900 dark:text-white">Administrateur</strong> ou <strong className="text-slate-900 dark:text-white">Gestionnaire</strong> pour modifier les dossiers clients.
        </div>
      )}

      {/* Clients Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                Portefeuille clients
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {filtered.length} client(s) affiché(s) sur {clients.length}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportPDF}
                disabled={filtered.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export PDF
              </button>
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={filtered.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export Excel
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Rechercher un client..."
                className={`${inputClass} pl-9`}
              />
            </div>
            <select
              value={filterPack}
              onChange={(e) => {
                setFilterPack(e.target.value);
                setPage(1);
              }}
              className={inputClass}
              aria-label="Filtrer par pack"
            >
              <option value="">Tous les packs</option>
              {packs.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.numero} – {p.nom}
                </option>
              ))}
            </select>
            <select
              value={filterStatut}
              onChange={(e) => {
                setFilterStatut(e.target.value);
                setPage(1);
              }}
              className={inputClass}
              aria-label="Filtrer par statut client"
            >
              <option value="">Tous les statuts</option>
              <option value="Actif">Actif</option>
              <option value="En attente">En attente</option>
              <option value="Inactif">Inactif</option>
            </select>
            <select
              value={filterPaiement}
              onChange={(e) => {
                setFilterPaiement(e.target.value);
                setPage(1);
              }}
              className={inputClass}
              aria-label="Filtrer par paiement"
            >
              <option value="">Tous les paiements</option>
              <option value="Payé">Payé</option>
              <option value="Partiellement payé">Partiellement payé</option>
              <option value="Impayé">Impayé</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">ID</th>
                <th className="px-4 py-3 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('nomComplet')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Client
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-4 py-3 whitespace-nowrap">Téléphone</th>
                <th className="px-4 py-3 whitespace-nowrap">E-mail</th>
                <th className="px-4 py-3 whitespace-nowrap">Pack souscrit</th>
                <th className="px-4 py-3 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('montantContrat')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Montant
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-4 py-3 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('dateSouscription')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Souscription
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-4 py-3 whitespace-nowrap">Paiement</th>
                <th className="px-4 py-3 whitespace-nowrap">Statut</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-5 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    {clients.length === 0
                      ? 'Aucun client enregistré pour le moment. Utilisez le formulaire ci-dessus pour créer votre premier dossier client.'
                      : 'Aucun client ne correspond à vos filtres.'}
                  </td>
                </tr>
              ) : (
                paginated.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {c.codeClient}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[11px] font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                          {safeUrl(c.photoUrl) ? (
                            <img
                              src={safeUrl(c.photoUrl)}
                              alt={c.nomComplet}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span>{getInitials(c.nomComplet)}</span>
                          )}
                        </div>
                        <div>
                          <p className="font-medium text-[#111827] dark:text-white leading-tight">
                            {c.nomComplet}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {c.typeClient}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {c.telephone}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {c.email}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {c.packNom ? `${c.packNumero ?? ''} · ${c.packNom}` : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-[#111827] dark:text-white tabular-nums whitespace-nowrap">
                      {formatCurrency(c.montantContrat, devise)}
                    </td>
                    <td className="px-4 py-3 text-slate-500 dark:text-slate-400 font-mono text-xs tabular-nums whitespace-nowrap">
                      {formatDate(c.dateSouscription, dateFormat)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusLabel status={c.statutPaiement} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusLabel status={c.statutClient} />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openDetail(c.id)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                          title="Consulter le dossier"
                          aria-label="Consulter le dossier"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleEdit(c)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                              title="Modifier"
                              aria-label="Modifier"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(c)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                              title="Supprimer"
                              aria-label="Supprimer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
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
            page={page}
            totalItems={filtered.length}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      </div>

      {/* Rich Client Detail Modal */}
      {(detail || detailLoading) && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            {detailLoading && !detail ? (
              <div className="p-12 text-center text-sm text-slate-500">
                Chargement du dossier client...
              </div>
            ) : detail ? (
              <>
                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-[#2563EB]">
                      {detail.client.codeClient} · {detail.client.typeClient}
                    </p>
                    <h3 className="font-display text-lg font-bold text-[#111827] dark:text-white truncate">
                      {detail.client.nomComplet}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetail(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Fermer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Tabs */}
                <div className="px-6 border-b border-slate-200 dark:border-slate-800 flex items-center gap-6 text-sm overflow-x-auto shrink-0">
                  {[
                    { id: 'contrat', label: 'Contrat' },
                    { id: 'prestations', label: `Prestations (${detail.prestations.length})` },
                    { id: 'paiements', label: `Paiements (${detail.paiements.length})` },
                    { id: 'activites', label: 'Historique' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDetailTab(tab.id as typeof detailTab)}
                      className={`py-3 font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                        detailTab === tab.id
                          ? 'border-[#2563EB] text-[#2563EB]'
                          : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="p-6 overflow-y-auto flex-1 space-y-5 text-sm">
                  {detailTab === 'contrat' && (
                    <div className="space-y-5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
                        <div>
                          <p className="text-xs text-slate-500">Montant du contrat</p>
                          <p className="font-display text-lg font-bold text-[#111827] dark:text-white tabular-nums mt-0.5">
                            {formatCurrency(detail.client.montantContrat, devise)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Total payé</p>
                          <p className="font-display text-lg font-bold text-[#10B981] tabular-nums mt-0.5">
                            {formatCurrency(detail.client.totalPaye ?? 0, devise)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Solde restant</p>
                          <p className="font-display text-lg font-bold text-[#EF4444] tabular-nums mt-0.5">
                            {formatCurrency(
                              Math.max(0, Number(detail.client.montantContrat) - Number(detail.client.totalPaye ?? 0)),
                              devise,
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <p className="text-xs text-slate-500">Pack souscrit</p>
                          <p className="font-medium text-slate-900 dark:text-white">
                            {detail.client.packNom
                              ? `${detail.client.packNumero} – ${detail.client.packNom}`
                              : 'Aucun pack associé'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Statuts</p>
                          <div className="flex items-center gap-4 mt-0.5">
                            <StatusLabel status={detail.client.statutClient} />
                            <StatusLabel status={detail.client.statutPaiement} />
                          </div>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Téléphone</p>
                          <p className="font-medium text-slate-900 dark:text-white tabular-nums">
                            {detail.client.telephone}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">E-mail</p>
                          <p className="font-medium text-slate-900 dark:text-white">
                            {detail.client.email}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Entreprise / Secteur</p>
                          <p className="font-medium text-slate-900 dark:text-white">
                            {detail.client.nomEntreprise || '—'} · {detail.client.secteurActivite || '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Adresse</p>
                          <p className="font-medium text-slate-900 dark:text-white">
                            {detail.client.adresse || '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Période contractuelle</p>
                          <p className="font-medium text-slate-900 dark:text-white tabular-nums">
                            {formatDate(detail.client.dateDebut || detail.client.dateSouscription, dateFormat)} →{' '}
                            {formatDate(detail.client.dateFin, dateFormat)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Mode de paiement principal</p>
                          <p className="font-medium text-slate-900 dark:text-white">
                            {detail.client.modePaiement}
                          </p>
                        </div>
                      </div>

                      {detail.client.description && (
                        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                          <p className="text-xs font-medium text-slate-500 mb-1">Observations</p>
                          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                            {detail.client.description}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {detailTab === 'prestations' && (
                    <div className="space-y-5">
                      {canManage && (
                        <form
                          onSubmit={handleAddPrestation}
                          className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3"
                        >
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">
                            Ajouter une prestation
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <input
                              type="text"
                              required
                              value={newPrestTitre}
                              onChange={(e) => setNewPrestTitre(e.target.value)}
                              placeholder="Titre de la prestation"
                              className={`${inputClass} sm:col-span-2`}
                            />
                            <select
                              value={newPrestStatut}
                              onChange={(e) =>
                                setNewPrestStatut(e.target.value as typeof newPrestStatut)
                              }
                              className={inputClass}
                            >
                              <option value="Planifiée">Planifiée</option>
                              <option value="En cours">En cours</option>
                              <option value="En pause">En pause</option>
                              <option value="Terminée">Terminée</option>
                            </select>
                            <input
                              type="date"
                              required
                              value={newPrestDebut}
                              onChange={(e) => setNewPrestDebut(e.target.value)}
                              className={inputClass}
                            />
                            <input
                              type="date"
                              value={newPrestFin}
                              onChange={(e) => setNewPrestFin(e.target.value)}
                              className={inputClass}
                            />
                            <button
                              type="submit"
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Ajouter
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {detail.prestations.length === 0 ? (
                          <p className="py-8 text-center text-xs text-slate-500">
                            Aucune prestation enregistrée pour ce client.
                          </p>
                        ) : (
                          detail.prestations.map((pr) => (
                            <div
                              key={pr.id}
                              className="py-3 flex flex-wrap items-center justify-between gap-3"
                            >
                              <div>
                                <p className="font-medium text-slate-900 dark:text-white">
                                  {pr.titre}
                                </p>
                                <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                                  {formatDate(pr.dateDebut, dateFormat)} →{' '}
                                  {formatDate(pr.dateFin, dateFormat)}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                {canManage ? (
                                  <select
                                    value={pr.statut}
                                    onChange={(e) =>
                                      handleUpdatePrestationStatut(
                                        pr,
                                        e.target.value as typeof newPrestStatut,
                                      )
                                    }
                                    className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                                  >
                                    <option value="Planifiée">Planifiée</option>
                                    <option value="En cours">En cours</option>
                                    <option value="En pause">En pause</option>
                                    <option value="Terminée">Terminée</option>
                                  </select>
                                ) : (
                                  <StatusLabel status={pr.statut} />
                                )}
                                {canManage && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeletePrestation(pr.id)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-[#EF4444]"
                                    aria-label="Supprimer la prestation"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {detailTab === 'paiements' && (
                    <div className="space-y-5">
                      {canManage && (
                        <form
                          onSubmit={handleAddPayment}
                          className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3"
                        >
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">
                            Enregistrer un paiement
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            <input
                              type="number"
                              required
                              min="1"
                              value={newPayAmount}
                              onChange={(e) => setNewPayAmount(e.target.value)}
                              placeholder={`Montant (${devise})`}
                              className={`${inputClass} tabular-nums`}
                            />
                            <input
                              type="date"
                              required
                              value={newPayDate}
                              onChange={(e) => setNewPayDate(e.target.value)}
                              className={inputClass}
                            />
                            <select
                              value={newPayMode}
                              onChange={(e) => setNewPayMode(e.target.value)}
                              className={inputClass}
                            >
                              {MODES_PAIEMENT.map((m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={newPayRef}
                              onChange={(e) => setNewPayRef(e.target.value)}
                              placeholder="Référence / reçu"
                              className={inputClass}
                            />
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="submit"
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#10B981] hover:bg-emerald-600 text-white cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Enregistrer le paiement
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {detail.paiements.length === 0 ? (
                          <p className="py-8 text-center text-xs text-slate-500">
                            Aucun paiement enregistré pour ce client.
                          </p>
                        ) : (
                          detail.paiements.map((p) => (
                            <div
                              key={p.id}
                              className="py-3 flex flex-wrap items-center justify-between gap-3"
                            >
                              <div>
                                <p className="font-mono font-semibold text-[#10B981] tabular-nums">
                                  + {formatCurrency(p.montant, devise)}
                                </p>
                                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                  {formatDate(p.datePaiement, dateFormat)} · {p.modePaiement}
                                  {p.reference ? ` · Réf. ${p.reference}` : ''}
                                </p>
                              </div>
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => handleDeletePayment(p.id)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-[#EF4444]"
                                  aria-label="Supprimer le paiement"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {detailTab === 'activites' && (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {detail.activites.length === 0 ? (
                        <p className="py-8 text-center text-xs text-slate-500">
                          Aucune activité enregistrée.
                        </p>
                      ) : (
                        detail.activites.map((a) => (
                          <div key={a.id} className="py-3 flex items-center justify-between gap-3">
                            <div>
                              <p className="font-medium text-slate-900 dark:text-white">{a.action}</p>
                              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                {a.typePrestation} · {formatDateTime(a.dateActivite)}
                              </p>
                            </div>
                            <StatusLabel status={a.statut} />
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-end gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setDetail(null)}
                    className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors"
                  >
                    Fermer
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer ce client ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement le dossier de ${deleteTarget.nomComplet} ainsi que ses prestations et paiements associés.`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteClient}
      />
    </div>
  );
}
