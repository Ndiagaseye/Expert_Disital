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
  Mail,
  Phone,
  MapPin,
  Briefcase,
  Calendar,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type { PersonnelRecord } from '../shared/types.ts';
import { exportToExcel, exportToPDF } from '../lib/exports.ts';
import { formatCurrency, formatDate, getInitials, safeUrl, todayISO } from '../lib/format.ts';
import { ImageUpload } from './ui/ImageUpload.tsx';
import { StatusLabel } from './ui/StatusText.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface PersonnelsViewProps {
  personnels: PersonnelRecord[];
  canManage: boolean;
  devise: string;
  dateFormat: string;
  onRefresh: () => Promise<void>;
}

interface FormState {
  photoUrl: string | null;
  nom: string;
  prenom: string;
  sexe: 'Homme' | 'Femme' | 'Autre';
  dateNaissance: string;
  telephone: string;
  email: string;
  adresse: string;
  poste: string;
  departement: string;
  dateRecrutement: string;
  typeContrat: 'CDI' | 'CDD' | 'Freelance' | 'Stage' | 'Consultant';
  salaireMensuel: string;
  statut: 'Actif' | 'En congé' | 'Suspendu';
  description: string;
}

const EMPTY_FORM = (): FormState => ({
  photoUrl: null,
  nom: '',
  prenom: '',
  sexe: 'Homme',
  dateNaissance: '',
  telephone: '',
  email: '',
  adresse: '',
  poste: '',
  departement: 'Direction & Stratégie',
  dateRecrutement: todayISO(),
  typeContrat: 'CDI',
  salaireMensuel: '',
  statut: 'Actif',
  description: '',
});

const DEPARTEMENTS = [
  'Direction & Stratégie',
  'Marketing Digital',
  'Développement Web',
  'Création & Design',
  'SEO & SEA',
  'Commercial & Relation Client',
  'Administration & Finance',
];

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

export function PersonnelsView({
  personnels,
  canManage,
  devise,
  dateFormat,
  onRefresh,
}: PersonnelsViewProps) {
  const { showToast } = useToast();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [query, setQuery] = useState('');
  const [filterPoste, setFilterPoste] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [filterStatut, setFilterStatut] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [selected, setSelected] = useState<PersonnelRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PersonnelRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const postes = useMemo(
    () => Array.from(new Set(personnels.map((p) => p.poste).filter(Boolean))).sort(),
    [personnels],
  );
  const departements = useMemo(
    () => Array.from(new Set([...DEPARTEMENTS, ...personnels.map((p) => p.departement)])).sort(),
    [personnels],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return personnels.filter((p) => {
      if (q) {
        const hay = `${p.prenom} ${p.nom} ${p.email} ${p.telephone} ${p.poste} ${p.departement}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterPoste && p.poste !== filterPoste) return false;
      if (filterDept && p.departement !== filterDept) return false;
      if (filterStatut && p.statut !== filterStatut) return false;
      return true;
    });
  }, [personnels, query, filterPoste, filterDept, filterStatut]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page],
  );

  const resetForm = () => {
    setForm(EMPTY_FORM());
    setEditingId(null);
  };

  const handleEdit = (p: PersonnelRecord) => {
    setEditingId(p.id);
    setForm({
      photoUrl: p.photoUrl,
      nom: p.nom,
      prenom: p.prenom,
      sexe: p.sexe,
      dateNaissance: p.dateNaissance ?? '',
      telephone: p.telephone,
      email: p.email,
      adresse: p.adresse ?? '',
      poste: p.poste,
      departement: p.departement,
      dateRecrutement: p.dateRecrutement,
      typeContrat: p.typeContrat,
      salaireMensuel: String(p.salaireMensuel ?? ''),
      statut: p.statut,
      description: p.description ?? '',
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
        salaireMensuel: Number(form.salaireMensuel || 0),
        dateNaissance: form.dateNaissance || null,
        adresse: form.adresse || null,
        description: form.description || null,
      };
      if (editingId) {
        await api.put(`/personnels/${editingId}`, payload);
        showToast('Membre du personnel mis à jour avec succès.', 'success');
      } else {
        await api.post('/personnels', payload);
        showToast('Nouveau membre du personnel enregistré.', 'success');
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’enregistrement.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/personnels/${deleteTarget.id}`);
      showToast('Membre du personnel supprimé.', 'success');
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de la suppression.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportPDF = () => {
    exportToPDF({
      title: 'Liste du personnel – EXPERT DIGITAL',
      subtitle: `${filtered.length} membre(s) enregistré(s)`,
      filename: 'expert-digital-personnels',
      columns: ['Nom complet', 'Téléphone', 'E-mail', 'Poste', 'Département', 'Contrat', 'Salaire', 'Recrutement', 'Statut'],
      rows: filtered.map((p) => [
        `${p.prenom} ${p.nom}`,
        p.telephone,
        p.email,
        p.poste,
        p.departement,
        p.typeContrat,
        formatCurrency(p.salaireMensuel, devise),
        formatDate(p.dateRecrutement, dateFormat),
        p.statut,
      ]),
    });
  };

  const handleExportExcel = () => {
    exportToExcel({
      title: 'Personnels',
      filename: 'expert-digital-personnels',
      columns: ['Nom', 'Prénom', 'Sexe', 'Téléphone', 'E-mail', 'Poste', 'Département', 'Contrat', `Salaire (${devise})`, 'Recrutement', 'Statut'],
      rows: filtered.map((p) => [
        p.nom,
        p.prenom,
        p.sexe,
        p.telephone,
        p.email,
        p.poste,
        p.departement,
        p.typeContrat,
        p.salaireMensuel,
        p.dateRecrutement,
        p.statut,
      ]),
    });
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Form Section (Always visible for Admin, directly above the table) */}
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
                  {editingId ? 'Modifier un membre du personnel' : 'Ajouter un membre du personnel'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Les informations enregistrées apparaissent immédiatement dans le tableau ci-dessous.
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
              label="Photo de profil"
              value={form.photoUrl}
              fallbackName={`${form.prenom} ${form.nom}`.trim() || 'ED'}
              onChange={(url) => setForm((f) => ({ ...f, photoUrl: url }))}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className={labelClass}>Nom *</label>
              <input
                type="text"
                required
                value={form.nom}
                onChange={(e) => setForm((f) => ({ ...f, nom: e.target.value }))}
                placeholder="Ex. Diop"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Prénom *</label>
              <input
                type="text"
                required
                value={form.prenom}
                onChange={(e) => setForm((f) => ({ ...f, prenom: e.target.value }))}
                placeholder="Ex. Moussa"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Sexe</label>
              <select
                value={form.sexe}
                onChange={(e) => setForm((f) => ({ ...f, sexe: e.target.value as FormState['sexe'] }))}
                className={inputClass}
              >
                <option value="Homme">Homme</option>
                <option value="Femme">Femme</option>
                <option value="Autre">Autre</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Date de naissance</label>
              <input
                type="date"
                value={form.dateNaissance}
                onChange={(e) => setForm((f) => ({ ...f, dateNaissance: e.target.value }))}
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
                placeholder="prenom.nom@expertdigital.sn"
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Adresse</label>
              <input
                type="text"
                value={form.adresse}
                onChange={(e) => setForm((f) => ({ ...f, adresse: e.target.value }))}
                placeholder="Quartier, ville, pays"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>Poste occupé *</label>
              <input
                type="text"
                required
                value={form.poste}
                onChange={(e) => setForm((f) => ({ ...f, poste: e.target.value }))}
                placeholder="Ex. Chef de projet digital"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Département / Service *</label>
              <select
                value={form.departement}
                onChange={(e) => setForm((f) => ({ ...f, departement: e.target.value }))}
                className={inputClass}
              >
                {DEPARTEMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Date de recrutement *</label>
              <input
                type="date"
                required
                value={form.dateRecrutement}
                onChange={(e) => setForm((f) => ({ ...f, dateRecrutement: e.target.value }))}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Type de contrat</label>
              <select
                value={form.typeContrat}
                onChange={(e) =>
                  setForm((f) => ({ ...f, typeContrat: e.target.value as FormState['typeContrat'] }))
                }
                className={inputClass}
              >
                <option value="CDI">CDI</option>
                <option value="CDD">CDD</option>
                <option value="Freelance">Freelance</option>
                <option value="Stage">Stage</option>
                <option value="Consultant">Consultant</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>Salaire mensuel ({devise}) *</label>
              <input
                type="number"
                required
                min="0"
                step="100"
                value={form.salaireMensuel}
                onChange={(e) => setForm((f) => ({ ...f, salaireMensuel: e.target.value }))}
                placeholder="Ex. 450000"
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div>
              <label className={labelClass}>Statut</label>
              <select
                value={form.statut}
                onChange={(e) =>
                  setForm((f) => ({ ...f, statut: e.target.value as FormState['statut'] }))
                }
                className={inputClass}
              >
                <option value="Actif">Actif</option>
                <option value="En congé">En congé</option>
                <option value="Suspendu">Suspendu</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Description / Informations supplémentaires</label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Compétences clés, missions ou notes internes"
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
          Consultation en lecture seule : seul un <strong className="text-slate-900 dark:text-white">Administrateur</strong> peut ajouter, modifier ou supprimer des membres du personnel.
        </div>
      )}

      {/* Table Section */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                Répertoire du personnel
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {filtered.length} membre(s) affiché(s) sur {personnels.length}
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
                placeholder="Rechercher un membre..."
                className={`${inputClass} pl-9`}
              />
            </div>
            <select
              value={filterPoste}
              onChange={(e) => {
                setFilterPoste(e.target.value);
                setPage(1);
              }}
              className={inputClass}
              aria-label="Filtrer par poste"
            >
              <option value="">Tous les postes</option>
              {postes.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              value={filterDept}
              onChange={(e) => {
                setFilterDept(e.target.value);
                setPage(1);
              }}
              className={inputClass}
              aria-label="Filtrer par département"
            >
              <option value="">Tous les départements</option>
              {departements.map((d) => (
                <option key={d} value={d}>
                  {d}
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
              aria-label="Filtrer par statut"
            >
              <option value="">Tous les statuts</option>
              <option value="Actif">Actif</option>
              <option value="En congé">En congé</option>
              <option value="Suspendu">Suspendu</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">Membre</th>
                <th className="px-4 py-3 whitespace-nowrap">Téléphone</th>
                <th className="px-4 py-3 whitespace-nowrap">E-mail</th>
                <th className="px-4 py-3 whitespace-nowrap">Poste</th>
                <th className="px-4 py-3 whitespace-nowrap">Département</th>
                <th className="px-4 py-3 whitespace-nowrap">Recrutement</th>
                <th className="px-4 py-3 whitespace-nowrap">Statut</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    {personnels.length === 0
                      ? 'Aucun membre du personnel enregistré pour le moment. Utilisez le formulaire ci-dessus pour ajouter votre premier collaborateur.'
                      : 'Aucun résultat ne correspond à vos critères de recherche.'}
                  </td>
                </tr>
              ) : (
                paginated.map((p) => {
                  const photo = safeUrl(p.photoUrl);
                  return (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                            {photo ? (
                              <img
                                src={photo}
                                alt={`${p.prenom} ${p.nom}`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span>{getInitials(`${p.prenom} ${p.nom}`)}</span>
                            )}
                          </div>
                          <span className="font-medium text-[#111827] dark:text-white">
                            {p.prenom} {p.nom}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {p.telephone}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {p.email}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {p.poste}
                      </td>
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {p.departement}
                      </td>
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400 font-mono text-xs tabular-nums whitespace-nowrap">
                        {formatDate(p.dateRecrutement, dateFormat)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusLabel status={p.statut} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelected(p)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                            title="Voir la fiche"
                            aria-label="Voir la fiche"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleEdit(p)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                                title="Modifier"
                                aria-label="Modifier"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(p)}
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

      {/* Detail Modal */}
      {selected && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-xl rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-14 h-14 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-base font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                  {safeUrl(selected.photoUrl) ? (
                    <img
                      src={safeUrl(selected.photoUrl)}
                      alt={`${selected.prenom} ${selected.nom}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span>{getInitials(`${selected.prenom} ${selected.nom}`)}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-bold text-[#111827] dark:text-white truncate">
                    {selected.prenom} {selected.nom}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selected.poste} · {selected.departement}
                  </p>
                  <div className="mt-1">
                    <StatusLabel status={selected.statut} />
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex items-start gap-2.5">
                  <Phone className="w-4 h-4 text-slate-400 mt-0.5" />
                  <div>
                    <p className="text-xs text-slate-500">Téléphone</p>
                    <p className="font-medium text-slate-900 dark:text-white tabular-nums">{selected.telephone}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Mail className="w-4 h-4 text-slate-400 mt-0.5" />
                  <div>
                    <p className="text-xs text-slate-500">E-mail</p>
                    <p className="font-medium text-slate-900 dark:text-white break-all">{selected.email}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Briefcase className="w-4 h-4 text-slate-400 mt-0.5" />
                  <div>
                    <p className="text-xs text-slate-500">Contrat & Salaire</p>
                    <p className="font-medium text-slate-900 dark:text-white tabular-nums">
                      {selected.typeContrat} · {formatCurrency(selected.salaireMensuel, devise)}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Calendar className="w-4 h-4 text-slate-400 mt-0.5" />
                  <div>
                    <p className="text-xs text-slate-500">Recruté le</p>
                    <p className="font-medium text-slate-900 dark:text-white tabular-nums">
                      {formatDate(selected.dateRecrutement, dateFormat)}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-slate-400 mt-0.5" />
                  <div>
                    <p className="text-xs text-slate-500">Adresse</p>
                    <p className="font-medium text-slate-900 dark:text-white">{selected.adresse || '—'}</p>
                  </div>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Sexe / Naissance</p>
                  <p className="font-medium text-slate-900 dark:text-white tabular-nums">
                    {selected.sexe} · {formatDate(selected.dateNaissance, dateFormat)}
                  </p>
                </div>
              </div>

              {selected.description && (
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                  <p className="text-xs font-medium text-slate-500 mb-1">Description / Notes</p>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {selected.description}
                  </p>
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-end gap-2.5">
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selected;
                    setSelected(null);
                    handleEdit(target);
                  }}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white transition-colors"
                >
                  Modifier la fiche
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer ce membre du personnel ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement la fiche de ${deleteTarget.prenom} ${deleteTarget.nom} de la base de données.`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
