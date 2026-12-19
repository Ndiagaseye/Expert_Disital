import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Eye,
  FileDown,
  FileSpreadsheet,
  FolderKanban,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import { exportToExcel, exportToPDF } from '../lib/exports.ts';
import { formatCurrency, formatDate, todayISO } from '../lib/format.ts';
import type {
  ClientRecord,
  PackRecord,
  PersonnelRecord,
  ProjetPriorite,
  ProjetRecord,
  ProjetStatut,
  ProjetTacheRecord,
  ProjetTacheStatut,
} from '../shared/types.ts';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { useToast } from './ui/Toast.tsx';

interface ProjetsViewProps {
  clients: ClientRecord[];
  packs: PackRecord[];
  personnels: PersonnelRecord[];
  canManage: boolean;
  devise: string;
  dateFormat: string;
  onRefreshGlobal?: () => void;
}

const STATUTS: ProjetStatut[] = ['Planifié', 'En cours', 'En pause', 'Terminé', 'Annulé'];
const PRIORITES: ProjetPriorite[] = ['Basse', 'Normale', 'Haute', 'Critique'];
const TACHE_PRIORITES: ('Basse' | 'Normale' | 'Haute' | 'Urgente')[] = ['Basse', 'Normale', 'Haute', 'Urgente'];
const TACHE_STATUTS: ProjetTacheStatut[] = ['À faire', 'En cours', 'En revue', 'Terminée'];
const PAGE_SIZE = 10;

interface ProjetFormState {
  nom: string;
  description: string;
  clientId: string;
  packId: string;
  responsableId: string;
  budget: string;
  depense: string;
  dateDebut: string;
  dateFinPrevue: string;
  dateFinReelle: string;
  avancement: number;
  priorite: ProjetPriorite;
  statut: ProjetStatut;
}

function defaultForm(): ProjetFormState {
  const start = todayISO();
  const endDate = new Date();
  endDate.setDate(endDate.getDate() + 30);
  const end = endDate.toISOString().slice(0, 10);
  return {
    nom: '',
    description: '',
    clientId: '',
    packId: '',
    responsableId: '',
    budget: '0',
    depense: '0',
    dateDebut: start,
    dateFinPrevue: end,
    dateFinReelle: '',
    avancement: 0,
    priorite: 'Normale',
    statut: 'Planifié',
  };
}

function statutMeta(statut: ProjetStatut): { dot: string; text: string } {
  switch (statut) {
    case 'En cours':
      return { dot: 'bg-[#2563EB]', text: 'text-[#2563EB] dark:text-blue-400' };
    case 'Terminé':
      return { dot: 'bg-[#10B981]', text: 'text-[#10B981] dark:text-emerald-400' };
    case 'En pause':
      return { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400' };
    case 'Annulé':
      return { dot: 'bg-[#EF4444]', text: 'text-[#EF4444] dark:text-red-400' };
    default:
      return { dot: 'bg-slate-400', text: 'text-slate-600 dark:text-slate-400' };
  }
}

function prioriteClass(priorite: ProjetPriorite): string {
  switch (priorite) {
    case 'Critique':
      return 'text-[#EF4444] dark:text-red-400 font-semibold';
    case 'Haute':
      return 'text-amber-600 dark:text-amber-400 font-medium';
    case 'Normale':
      return 'text-slate-600 dark:text-slate-300';
    default:
      return 'text-slate-400 dark:text-slate-500';
  }
}

function isOverdue(p: ProjetRecord, today: string): boolean {
  if (p.statut === 'Terminé' || p.statut === 'Annulé') return false;
  return Boolean(p.dateFinPrevue && p.dateFinPrevue < today);
}

function progressBarColor(statut: ProjetStatut, avancement: number, overdue: boolean): string {
  if (statut === 'Annulé') return 'bg-slate-400';
  if (statut === 'Terminé' || avancement >= 100) return 'bg-[#10B981]';
  if (overdue) return 'bg-[#EF4444]';
  if (statut === 'En pause') return 'bg-amber-500';
  return 'bg-[#2563EB]';
}

export function ProjetsView({
  clients,
  packs,
  personnels,
  canManage,
  devise,
  dateFormat,
  onRefreshGlobal,
}: ProjetsViewProps) {
  const { showToast } = useToast();
  const today = todayISO();

  const [projets, setProjets] = useState<ProjetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatut, setFilterStatut] = useState<string>('ALL');
  const [filterPriorite, setFilterPriorite] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [page, setPage] = useState(1);

  // Create / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProjetRecord | null>(null);
  const [form, setForm] = useState<ProjetFormState>(defaultForm());
  const [saving, setSaving] = useState(false);

  // Detail / Suivi modal
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeProjet, setActiveProjet] = useState<ProjetRecord | null>(null);
  const [taches, setTaches] = useState<ProjetTacheRecord[]>([]);
  const [manualAvancement, setManualAvancement] = useState(0);
  const [savingProgress, setSavingProgress] = useState(false);

  // New task state
  const [newTaskTitre, setNewTaskTitre] = useState('');
  const [newTaskAssignee, setNewTaskAssignee] = useState('');
  const [newTaskEcheance, setNewTaskEcheance] = useState('');
  const [newTaskPriorite, setNewTaskPriorite] = useState<'Basse' | 'Normale' | 'Haute' | 'Urgente'>('Normale');
  const [addingTask, setAddingTask] = useState(false);
  const [updatingTaskId, setUpdatingTaskId] = useState<number | null>(null);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<ProjetRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadProjets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ projets: ProjetRecord[] }>('/projets');
      setProjets(res.data.projets ?? []);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger les projets.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadProjets();
  }, [loadProjets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projets.filter((p) => {
      if (filterStatut !== 'ALL' && p.statut !== filterStatut) return false;
      if (filterPriorite !== 'ALL' && p.priorite !== filterPriorite) return false;
      if (!q) return true;
      return (
        p.nom.toLowerCase().includes(q) ||
        p.codeProjet.toLowerCase().includes(q) ||
        (p.clientNom ?? '').toLowerCase().includes(q) ||
        (p.clientEntreprise ?? '').toLowerCase().includes(q) ||
        (p.responsableNom ?? '').toLowerCase().includes(q) ||
        (p.packNom ?? '').toLowerCase().includes(q)
      );
    });
  }, [projets, search, filterStatut, filterPriorite]);

  useEffect(() => {
    setPage(1);
  }, [search, filterStatut, filterPriorite, viewMode]);

  const paginated = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  const kpis = useMemo(() => {
    const total = projets.length;
    const enCours = projets.filter((p) => p.statut === 'En cours').length;
    const budgetTotal = projets.reduce((acc, p) => acc + Number(p.budget || 0), 0);
    const depenseTotal = projets.reduce((acc, p) => acc + Number(p.depense || 0), 0);
    const activeList = projets.filter((p) => p.statut !== 'Annulé');
    const avancementMoyen = activeList.length
      ? Math.round(activeList.reduce((acc, p) => acc + Number(p.avancement || 0), 0) / activeList.length)
      : 0;
    const enRetard = projets.filter((p) => isOverdue(p, today)).length;
    return { total, enCours, budgetTotal, depenseTotal, avancementMoyen, enRetard };
  }, [projets, today]);

  const openCreate = () => {
    setEditing(null);
    setForm(defaultForm());
    setFormOpen(true);
  };

  const openEdit = (p: ProjetRecord) => {
    setEditing(p);
    setForm({
      nom: p.nom,
      description: p.description ?? '',
      clientId: p.clientId ? String(p.clientId) : '',
      packId: p.packId ? String(p.packId) : '',
      responsableId: p.responsableId ? String(p.responsableId) : '',
      budget: String(p.budget ?? 0),
      depense: String(p.depense ?? 0),
      dateDebut: p.dateDebut,
      dateFinPrevue: p.dateFinPrevue,
      dateFinReelle: p.dateFinReelle ?? '',
      avancement: p.avancement ?? 0,
      priorite: p.priorite,
      statut: p.statut,
    });
    setFormOpen(true);
  };

  const handleSaveProjet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nom.trim()) {
      showToast('Veuillez saisir le nom du projet.', 'error');
      return;
    }
    if (form.dateFinPrevue < form.dateDebut) {
      showToast('La date de fin prévue doit être postérieure ou égale à la date de début.', 'error');
      return;
    }
    setSaving(true);
    const payload = {
      nom: form.nom.trim(),
      description: form.description.trim() || null,
      clientId: form.clientId ? Number(form.clientId) : null,
      packId: form.packId ? Number(form.packId) : null,
      responsableId: form.responsableId ? Number(form.responsableId) : null,
      budget: Math.max(0, Number(form.budget) || 0),
      depense: Math.max(0, Number(form.depense) || 0),
      dateDebut: form.dateDebut,
      dateFinPrevue: form.dateFinPrevue,
      dateFinReelle: form.dateFinReelle || null,
      avancement: Math.min(100, Math.max(0, Math.round(Number(form.avancement) || 0))),
      priorite: form.priorite,
      statut: form.statut,
    };
    try {
      if (editing) {
        const res = await api.put<{ projet: ProjetRecord }>(`/projets/${editing.id}`, payload);
        setProjets((prev) => prev.map((x) => (x.id === editing.id ? res.data.projet : x)));
        if (activeProjet?.id === editing.id) {
          setActiveProjet(res.data.projet);
          setManualAvancement(res.data.projet.avancement);
        }
        showToast('Projet mis à jour avec succès.', 'success');
      } else {
        const res = await api.post<{ projet: ProjetRecord }>('/projets', payload);
        setProjets((prev) => [res.data.projet, ...prev]);
        showToast(`Projet ${res.data.projet.codeProjet} créé.`, 'success');
      }
      setFormOpen(false);
      onRefreshGlobal?.();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible d’enregistrer le projet.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/projets/${deleteTarget.id}`);
      setProjets((prev) => prev.filter((x) => x.id !== deleteTarget.id));
      if (activeProjet?.id === deleteTarget.id) {
        setDetailOpen(false);
        setActiveProjet(null);
      }
      showToast(`Projet ${deleteTarget.codeProjet} supprimé.`, 'success');
      setDeleteTarget(null);
      onRefreshGlobal?.();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer ce projet.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const openDetail = async (p: ProjetRecord) => {
    setActiveProjet(p);
    setManualAvancement(p.avancement);
    setTaches([]);
    setNewTaskTitre('');
    setNewTaskAssignee('');
    setNewTaskEcheance('');
    setNewTaskPriorite('Normale');
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const res = await api.get<{ projet: ProjetRecord; taches: ProjetTacheRecord[] }>(`/projets/${p.id}`);
      setActiveProjet(res.data.projet);
      setManualAvancement(res.data.projet.avancement);
      setTaches(res.data.taches ?? []);
      setProjets((prev) => prev.map((x) => (x.id === res.data.projet.id ? res.data.projet : x)));
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger les détails du projet.'), 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjet || !newTaskTitre.trim()) return;
    setAddingTask(true);
    try {
      const res = await api.post<{ tache: ProjetTacheRecord; projet: ProjetRecord }>(
        `/projets/${activeProjet.id}/taches`,
        {
          titre: newTaskTitre.trim(),
          assigneeId: newTaskAssignee ? Number(newTaskAssignee) : null,
          echeance: newTaskEcheance || null,
          priorite: newTaskPriorite,
          statut: 'À faire',
        },
      );
      setTaches((prev) => [...prev, res.data.tache]);
      setActiveProjet(res.data.projet);
      setManualAvancement(res.data.projet.avancement);
      setProjets((prev) => prev.map((x) => (x.id === res.data.projet.id ? res.data.projet : x)));
      setNewTaskTitre('');
      setNewTaskAssignee('');
      setNewTaskEcheance('');
      setNewTaskPriorite('Normale');
      showToast('Tâche ajoutée au projet.', 'success');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible d’ajouter la tâche.'), 'error');
    } finally {
      setAddingTask(false);
    }
  };

  const handleUpdateTaskStatut = async (tache: ProjetTacheRecord, nextStatut: ProjetTacheStatut) => {
    if (!activeProjet || tache.statut === nextStatut) return;
    setUpdatingTaskId(tache.id);
    try {
      const res = await api.put<{ tache: ProjetTacheRecord; projet: ProjetRecord }>(
        `/projets/${activeProjet.id}/taches/${tache.id}`,
        { statut: nextStatut },
      );
      setTaches((prev) => prev.map((x) => (x.id === tache.id ? res.data.tache : x)));
      setActiveProjet(res.data.projet);
      setManualAvancement(res.data.projet.avancement);
      setProjets((prev) => prev.map((x) => (x.id === res.data.projet.id ? res.data.projet : x)));
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de mettre à jour la tâche.'), 'error');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleDeleteTask = async (tacheId: number) => {
    if (!activeProjet) return;
    setUpdatingTaskId(tacheId);
    try {
      const res = await api.delete<{ deletedId: number; projet: ProjetRecord }>(
        `/projets/${activeProjet.id}/taches/${tacheId}`,
      );
      setTaches((prev) => prev.filter((x) => x.id !== res.data.deletedId));
      setActiveProjet(res.data.projet);
      setManualAvancement(res.data.projet.avancement);
      setProjets((prev) => prev.map((x) => (x.id === res.data.projet.id ? res.data.projet : x)));
      showToast('Tâche supprimée.', 'info');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer la tâche.'), 'error');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleSaveManualProgress = async () => {
    if (!activeProjet) return;
    setSavingProgress(true);
    try {
      const res = await api.put<{ projet: ProjetRecord }>(`/projets/${activeProjet.id}`, {
        nom: activeProjet.nom,
        description: activeProjet.description,
        clientId: activeProjet.clientId,
        packId: activeProjet.packId,
        responsableId: activeProjet.responsableId,
        budget: activeProjet.budget,
        depense: activeProjet.depense,
        dateDebut: activeProjet.dateDebut,
        dateFinPrevue: activeProjet.dateFinPrevue,
        dateFinReelle: activeProjet.dateFinReelle,
        avancement: manualAvancement,
        priorite: activeProjet.priorite,
        statut: manualAvancement === 100 && activeProjet.statut === 'En cours' ? 'Terminé' : activeProjet.statut,
      });
      setActiveProjet(res.data.projet);
      setManualAvancement(res.data.projet.avancement);
      setProjets((prev) => prev.map((x) => (x.id === res.data.projet.id ? res.data.projet : x)));
      showToast('Avancement mis à jour.', 'success');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de mettre à jour l’avancement.'), 'error');
    } finally {
      setSavingProgress(false);
    }
  };

  const buildExportData = () => {
    const columns = [
      'Code',
      'Projet',
      'Client',
      'Responsable',
      'Budget',
      'Dépensé',
      'Début',
      'Fin prévue',
      'Avancement',
      'Priorité',
      'Statut',
    ];
    const rows = filtered.map((p) => [
      p.codeProjet,
      p.nom,
      p.clientNom ? `${p.clientNom}${p.clientEntreprise ? ` (${p.clientEntreprise})` : ''}` : '—',
      p.responsableNom ?? '—',
      formatCurrency(p.budget, devise),
      formatCurrency(p.depense, devise),
      formatDate(p.dateDebut, dateFormat),
      formatDate(p.dateFinPrevue, dateFormat),
      `${p.avancement}%`,
      p.priorite,
      p.statut,
    ]);
    return { columns, rows };
  };

  const handleExportPDF = () => {
    const { columns, rows } = buildExportData();
    exportToPDF({
      title: 'Portefeuille des Projets',
      subtitle: `${filtered.length} projet(s) • Budget global : ${formatCurrency(
        filtered.reduce((s, x) => s + Number(x.budget || 0), 0),
        devise,
      )}`,
      filename: `projets-expert-digital-${today}`,
      columns,
      rows,
    });
  };

  const handleExportExcel = () => {
    const columns = [
      'Code',
      'Projet',
      'Client',
      'Entreprise',
      'Pack',
      'Responsable',
      `Budget (${devise})`,
      `Dépensé (${devise})`,
      'Début',
      'Fin prévue',
      'Fin réelle',
      'Avancement (%)',
      'Tâches terminées',
      'Tâches totales',
      'Priorité',
      'Statut',
    ];
    const rows = filtered.map((p) => [
      p.codeProjet,
      p.nom,
      p.clientNom ?? '',
      p.clientEntreprise ?? '',
      p.packNom ?? '',
      p.responsableNom ?? '',
      Number(p.budget || 0),
      Number(p.depense || 0),
      p.dateDebut,
      p.dateFinPrevue,
      p.dateFinReelle ?? '',
      p.avancement,
      p.tachesTerminees ?? 0,
      p.tachesTotal ?? 0,
      p.priorite,
      p.statut,
    ]);
    exportToExcel({
      title: 'Projets',
      filename: `projets-expert-digital-${today}`,
      columns,
      rows,
    });
  };

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Total projets
            </span>
            <FolderKanban className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {kpis.total}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {kpis.enCours} en cours actuellement
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Budget global
            </span>
            <Wallet className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {formatCurrency(kpis.budgetTotal, devise)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Dépensé : {formatCurrency(kpis.depenseTotal, devise)}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Avancement moyen
            </span>
            <CheckCircle2 className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {kpis.avancementMoyen}%
          </p>
          <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
              style={{ width: `${kpis.avancementMoyen}%` }}
            />
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              En retard
            </span>
            <AlertTriangle
              className={`w-4 h-4 ${kpis.enRetard > 0 ? 'text-[#EF4444]' : 'text-slate-400'}`}
            />
          </div>
          <p
            className={`mt-2 font-display text-2xl font-bold tabular-nums ${
              kpis.enRetard > 0 ? 'text-[#EF4444]' : 'text-[#111827] dark:text-white'
            }`}
          >
            {kpis.enRetard}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {kpis.enRetard > 0 ? 'Échéance dépassée' : 'Tous les délais respectés'}
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un projet, code, client..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
            />
          </div>

          <select
            value={filterStatut}
            onChange={(e) => setFilterStatut(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
            aria-label="Filtrer par statut"
          >
            <option value="ALL">Tous les statuts</option>
            {STATUTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={filterPriorite}
            onChange={(e) => setFilterPriorite(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
            aria-label="Filtrer par priorité"
          >
            <option value="ALL">Toutes priorités</option>
            {PRIORITES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                viewMode === 'cards'
                  ? 'bg-white dark:bg-slate-700 text-[#2563EB] shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
              title="Vue cartes"
              aria-label="Vue cartes"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-slate-700 text-[#2563EB] shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
              title="Vue tableau"
              aria-label="Vue tableau"
            >
              <List className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportPDF}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            PDF
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>

          {canManage && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nouveau projet
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 flex flex-col items-center justify-center gap-3">
          <div className="w-7 h-7 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
          <p className="text-sm text-slate-500 dark:text-slate-400">Chargement des projets...</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center">
          <FolderKanban className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            Aucun projet trouvé
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {projets.length === 0
              ? 'Créez votre premier projet pour suivre vos budgets, échéances, clients associés et tâches.'
              : 'Aucun projet ne correspond à vos filtres actuels.'}
          </p>
          {canManage && projets.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Créer un projet
            </button>
          )}
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((p) => {
            const meta = statutMeta(p.statut);
            const late = isOverdue(p, today);
            const budgetRatio =
              p.budget > 0 ? Math.min(100, Math.round((Number(p.depense) / Number(p.budget)) * 100)) : 0;
            const overBudget = p.budget > 0 && Number(p.depense) > Number(p.budget);

            return (
              <div
                key={p.id}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium text-slate-400 tabular-nums tracking-wide">
                        {p.codeProjet}
                      </span>
                      <h3 className="text-base font-semibold text-[#111827] dark:text-white leading-snug truncate">
                        {p.nom}
                      </h3>
                    </div>
                    <span className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${meta.text}`}>
                      <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
                      {p.statut}
                    </span>
                  </div>

                  <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {p.clientNom
                          ? `${p.clientNom}${p.clientEntreprise ? ` · ${p.clientEntreprise}` : ''}`
                          : 'Aucun client associé'}
                      </span>
                      <span className={`shrink-0 ${prioriteClass(p.priorite)}`}>
                        {p.priorite}
                      </span>
                    </div>
                    {p.responsableNom && (
                      <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                        <User className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{p.responsableNom}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-0.5 tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 shrink-0" />
                        {formatDate(p.dateDebut, dateFormat)} → {formatDate(p.dateFinPrevue, dateFormat)}
                      </span>
                      {late && (
                        <span className="text-[#EF4444] font-medium">En retard</span>
                      )}
                    </div>
                  </div>

                  {/* Progress */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400">Avancement</span>
                      <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                        {p.avancement}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${progressBarColor(
                          p.statut,
                          p.avancement,
                          late,
                        )}`}
                        style={{ width: `${Math.min(100, Math.max(0, p.avancement))}%` }}
                      />
                    </div>
                  </div>

                  {/* Budget bar */}
                  <div className="space-y-1 pt-0.5">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">
                        Budget : <strong className="text-slate-900 dark:text-slate-100">{formatCurrency(p.budget, devise)}</strong>
                      </span>
                      <span className={overBudget ? 'text-[#EF4444] font-medium' : 'text-slate-500 dark:text-slate-400'}>
                        {formatCurrency(p.depense, devise)} dép.
                      </span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${overBudget ? 'bg-[#EF4444]' : 'bg-slate-400 dark:bg-slate-500'}`}
                        style={{ width: `${budgetRatio}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Card footer */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {p.tachesTotal && p.tachesTotal > 0
                      ? `${p.tachesTerminees ?? 0}/${p.tachesTotal} tâches`
                      : 'Suivi manuel'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void openDetail(p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Suivi
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          title="Modifier"
                          aria-label="Modifier"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(p)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                          title="Supprimer"
                          aria-label="Supprimer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Projet</th>
                  <th className="px-4 py-3 font-semibold">Client</th>
                  <th className="px-4 py-3 font-semibold">Budget / Dépensé</th>
                  <th className="px-4 py-3 font-semibold">Échéance</th>
                  <th className="px-4 py-3 font-semibold">Avancement</th>
                  <th className="px-4 py-3 font-semibold">Statut</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginated.map((p) => {
                  const meta = statutMeta(p.statut);
                  const late = isOverdue(p, today);
                  return (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900 dark:text-white">{p.nom}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {p.codeProjet}
                          {p.responsableNom ? ` · ${p.responsableNom}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        {p.clientNom ? (
                          <div>
                            <p className="text-sm">{p.clientNom}</p>
                            {p.clientEntreprise && (
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {p.clientEntreprise}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <p className="font-medium text-slate-900 dark:text-white">
                          {formatCurrency(p.budget, devise)}
                        </p>
                        <p
                          className={`text-xs ${
                            p.budget > 0 && p.depense > p.budget
                              ? 'text-[#EF4444]'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          Dép. {formatCurrency(p.depense, devise)}
                        </p>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-xs">
                        <p className={late ? 'text-[#EF4444] font-medium' : 'text-slate-700 dark:text-slate-300'}>
                          {formatDate(p.dateFinPrevue, dateFormat)}
                        </p>
                        <p className="text-slate-400">
                          Déb. {formatDate(p.dateDebut, dateFormat)}
                        </p>
                      </td>
                      <td className="px-4 py-3 min-w-[140px]">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${progressBarColor(p.statut, p.avancement, late)}`}
                              style={{ width: `${Math.min(100, Math.max(0, p.avancement))}%` }}
                            />
                          </div>
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-200 tabular-nums w-9 text-right">
                            {p.avancement}%
                          </span>
                        </div>
                        {p.tachesTotal && p.tachesTotal > 0 ? (
                          <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                            {p.tachesTerminees ?? 0}/{p.tachesTotal} tâches
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${meta.text}`}>
                          <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
                          {p.statut}
                        </span>
                        <p className={`text-[11px] mt-0.5 ${prioriteClass(p.priorite)}`}>
                          {p.priorite}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void openDetail(p)}
                            className="p-1.5 rounded-lg text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                            title="Suivi & tâches"
                            aria-label="Suivi et tâches"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(p)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Modifier"
                                aria-label="Modifier"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(p)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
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
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 pb-4">
            <Pagination page={page} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h2 className="font-display text-lg font-bold text-[#111827] dark:text-white">
                  {editing ? `Modifier ${editing.codeProjet}` : 'Nouveau projet'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Associez un client, un budget, des échéances et un responsable.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProjet} className="overflow-y-auto p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nom du projet *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.nom}
                    onChange={(e) => setForm((f) => ({ ...f, nom: e.target.value }))}
                    placeholder="Ex. Refonte site e-commerce client"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Client associé
                  </label>
                  <select
                    value={form.clientId}
                    onChange={(e) => setForm((f) => ({ ...f, clientId: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  >
                    <option value="">Aucun client</option>
                    {clients.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.nomComplet}
                        {c.nomEntreprise ? ` (${c.nomEntreprise})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Pack associé
                  </label>
                  <select
                    value={form.packId}
                    onChange={(e) => setForm((f) => ({ ...f, packId: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  >
                    <option value="">Aucun pack</option>
                    {packs.map((pk) => (
                      <option key={pk.id} value={String(pk.id)}>
                        {pk.nom}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Responsable
                  </label>
                  <select
                    value={form.responsableId}
                    onChange={(e) => setForm((f) => ({ ...f, responsableId: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  >
                    <option value="">Non assigné</option>
                    {personnels.map((pe) => (
                      <option key={pe.id} value={String(pe.id)}>
                        {pe.prenom} {pe.nom} — {pe.poste}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Statut
                    </label>
                    <select
                      value={form.statut}
                      onChange={(e) => setForm((f) => ({ ...f, statut: e.target.value as ProjetStatut }))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                    >
                      {STATUTS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Priorité
                    </label>
                    <select
                      value={form.priorite}
                      onChange={(e) => setForm((f) => ({ ...f, priorite: e.target.value as ProjetPriorite }))}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                    >
                      {PRIORITES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Budget ({devise})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={form.budget}
                    onChange={(e) => setForm((f) => ({ ...f, budget: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Montant dépensé ({devise})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={form.depense}
                    onChange={(e) => setForm((f) => ({ ...f, depense: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Date de début *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.dateDebut}
                    onChange={(e) => setForm((f) => ({ ...f, dateDebut: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Date de fin prévue *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.dateFinPrevue}
                    onChange={(e) => setForm((f) => ({ ...f, dateFinPrevue: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Date de fin réelle
                  </label>
                  <input
                    type="date"
                    value={form.dateFinReelle}
                    onChange={(e) => setForm((f) => ({ ...f, dateFinReelle: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Avancement manuel
                    </label>
                    <span className="text-xs font-semibold text-[#2563EB] tabular-nums">
                      {form.avancement}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={form.avancement}
                    onChange={(e) => setForm((f) => ({ ...f, avancement: Number(e.target.value) }))}
                    className="w-full accent-[#2563EB] mt-2"
                  />
                  {editing && (editing.tachesTotal ?? 0) > 0 && (
                    <p className="text-[11px] text-slate-400 mt-1">
                      Recalculé automatiquement dès qu’une tâche est modifiée.
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Description / Objectifs
                  </label>
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Périmètre, livrables clés, contraintes..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Enregistrement...' : editing ? 'Mettre à jour' : 'Créer le projet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail / Suivi Modal */}
      {detailOpen && activeProjet && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#111827] text-white flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-slate-300 tabular-nums">
                  <span>{activeProjet.codeProjet}</span>
                  <span>·</span>
                  <span>{activeProjet.statut}</span>
                  <span>·</span>
                  <span>Priorité {activeProjet.priorite}</span>
                </div>
                <h2 className="mt-1 font-display text-lg font-bold truncate">
                  {activeProjet.nom}
                </h2>
                <p className="text-xs text-slate-300 mt-0.5 truncate">
                  {activeProjet.clientNom
                    ? `${activeProjet.clientNom}${activeProjet.clientEntreprise ? ` (${activeProjet.clientEntreprise})` : ''}`
                    : 'Projet interne (sans client)'}
                  {activeProjet.packNom ? ` · Pack : ${activeProjet.packNom}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-6 space-y-6">
              {/* Summary strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Budget</p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatCurrency(activeProjet.budget, devise)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Dépensé</p>
                  <p
                    className={`mt-0.5 text-sm font-bold tabular-nums ${
                      activeProjet.budget > 0 && activeProjet.depense > activeProjet.budget
                        ? 'text-[#EF4444]'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {formatCurrency(activeProjet.depense, devise)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Reste budget</p>
                  <p
                    className={`mt-0.5 text-sm font-bold tabular-nums ${
                      activeProjet.budget - activeProjet.depense < 0
                        ? 'text-[#EF4444]'
                        : 'text-[#10B981]'
                    }`}
                  >
                    {formatCurrency(activeProjet.budget - activeProjet.depense, devise)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Échéance</p>
                  <p
                    className={`mt-0.5 text-sm font-bold tabular-nums ${
                      isOverdue(activeProjet, today) ? 'text-[#EF4444]' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {formatDate(activeProjet.dateFinPrevue, dateFormat)}
                  </p>
                </div>
              </div>

              {/* Meta & description */}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" />
                  Responsable : <strong className="text-slate-900 dark:text-slate-200">{activeProjet.responsableNom ?? 'Non assigné'}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Calendar className="w-3.5 h-3.5" />
                  Début : <strong className="text-slate-900 dark:text-slate-200">{formatDate(activeProjet.dateDebut, dateFormat)}</strong>
                </span>
                {activeProjet.dateFinReelle && (
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    Terminé le : <strong className="text-[#10B981]">{formatDate(activeProjet.dateFinReelle, dateFormat)}</strong>
                  </span>
                )}
              </div>

              {activeProjet.description && (
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line bg-slate-50 dark:bg-slate-800/60 rounded-lg p-3.5 border border-slate-200/70 dark:border-slate-700/60">
                  {activeProjet.description}
                </p>
              )}

              {/* Global progress */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Avancement global
                  </span>
                  <span className="text-sm font-bold text-[#111827] dark:text-white tabular-nums">
                    {activeProjet.avancement}%
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${progressBarColor(
                      activeProjet.statut,
                      activeProjet.avancement,
                      isOverdue(activeProjet, today),
                    )}`}
                    style={{ width: `${Math.min(100, Math.max(0, activeProjet.avancement))}%` }}
                  />
                </div>
                {taches.length === 0 && canManage ? (
                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="5"
                      value={manualAvancement}
                      onChange={(e) => setManualAvancement(Number(e.target.value))}
                      className="flex-1 min-w-[160px] accent-[#2563EB]"
                    />
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums w-10 text-right">
                      {manualAvancement}%
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSaveManualProgress()}
                      disabled={savingProgress || manualAvancement === activeProjet.avancement}
                      className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
                    >
                      {savingProgress ? 'Sauvegarde...' : 'Enregistrer'}
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    {taches.length > 0
                      ? 'Calculé automatiquement à partir des tâches terminées.'
                      : 'Ajoutez des tâches pour un suivi automatique.'}
                  </p>
                )}
              </div>

              {/* Tasks & Milestones */}
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Tâches & jalons
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {taches.filter((t) => t.statut === 'Terminée').length}/{taches.length} terminée(s)
                  </span>
                </div>

                {canManage && (
                  <form
                    onSubmit={handleAddTask}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800"
                  >
                    <input
                      type="text"
                      value={newTaskTitre}
                      onChange={(e) => setNewTaskTitre(e.target.value)}
                      placeholder="Nouvelle tâche ou jalon..."
                      className="sm:col-span-5 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                    />
                    <select
                      value={newTaskAssignee}
                      onChange={(e) => setNewTaskAssignee(e.target.value)}
                      className="sm:col-span-3 px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                      aria-label="Assigner à"
                    >
                      <option value="">Assigné à...</option>
                      {personnels.map((pe) => (
                        <option key={pe.id} value={String(pe.id)}>
                          {pe.prenom} {pe.nom}
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={newTaskEcheance}
                      onChange={(e) => setNewTaskEcheance(e.target.value)}
                      className="sm:col-span-2 px-2 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 tabular-nums"
                      aria-label="Échéance"
                    />
                    <div className="sm:col-span-2 flex items-center gap-1.5">
                      <select
                        value={newTaskPriorite}
                        onChange={(e) =>
                          setNewTaskPriorite(e.target.value as 'Basse' | 'Normale' | 'Haute' | 'Urgente')
                        }
                        className="flex-1 min-w-0 px-2 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
                        aria-label="Priorité"
                      >
                        {TACHE_PRIORITES.map((pr) => (
                          <option key={pr} value={pr}>
                            {pr}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={addingTask || !newTaskTitre.trim()}
                        className="p-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white disabled:opacity-40 cursor-pointer shrink-0"
                        title="Ajouter"
                        aria-label="Ajouter la tâche"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </form>
                )}

                {detailLoading ? (
                  <div className="py-8 flex justify-center">
                    <div className="w-6 h-6 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
                  </div>
                ) : taches.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Aucune tâche enregistrée pour ce projet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                    {taches.map((t) => {
                      const done = t.statut === 'Terminée';
                      const busy = updatingTaskId === t.id;
                      return (
                        <div
                          key={t.id}
                          className={`px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 bg-white dark:bg-slate-900 ${
                            busy ? 'opacity-60' : ''
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            {canManage ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleUpdateTaskStatut(t, done ? 'À faire' : 'Terminée')
                                }
                                className="mt-0.5 text-slate-400 hover:text-[#10B981] cursor-pointer shrink-0"
                                aria-label={done ? 'Marquer à faire' : 'Marquer terminée'}
                              >
                                {done ? (
                                  <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
                                ) : (
                                  <Circle className="w-4 h-4" />
                                )}
                              </button>
                            ) : done ? (
                              <CheckCircle2 className="w-4 h-4 text-[#10B981] mt-0.5 shrink-0" />
                            ) : (
                              <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 mt-0.5 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p
                                className={`text-sm ${
                                  done
                                    ? 'line-through text-slate-400'
                                    : 'text-slate-900 dark:text-slate-100 font-medium'
                                }`}
                              >
                                {t.titre}
                              </p>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {t.assigneeNom && <span>{t.assigneeNom}</span>}
                                {t.echeance && (
                                  <span
                                    className={`tabular-nums ${
                                      !done && t.echeance < today ? 'text-[#EF4444] font-medium' : ''
                                    }`}
                                  >
                                    Éch. {formatDate(t.echeance, dateFormat)}
                                  </span>
                                )}
                                <span
                                  className={
                                    t.priorite === 'Urgente'
                                      ? 'text-[#EF4444] font-semibold'
                                      : t.priorite === 'Haute'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : ''
                                  }
                                >
                                  {t.priorite}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {canManage ? (
                              <>
                                <select
                                  value={t.statut}
                                  disabled={busy}
                                  onChange={(e) =>
                                    void handleUpdateTaskStatut(t, e.target.value as ProjetTacheStatut)
                                  }
                                  className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                                  aria-label="Statut de la tâche"
                                >
                                  {TACHE_STATUTS.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDeleteTask(t.id)}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                  aria-label="Supprimer la tâche"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                {t.statut}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer ce projet ?"
        description={
          deleteTarget
            ? `Le projet « ${deleteTarget.nom} » (${deleteTarget.codeProjet}) et toutes ses tâches associées seront définitivement supprimés.`
            : ''
        }
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
