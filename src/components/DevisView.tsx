import React, { useMemo, useState } from 'react';
import {
  FileText,
  Plus,
  Trash2,
  Download,
  Eye,
  Pencil,
  Copy,
  RotateCcw,
  Search,
  X,
  Receipt,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type {
  ClientRecord,
  DevisRecord,
  DevisStatut,
  PackRecord,
  ParametresRecord,
} from '../shared/types.ts';
import { formatCurrency, formatDate, todayISO } from '../lib/format.ts';
import { exportDevisPDF } from '../lib/devisPdf.ts';
import { StatusLabel } from './ui/StatusText.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface DevisViewProps {
  devisList: DevisRecord[];
  clients: ClientRecord[];
  packs: PackRecord[];
  parametres: ParametresRecord | null;
  canManage: boolean;
  devise: string;
  dateFormat: string;
  onRefresh: () => Promise<void>;
  onConvertToFacture?: (devis: DevisRecord) => void;
}

interface LineForm {
  key: string;
  packId: number | null;
  designation: string;
  description: string;
  quantite: string;
  prixUnitaire: string;
}

interface DevisFormState {
  clientId: string;
  clientNom: string;
  clientEmail: string;
  clientTelephone: string;
  clientEntreprise: string;
  clientAdresse: string;
  objet: string;
  dateEmission: string;
  dateValidite: string;
  remisePourcent: string;
  tvaPourcent: string;
  conditions: string;
  notes: string;
  statut: DevisStatut;
  lignes: LineForm[];
}

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

function plusDaysISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function makeLineKey(): string {
  return `ln-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

const EMPTY_LINE = (): LineForm => ({
  key: makeLineKey(),
  packId: null,
  designation: '',
  description: '',
  quantite: '1',
  prixUnitaire: '',
});

const EMPTY_FORM = (): DevisFormState => ({
  clientId: '',
  clientNom: '',
  clientEmail: '',
  clientTelephone: '',
  clientEntreprise: '',
  clientAdresse: '',
  objet: '',
  dateEmission: todayISO(),
  dateValidite: plusDaysISO(30),
  remisePourcent: '0',
  tvaPourcent: '18',
  conditions: 'Acompte de 40 % à la commande, solde à la livraison finale.',
  notes: '',
  statut: 'Brouillon',
  lignes: [EMPTY_LINE()],
});

export function DevisView({
  devisList,
  clients,
  packs,
  parametres,
  canManage,
  devise,
  dateFormat,
  onRefresh,
  onConvertToFacture,
}: DevisViewProps) {
  const { showToast } = useToast();
  const [form, setForm] = useState<DevisFormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [query, setQuery] = useState('');
  const [filterStatut, setFilterStatut] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [previewDevis, setPreviewDevis] = useState<DevisRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DevisRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Real-time client-side calculation (re-verified authoritatively on server)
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
    const total = devisList.length;
    const totalTtc = devisList.reduce((acc, d) => acc + Number(d.totalTtc || 0), 0);
    const acceptes = devisList.filter((d) => d.statut === 'Accepté').length;
    const acceptesMontant = devisList
      .filter((d) => d.statut === 'Accepté')
      .reduce((acc, d) => acc + Number(d.totalTtc || 0), 0);
    const envoyes = devisList.filter((d) => d.statut === 'Envoyé').length;
    return { total, totalTtc, acceptes, acceptesMontant, envoyes };
  }, [devisList]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devisList.filter((d) => {
      if (q) {
        const hay = `${d.numero} ${d.clientNom} ${d.clientEntreprise ?? ''} ${d.objet}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterStatut && d.statut !== filterStatut) return false;
      return true;
    });
  }, [devisList, query, filterStatut]);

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
    }));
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
        objet: f.objet || `Prestation ${pack.nom}`,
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
  };

  const populateFormFromDevis = (d: DevisRecord, asDuplicate = false) => {
    setEditingId(asDuplicate ? null : d.id);
    setForm({
      clientId: d.clientId ? String(d.clientId) : '',
      clientNom: d.clientNom,
      clientEmail: d.clientEmail ?? '',
      clientTelephone: d.clientTelephone ?? '',
      clientEntreprise: d.clientEntreprise ?? '',
      clientAdresse: d.clientAdresse ?? '',
      objet: asDuplicate ? `${d.objet} (copie)` : d.objet,
      dateEmission: asDuplicate ? todayISO() : d.dateEmission,
      dateValidite: asDuplicate ? plusDaysISO(30) : d.dateValidite,
      remisePourcent: String(d.remisePourcent ?? 0),
      tvaPourcent: String(d.tvaPourcent ?? 18),
      conditions: d.conditions ?? '',
      notes: d.notes ?? '',
      statut: asDuplicate ? 'Brouillon' : d.statut,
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
      showToast('Veuillez ajouter au moins une ligne de prestation.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        clientId: form.clientId ? Number(form.clientId) : null,
        clientNom: form.clientNom,
        clientEmail: form.clientEmail || null,
        clientTelephone: form.clientTelephone || null,
        clientEntreprise: form.clientEntreprise || null,
        clientAdresse: form.clientAdresse || null,
        objet: form.objet,
        dateEmission: form.dateEmission,
        dateValidite: form.dateValidite,
        remisePourcent: Number(form.remisePourcent || 0),
        tvaPourcent: Number(form.tvaPourcent || 0),
        conditions: form.conditions || null,
        notes: form.notes || null,
        statut: form.statut,
        lignes: validLignes,
      };
      if (editingId) {
        await api.put(`/devis/${editingId}`, payload);
        showToast('Devis mis à jour avec succès.', 'success');
      } else {
        await api.post('/devis', payload);
        showToast('Nouveau devis généré et enregistré.', 'success');
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’enregistrement du devis.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (d: DevisRecord, statut: DevisStatut) => {
    try {
      await api.patch(`/devis/${d.id}/statut`, { statut });
      showToast(`Statut du devis ${d.numero} : ${statut}.`, 'success');
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de modifier le statut.'), 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/devis/${deleteTarget.id}`);
      showToast(`Devis ${deleteTarget.numero} supprimé.`, 'success');
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer le devis.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total devis</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.total}
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Montant cumulé TTC</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {formatCurrency(stats.totalTtc, devise)}
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Devis acceptés</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#10B981] tabular-nums">
            {stats.acceptes}
            <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
              · {formatCurrency(stats.acceptesMontant, devise)}
            </span>
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Devis envoyés</p>
          <p className="mt-2 font-display text-2xl font-bold text-[#2563EB] tabular-nums">
            {stats.envoyes}
          </p>
        </div>
      </div>

      {/* Quote Generator Form */}
      {canManage ? (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <FileText className="w-5 h-5 text-[#2563EB]" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                  {editingId ? 'Modifier le devis' : 'Créer un devis professionnel'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Importez vos packs, personnalisez les lignes et laissez les totaux HT, remise, TVA et TTC se calculer automatiquement.
                </p>
              </div>
            </div>
            {editingId && (
              <span className="text-xs font-medium text-[#2563EB]">Édition en cours (#{editingId})</span>
            )}
          </div>

          {/* Client & Quote Meta */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Sélectionner un client existant (optionnel)</label>
              <select
                value={form.clientId}
                onChange={(e) => handleSelectClient(e.target.value)}
                className={inputClass}
              >
                <option value="">Prospect / Saisie manuelle</option>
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
              <label className={labelClass}>Valable jusqu’au *</label>
              <input
                type="date"
                required
                value={form.dateValidite}
                onChange={(e) => setForm((f) => ({ ...f, dateValidite: e.target.value }))}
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
              <label className={labelClass}>Objet du devis *</label>
              <input
                type="text"
                required
                value={form.objet}
                onChange={(e) => setForm((f) => ({ ...f, objet: e.target.value }))}
                placeholder="Ex. Refonte de site web & stratégie SEO"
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
              <label className={labelClass}>Statut</label>
              <select
                value={form.statut}
                onChange={(e) => setForm((f) => ({ ...f, statut: e.target.value as DevisStatut }))}
                className={inputClass}
              >
                <option value="Brouillon">Brouillon</option>
                <option value="Envoyé">Envoyé</option>
                <option value="Accepté">Accepté</option>
                <option value="Refusé">Refusé</option>
                <option value="Expiré">Expiré</option>
              </select>
            </div>
          </div>

          {/* Line items */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
                Lignes de prestations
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

          {/* Totals + Conditions split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="lg:col-span-7 space-y-4">
              <div>
                <label className={labelClass}>Conditions de règlement</label>
                <textarea
                  rows={2}
                  value={form.conditions}
                  onChange={(e) => setForm((f) => ({ ...f, conditions: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Notes complémentaires</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Délai estimé, livrables inclus, modalités particulières..."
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
                  ? 'Mettre à jour le devis'
                  : 'Enregistrer le devis'}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 text-sm text-slate-600 dark:text-slate-400">
          Consultation en lecture seule : seul un <strong className="text-slate-900 dark:text-white">Administrateur</strong> ou <strong className="text-slate-900 dark:text-white">Gestionnaire</strong> peut créer ou modifier des devis.
        </div>
      )}

      {/* Devis Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Historique des devis
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {filtered.length} devis affiché(s) sur {devisList.length}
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
              <option value="Brouillon">Brouillon</option>
              <option value="Envoyé">Envoyé</option>
              <option value="Accepté">Accepté</option>
              <option value="Refusé">Refusé</option>
              <option value="Expiré">Expiré</option>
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
                <th className="px-4 py-3 whitespace-nowrap">Émission / Validité</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Total TTC</th>
                <th className="px-4 py-3 whitespace-nowrap">Statut</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                    {devisList.length === 0
                      ? 'Aucun devis enregistré pour le moment. Utilisez le générateur ci-dessus pour créer votre premier devis PDF.'
                      : 'Aucun devis ne correspond à votre recherche.'}
                  </td>
                </tr>
              ) : (
                paginated.map((d) => (
                  <tr
                    key={d.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-[#2563EB] whitespace-nowrap">
                      {d.numero}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <p className="font-medium text-[#111827] dark:text-white leading-tight">
                        {d.clientEntreprise || d.clientNom}
                      </p>
                      {d.clientEntreprise && d.clientNom !== d.clientEntreprise && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {d.clientNom}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300 max-w-[260px] truncate">
                      {d.objet}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDate(d.dateEmission, dateFormat)} → {formatDate(d.dateValidite, dateFormat)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-[#111827] dark:text-white tabular-nums whitespace-nowrap">
                      {formatCurrency(d.totalTtc, devise)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {canManage ? (
                        <select
                          value={d.statut}
                          onChange={(e) => handleStatusChange(d, e.target.value as DevisStatut)}
                          className="text-xs px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                        >
                          <option value="Brouillon">Brouillon</option>
                          <option value="Envoyé">Envoyé</option>
                          <option value="Accepté">Accepté</option>
                          <option value="Refusé">Refusé</option>
                          <option value="Expiré">Expiré</option>
                        </select>
                      ) : (
                        <StatusLabel status={d.statut} />
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewDevis(d)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                          title="Aperçu"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => exportDevisPDF(d, parametres, dateFormat)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                          title="Télécharger en PDF"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        {canManage && (
                          <>
                            {onConvertToFacture && (
                              <button
                                type="button"
                                onClick={() => onConvertToFacture(d)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                title="Convertir en facture"
                              >
                                <Receipt className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => populateFormFromDevis(d, false)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                              title="Modifier"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => populateFormFromDevis(d, true)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="Dupliquer"
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(d)}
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

      {/* Preview Modal */}
      {previewDevis && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#111827] text-white flex items-center justify-between shrink-0">
              <div>
                <p className="text-xs text-blue-300 font-mono">{previewDevis.numero}</p>
                <h3 className="font-display text-lg font-bold">{previewDevis.objet}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDevis(null)}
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
                  <p className="text-xs font-semibold text-[#2563EB] mb-1">CLIENT</p>
                  <p className="font-semibold text-[#111827] dark:text-white">
                    {previewDevis.clientEntreprise || previewDevis.clientNom}
                  </p>
                  {previewDevis.clientEntreprise &&
                    previewDevis.clientNom !== previewDevis.clientEntreprise && (
                      <p className="text-xs text-slate-500">{previewDevis.clientNom}</p>
                    )}
                  <p className="text-xs text-slate-500">
                    {[previewDevis.clientEmail, previewDevis.clientTelephone]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {previewDevis.clientAdresse && (
                    <p className="text-xs text-slate-500">{previewDevis.clientAdresse}</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
                <span className="tabular-nums">
                  Émis le : <strong className="text-slate-900 dark:text-white">{formatDate(previewDevis.dateEmission, dateFormat)}</strong>
                </span>
                <span className="tabular-nums">
                  Valable jusqu’au : <strong className="text-slate-900 dark:text-white">{formatDate(previewDevis.dateValidite, dateFormat)}</strong>
                </span>
                <StatusLabel status={previewDevis.statut} />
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
                    {previewDevis.lignes.map((l, idx) => (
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
                    <span className="font-mono tabular-nums">{formatCurrency(previewDevis.sousTotalHt, devise)}</span>
                  </div>
                  {previewDevis.remisePourcent > 0 && (
                    <div className="flex justify-between text-[#EF4444]">
                      <span>Remise ({previewDevis.remisePourcent}%)</span>
                      <span className="font-mono tabular-nums">
                        - {formatCurrency(previewDevis.montantRemise, devise)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>TVA ({previewDevis.tvaPourcent}%)</span>
                    <span className="font-mono tabular-nums">{formatCurrency(previewDevis.montantTva, devise)}</span>
                  </div>
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex justify-between text-sm font-bold text-[#2563EB]">
                    <span>TOTAL TTC</span>
                    <span className="font-mono tabular-nums">{formatCurrency(previewDevis.totalTtc, devise)}</span>
                  </div>
                </div>
              </div>

              {(previewDevis.conditions || previewDevis.notes) && (
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-400">
                  {previewDevis.conditions && (
                    <p>
                      <strong className="text-slate-900 dark:text-white">Conditions : </strong>
                      {previewDevis.conditions}
                    </p>
                  )}
                  {previewDevis.notes && (
                    <p>
                      <strong className="text-slate-900 dark:text-white">Notes : </strong>
                      {previewDevis.notes}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-end gap-2.5 shrink-0">
              {canManage && onConvertToFacture && (
                <button
                  type="button"
                  onClick={() => {
                    const target = previewDevis;
                    setPreviewDevis(null);
                    onConvertToFacture(target);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-[#111827] hover:bg-slate-800 text-white cursor-pointer"
                >
                  <Receipt className="w-4 h-4" />
                  Facturer ce devis
                </button>
              )}
              <button
                type="button"
                onClick={() => exportDevisPDF(previewDevis, parametres, dateFormat)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Télécharger PDF
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevis(null)}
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
        title="Supprimer ce devis ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement le devis ${deleteTarget.numero} (${deleteTarget.clientNom}).`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
