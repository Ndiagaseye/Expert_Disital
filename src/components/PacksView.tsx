import React, { useState } from 'react';
import {
  Share2,
  Globe,
  Search,
  Megaphone,
  Briefcase,
  Check,
  Plus,
  Pencil,
  Eye,
  Trash2,
  X,
  Users,
  Clock,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type { PackRecord } from '../shared/types.ts';
import { formatCurrency } from '../lib/format.ts';
import { StatusLabel } from './ui/StatusText.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface PacksViewProps {
  packs: PackRecord[];
  canManage: boolean;
  devise: string;
  onRefresh: () => Promise<void>;
}

const PACK_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Share2,
  Globe,
  Search,
  Megaphone,
  Briefcase,
};

const PACK_BANNERS: Record<string, string> = {
  'gestion-reseaux-sociaux': '/src/assets/images/pack_social_media_1797707647952.jpg',
  'creation-sites-web': '/src/assets/images/pack_web_development_1797707646145.jpg',
};

interface PackFormState {
  numero: string;
  nom: string;
  icone: string;
  description: string;
  prestationsText: string;
  prix: string;
  duree: string;
  statut: 'Disponible' | 'Indisponible';
}

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

export function PacksView({ packs, canManage, devise, onRefresh }: PacksViewProps) {
  const { showToast } = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPack, setEditingPack] = useState<PackRecord | null>(null);
  const [detailPack, setDetailPack] = useState<PackRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PackRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [form, setForm] = useState<PackFormState>({
    numero: '',
    nom: '',
    icone: 'Briefcase',
    description: '',
    prestationsText: '',
    prix: '',
    duree: 'Mensuel',
    statut: 'Disponible',
  });

  const openCreate = () => {
    setEditingPack(null);
    const nextNum = String(packs.length + 1).padStart(2, '0');
    setForm({
      numero: `PACK ${nextNum}`,
      nom: '',
      icone: 'Briefcase',
      description: '',
      prestationsText: '',
      prix: '',
      duree: 'Mensuel',
      statut: 'Disponible',
    });
    setModalOpen(true);
  };

  const openEdit = (pack: PackRecord) => {
    setEditingPack(pack);
    setForm({
      numero: pack.numero,
      nom: pack.nom,
      icone: pack.icone,
      description: pack.description,
      prestationsText: (pack.prestations ?? []).join('\n'),
      prix: String(pack.prix ?? 0),
      duree: pack.duree,
      statut: pack.statut,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const prestations = form.prestationsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (prestations.length === 0) {
      showToast('Veuillez saisir au moins une prestation (une par ligne).', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        numero: form.numero,
        nom: form.nom,
        icone: form.icone,
        description: form.description,
        prestations,
        prix: Number(form.prix || 0),
        duree: form.duree,
        statut: form.statut,
      };
      if (editingPack) {
        await api.put(`/packs/${editingPack.id}`, payload);
        showToast('Pack mis à jour avec succès.', 'success');
      } else {
        await api.post('/packs', payload);
        showToast('Nouveau pack ajouté au catalogue.', 'success');
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de la sauvegarde du pack.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/packs/${deleteTarget.id}`);
      showToast('Pack supprimé du catalogue.', 'success');
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer le pack.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Catalogue commercial des offres d’EXPERT DIGITAL. Les prix et prestations sont directement synchronisés avec le module Clients.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Ajouter un pack
          </button>
        )}
      </div>

      {/* Pack Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {packs.map((pack) => {
          const Icon = PACK_ICONS[pack.icone] ?? Briefcase;
          return (
            <div
              key={pack.id}
              className="flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 transition-transform duration-150 hover:-translate-y-0.5"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#2563EB] tracking-wide">
                      {pack.numero}
                    </p>
                    <h3 className="font-display text-lg font-bold text-[#111827] dark:text-white leading-snug">
                      {pack.nom}
                    </h3>
                  </div>
                </div>
                <StatusLabel status={pack.statut} />
              </div>

              <p className="mt-4 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {pack.description}
              </p>

              {/* Pricing + Duration + Client Count */}
              <div className="mt-5 py-4 border-y border-slate-100 dark:border-slate-800 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Tarif indicatif</p>
                  <p className="font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums mt-0.5">
                    {formatCurrency(pack.prix, devise)}
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    {pack.duree}
                  </span>
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Users className="w-3.5 h-3.5 text-slate-400" />
                    {pack.clientCount ?? 0} client(s)
                  </span>
                </div>
              </div>

              {/* Prestations list */}
              <ul className="mt-4 space-y-2 flex-1">
                {(pack.prestations ?? []).map((item, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300"
                  >
                    <Check className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              {/* Card actions */}
              <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDetailPack(pack)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Voir les détails
                </button>
                {canManage && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEdit(pack)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Modifier
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(pack)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Supprimer
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Create/Edit Pack Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmit}
            className="animate-modal-in w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#111827] dark:text-white">
                {editingPack ? `Modifier ${editingPack.numero}` : 'Ajouter un nouveau pack'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelClass}>Numéro *</label>
                  <input
                    type="text"
                    required
                    value={form.numero}
                    onChange={(e) => setForm((f) => ({ ...f, numero: e.target.value }))}
                    placeholder="PACK 05"
                    className={inputClass}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelClass}>Nom du pack *</label>
                  <input
                    type="text"
                    required
                    value={form.nom}
                    onChange={(e) => setForm((f) => ({ ...f, nom: e.target.value }))}
                    placeholder="Ex. Identité Visuelle & Branding"
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelClass}>Icône</label>
                  <select
                    value={form.icone}
                    onChange={(e) => setForm((f) => ({ ...f, icone: e.target.value }))}
                    className={inputClass}
                  >
                    <option value="Share2">Share2 (Réseaux)</option>
                    <option value="Globe">Globe (Web)</option>
                    <option value="Search">Search (SEO)</option>
                    <option value="Megaphone">Megaphone (SEA)</option>
                    <option value="Briefcase">Briefcase (Service)</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Prix ({devise}) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="100"
                    value={form.prix}
                    onChange={(e) => setForm((f) => ({ ...f, prix: e.target.value }))}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelClass}>Statut</label>
                  <select
                    value={form.statut}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, statut: e.target.value as PackFormState['statut'] }))
                    }
                    className={inputClass}
                  >
                    <option value="Disponible">Disponible</option>
                    <option value="Indisponible">Indisponible</option>
                  </select>
                </div>
              </div>

              <div>
                <label className={labelClass}>Durée de prestation *</label>
                <input
                  type="text"
                  required
                  value={form.duree}
                  onChange={(e) => setForm((f) => ({ ...f, duree: e.target.value }))}
                  placeholder="Ex. Mensuel, Trimestriel, Projet (4 à 8 semaines)"
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass}>Description *</label>
                <textarea
                  rows={2}
                  required
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass}>Prestations incluses (une par ligne) *</label>
                <textarea
                  rows={6}
                  required
                  value={form.prestationsText}
                  onChange={(e) => setForm((f) => ({ ...f, prestationsText: e.target.value }))}
                  placeholder={'Audit initial\nDéploiement technique\nRapport mensuel'}
                  className={inputClass}
                />
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white transition-colors disabled:opacity-60"
              >
                {submitting ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Pack Detail Modal */}
      {detailPack && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            {PACK_BANNERS[detailPack.slug] && (
              <div className="h-44 w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                <img
                  src={PACK_BANNERS[detailPack.slug]}
                  alt={detailPack.nom}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            )}
            <div className="p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-[#2563EB]">{detailPack.numero}</p>
                  <h3 className="font-display text-xl font-bold text-[#111827] dark:text-white mt-0.5">
                    {detailPack.nom}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailPack(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <p className="mt-3 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {detailPack.description}
              </p>

              <div className="mt-5 grid grid-cols-3 gap-4 py-4 border-y border-slate-100 dark:border-slate-800 text-sm">
                <div>
                  <p className="text-xs text-slate-500">Prix</p>
                  <p className="font-semibold text-[#111827] dark:text-white tabular-nums mt-0.5">
                    {formatCurrency(detailPack.prix, devise)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Durée</p>
                  <p className="font-semibold text-[#111827] dark:text-white mt-0.5">
                    {detailPack.duree}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Clients associés</p>
                  <p className="font-semibold text-[#111827] dark:text-white tabular-nums mt-0.5">
                    {detailPack.clientCount ?? 0}
                  </p>
                </div>
              </div>

              <div className="mt-5">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
                  Prestations incluses
                </h4>
                <ul className="space-y-2">
                  {(detailPack.prestations ?? []).map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300"
                    >
                      <Check className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 flex items-center justify-end gap-2">
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailPack;
                      setDetailPack(null);
                      openEdit(target);
                    }}
                    className="px-4 py-2 text-sm font-medium rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white transition-colors"
                  >
                    Modifier
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailPack(null)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer ce pack ?"
        description={
          deleteTarget
            ? `Voulez-vous supprimer « ${deleteTarget.numero} – ${deleteTarget.nom} » ? Les clients existants conserveront leur historique contractuel.`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
