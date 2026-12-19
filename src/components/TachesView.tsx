import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Columns3,
  FileDown,
  FileSpreadsheet,
  FolderKanban,
  GripVertical,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import { exportToExcel, exportToPDF } from '../lib/exports.ts';
import { formatDate, getInitials, safeUrl, todayISO } from '../lib/format.ts';
import type {
  ClientRecord,
  PersonnelRecord,
  ProjetRecord,
  ProjetTachePriorite,
  ProjetTacheRecord,
  ProjetTacheStatut,
  UserProfile,
} from '../shared/types.ts';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { useToast } from './ui/Toast.tsx';

interface TachesViewProps {
  clients: ClientRecord[];
  personnels: PersonnelRecord[];
  currentUser: UserProfile;
  canManage: boolean;
  dateFormat: string;
}

const COLUMNS: {
  id: ProjetTacheStatut;
  label: string;
  barClass: string;
  dotClass: string;
  countClass: string;
  dropRingClass: string;
}[] = [
  {
    id: 'À faire',
    label: 'À faire',
    barClass: 'bg-slate-400 dark:bg-slate-500',
    dotClass: 'bg-slate-400',
    countClass: 'text-slate-600 dark:text-slate-300',
    dropRingClass: 'ring-slate-400/60 bg-slate-100/80 dark:bg-slate-800/80',
  },
  {
    id: 'En cours',
    label: 'En cours',
    barClass: 'bg-[#2563EB]',
    dotClass: 'bg-[#2563EB]',
    countClass: 'text-[#2563EB] dark:text-blue-400',
    dropRingClass: 'ring-[#2563EB]/50 bg-blue-50/70 dark:bg-blue-950/30',
  },
  {
    id: 'En revue',
    label: 'En revue',
    barClass: 'bg-amber-500',
    dotClass: 'bg-amber-500',
    countClass: 'text-amber-600 dark:text-amber-400',
    dropRingClass: 'ring-amber-500/50 bg-amber-50/70 dark:bg-amber-950/25',
  },
  {
    id: 'Terminée',
    label: 'Terminée',
    barClass: 'bg-[#10B981]',
    dotClass: 'bg-[#10B981]',
    countClass: 'text-[#10B981] dark:text-emerald-400',
    dropRingClass: 'ring-[#10B981]/50 bg-emerald-50/70 dark:bg-emerald-950/25',
  },
];

const PRIORITES: ProjetTachePriorite[] = ['Basse', 'Normale', 'Haute', 'Urgente'];
const STATUTS: ProjetTacheStatut[] = ['À faire', 'En cours', 'En revue', 'Terminée'];
const PAGE_SIZE = 12;

interface TacheFormState {
  titre: string;
  description: string;
  projetId: string;
  clientId: string;
  assigneeId: string;
  echeance: string;
  priorite: ProjetTachePriorite;
  statut: ProjetTacheStatut;
}

function defaultForm(statut: ProjetTacheStatut = 'À faire'): TacheFormState {
  return {
    titre: '',
    description: '',
    projetId: '',
    clientId: '',
    assigneeId: '',
    echeance: '',
    priorite: 'Normale',
    statut,
  };
}

function prioriteStyle(priorite: ProjetTachePriorite): { text: string; dot: string; border: string } {
  switch (priorite) {
    case 'Urgente':
      return {
        text: 'text-[#EF4444] dark:text-red-400 font-semibold',
        dot: 'bg-[#EF4444]',
        border: 'border-l-[#EF4444]',
      };
    case 'Haute':
      return {
        text: 'text-amber-600 dark:text-amber-400 font-medium',
        dot: 'bg-amber-500',
        border: 'border-l-amber-500',
      };
    case 'Normale':
      return {
        text: 'text-[#2563EB] dark:text-blue-400',
        dot: 'bg-[#2563EB]',
        border: 'border-l-[#2563EB]',
      };
    default:
      return {
        text: 'text-slate-500 dark:text-slate-400',
        dot: 'bg-slate-300 dark:bg-slate-600',
        border: 'border-l-slate-300 dark:border-l-slate-600',
      };
  }
}

function isTaskOverdue(t: ProjetTacheRecord, today: string): boolean {
  if (t.statut === 'Terminée' || !t.echeance) return false;
  return t.echeance < today;
}

function isTaskDueSoon(t: ProjetTacheRecord, today: string): boolean {
  if (t.statut === 'Terminée' || !t.echeance || t.echeance < today) return false;
  const due = new Date(`${t.echeance}T00:00:00`);
  const now = new Date(`${today}T00:00:00`);
  const diffDays = (due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays <= 3;
}

export function TachesView({
  clients,
  personnels,
  currentUser,
  canManage,
  dateFormat,
}: TachesViewProps) {
  const { showToast } = useToast();
  const today = todayISO();
  const userEmail = (currentUser.email ?? '').trim().toLowerCase();

  const [taches, setTaches] = useState<ProjetTacheRecord[]>([]);
  const [projets, setProjets] = useState<ProjetRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [filterAssignee, setFilterAssignee] = useState<string>('ALL');
  const [filterProjet, setFilterProjet] = useState<string>('ALL');
  const [filterPriorite, setFilterPriorite] = useState<string>('ALL');
  const [onlyMine, setOnlyMine] = useState(false);
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [page, setPage] = useState(1);

  // Drag & drop state
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<ProjetTacheStatut | null>(null);
  const [movingId, setMovingId] = useState<number | null>(null);

  // Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProjetTacheRecord | null>(null);
  const [form, setForm] = useState<TacheFormState>(defaultForm());
  const [saving, setSaving] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<ProjetTacheRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [tRes, pRes] = await Promise.all([
        api.get<{ taches: ProjetTacheRecord[] }>('/taches'),
        api.get<{ projets: ProjetRecord[] }>('/projets'),
      ]);
      setTaches(tRes.data.taches ?? []);
      setProjets(pRes.data.projets ?? []);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger les tâches.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const canMoveTask = useCallback(
    (t: ProjetTacheRecord) => {
      if (canManage) return true;
      return Boolean(userEmail && t.assigneeEmail && t.assigneeEmail.trim().toLowerCase() === userEmail);
    },
    [canManage, userEmail],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return taches.filter((t) => {
      if (onlyMine) {
        if (!userEmail || !t.assigneeEmail || t.assigneeEmail.trim().toLowerCase() !== userEmail) {
          return false;
        }
      }
      if (filterAssignee !== 'ALL') {
        if (filterAssignee === 'NONE' && t.assigneeId) return false;
        if (filterAssignee !== 'NONE' && String(t.assigneeId ?? '') !== filterAssignee) return false;
      }
      if (filterProjet !== 'ALL') {
        if (filterProjet === 'NONE' && t.projetId) return false;
        if (filterProjet !== 'NONE' && String(t.projetId ?? '') !== filterProjet) return false;
      }
      if (filterPriorite !== 'ALL' && t.priorite !== filterPriorite) return false;
      if (!q) return true;
      return (
        t.titre.toLowerCase().includes(q) ||
        (t.description ?? '').toLowerCase().includes(q) ||
        (t.assigneeNom ?? '').toLowerCase().includes(q) ||
        (t.projetNom ?? '').toLowerCase().includes(q) ||
        (t.projetCode ?? '').toLowerCase().includes(q) ||
        (t.clientNom ?? '').toLowerCase().includes(q)
      );
    });
  }, [taches, search, onlyMine, userEmail, filterAssignee, filterProjet, filterPriorite]);

  useEffect(() => {
    setPage(1);
  }, [search, onlyMine, filterAssignee, filterProjet, filterPriorite, viewMode]);

  const kpis = useMemo(() => {
    const total = taches.length;
    const enCours = taches.filter((t) => t.statut === 'En cours' || t.statut === 'En revue').length;
    const urgentes = taches.filter(
      (t) => t.statut !== 'Terminée' && (t.priorite === 'Urgente' || t.priorite === 'Haute'),
    ).length;
    const enRetard = taches.filter((t) => isTaskOverdue(t, today)).length;
    const terminees = taches.filter((t) => t.statut === 'Terminée').length;
    const tauxCompletion = total > 0 ? Math.round((terminees / total) * 100) : 0;
    return { total, enCours, urgentes, enRetard, terminees, tauxCompletion };
  }, [taches, today]);

  const groupedByColumn = useMemo(() => {
    const map: Record<ProjetTacheStatut, ProjetTacheRecord[]> = {
      'À faire': [],
      'En cours': [],
      'En revue': [],
      'Terminée': [],
    };
    const priorityRank: Record<ProjetTachePriorite, number> = {
      Urgente: 0,
      Haute: 1,
      Normale: 2,
      Basse: 3,
    };
    for (const t of filtered) {
      const col = map[t.statut] ? t.statut : 'À faire';
      map[col].push(t);
    }
    for (const col of STATUTS) {
      map[col].sort((a, b) => {
        const oa = a.ordre ?? 0;
        const ob = b.ordre ?? 0;
        if (oa !== ob) return oa - ob;
        return (priorityRank[a.priorite] ?? 2) - (priorityRank[b.priorite] ?? 2);
      });
    }
    return map;
  }, [filtered]);

  const paginated = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  const openCreate = (statut: ProjetTacheStatut = 'À faire') => {
    setEditing(null);
    setForm(defaultForm(statut));
    setFormOpen(true);
  };

  const openEdit = (t: ProjetTacheRecord) => {
    setEditing(t);
    setForm({
      titre: t.titre,
      description: t.description ?? '',
      projetId: t.projetId ? String(t.projetId) : '',
      clientId: t.clientId ? String(t.clientId) : '',
      assigneeId: t.assigneeId ? String(t.assigneeId) : '',
      echeance: t.echeance ?? '',
      priorite: t.priorite,
      statut: t.statut,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.titre.trim()) {
      showToast('Veuillez saisir le titre de la tâche.', 'error');
      return;
    }
    setSaving(true);
    const payload = {
      titre: form.titre.trim(),
      description: form.description.trim() || null,
      projetId: form.projetId ? Number(form.projetId) : null,
      clientId: form.clientId ? Number(form.clientId) : null,
      assigneeId: form.assigneeId ? Number(form.assigneeId) : null,
      echeance: form.echeance || null,
      priorite: form.priorite,
      statut: form.statut,
    };
    try {
      if (editing) {
        const res = await api.put<{ tache: ProjetTacheRecord }>(`/taches/${editing.id}`, payload);
        setTaches((prev) => prev.map((x) => (x.id === editing.id ? res.data.tache : x)));
        showToast('Tâche mise à jour.', 'success');
      } else {
        const res = await api.post<{ tache: ProjetTacheRecord }>('/taches', payload);
        setTaches((prev) => [res.data.tache, ...prev]);
        showToast('Tâche créée.', 'success');
      }
      setFormOpen(false);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible d’enregistrer la tâche.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMoveStatut = async (tache: ProjetTacheRecord, nextStatut: ProjetTacheStatut) => {
    if (tache.statut === nextStatut || !canMoveTask(tache)) return;
    const prevSnapshot = taches;
    setMovingId(tache.id);
    // Optimistic update
    setTaches((prev) =>
      prev.map((x) => (x.id === tache.id ? { ...x, statut: nextStatut } : x)),
    );
    try {
      const res = await api.patch<{ tache: ProjetTacheRecord }>(`/taches/${tache.id}/statut`, {
        statut: nextStatut,
      });
      setTaches((prev) => prev.map((x) => (x.id === tache.id ? res.data.tache : x)));
    } catch (err) {
      setTaches(prevSnapshot);
      showToast(extractApiError(err, 'Impossible de déplacer cette tâche.'), 'error');
    } finally {
      setMovingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/taches/${deleteTarget.id}`);
      setTaches((prev) => prev.filter((x) => x.id !== deleteTarget.id));
      showToast('Tâche supprimée.', 'success');
      setDeleteTarget(null);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer cette tâche.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, task: ProjetTacheRecord) => {
    if (!canMoveTask(task)) {
      e.preventDefault();
      return;
    }
    setDraggingId(task.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(task.id));
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDragOverCol(null);
  };

  const handleDropOnColumn = (e: React.DragEvent<HTMLDivElement>, colStatut: ProjetTacheStatut) => {
    e.preventDefault();
    setDragOverCol(null);
    const rawId = e.dataTransfer.getData('text/plain');
    const taskId = draggingId ?? (rawId ? Number(rawId) : null);
    setDraggingId(null);
    if (!taskId) return;
    const task = taches.find((x) => x.id === taskId);
    if (!task || task.statut === colStatut) return;
    void handleMoveStatut(task, colStatut);
  };

  const handleExportPDF = () => {
    exportToPDF({
      title: 'Gestion des Tâches',
      subtitle: `${filtered.length} tâche(s) • ${kpis.enRetard} en retard • ${kpis.tauxCompletion}% terminées`,
      filename: `taches-expert-digital-${today}`,
      columns: ['Titre', 'Employé assigné', 'Projet', 'Priorité', 'Statut', 'Échéance'],
      rows: filtered.map((t) => [
        t.titre,
        t.assigneeNom ?? 'Non assignée',
        t.projetNom ? `${t.projetCode ?? ''} ${t.projetNom}`.trim() : '—',
        t.priorite,
        t.statut,
        t.echeance ? formatDate(t.echeance, dateFormat) : '—',
      ]),
    });
  };

  const handleExportExcel = () => {
    exportToExcel({
      title: 'Tâches',
      filename: `taches-expert-digital-${today}`,
      columns: [
        'ID',
        'Titre',
        'Description',
        'Employé assigné',
        'Projet',
        'Client',
        'Priorité',
        'Statut',
        'Échéance',
      ],
      rows: filtered.map((t) => [
        t.id,
        t.titre,
        t.description ?? '',
        t.assigneeNom ?? '',
        t.projetNom ?? '',
        t.clientNom ?? '',
        t.priorite,
        t.statut,
        t.echeance ?? '',
      ]),
    });
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Total tâches
            </span>
            <ClipboardList className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {kpis.total}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {kpis.enCours} en cours / en revue
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Priorité haute / urgente
            </span>
            <AlertTriangle className={`w-4 h-4 ${kpis.urgentes > 0 ? 'text-amber-500' : 'text-slate-400'}`} />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {kpis.urgentes}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Tâches actives à traiter en priorité
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              En retard
            </span>
            <Calendar className={`w-4 h-4 ${kpis.enRetard > 0 ? 'text-[#EF4444]' : 'text-slate-400'}`} />
          </div>
          <p
            className={`mt-2 font-display text-2xl font-bold tabular-nums ${
              kpis.enRetard > 0 ? 'text-[#EF4444]' : 'text-[#111827] dark:text-white'
            }`}
          >
            {kpis.enRetard}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {kpis.enRetard > 0 ? 'Échéance dépassée' : 'Toutes les tâches sont à jour'}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Complétion
            </span>
            <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {kpis.tauxCompletion}%
          </p>
          <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#10B981] transition-all duration-300"
              style={{ width: `${kpis.tauxCompletion}%` }}
            />
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher une tâche..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
            />
          </div>

          <select
            value={filterAssignee}
            onChange={(e) => setFilterAssignee(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            aria-label="Filtrer par employé"
          >
            <option value="ALL">Tous les employés</option>
            <option value="NONE">Non assignées</option>
            {personnels.map((pe) => (
              <option key={pe.id} value={String(pe.id)}>
                {pe.prenom} {pe.nom}
              </option>
            ))}
          </select>

          <select
            value={filterProjet}
            onChange={(e) => setFilterProjet(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 max-w-[200px]"
            aria-label="Filtrer par projet"
          >
            <option value="ALL">Tous les projets</option>
            <option value="NONE">Sans projet</option>
            {projets.map((pr) => (
              <option key={pr.id} value={String(pr.id)}>
                {pr.codeProjet} — {pr.nom}
              </option>
            ))}
          </select>

          <select
            value={filterPriorite}
            onChange={(e) => setFilterPriorite(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            aria-label="Filtrer par priorité"
          >
            <option value="ALL">Toutes priorités</option>
            {PRIORITES.map((pr) => (
              <option key={pr} value={pr}>
                {pr}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setOnlyMine((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              onlyMine
                ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-950/40 text-[#2563EB]'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            Mes tâches
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                viewMode === 'kanban'
                  ? 'bg-white dark:bg-slate-700 text-[#2563EB] shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
              title="Vue Kanban"
            >
              <Columns3 className="w-3.5 h-3.5" />
              Kanban
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-700 text-[#2563EB] shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
              title="Vue Liste"
            >
              <List className="w-3.5 h-3.5" />
              Liste
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportPDF}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            PDF
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => openCreate('À faire')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nouvelle tâche
            </button>
          )}
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 flex flex-col items-center justify-center gap-3">
          <div className="w-7 h-7 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
          <p className="text-sm text-slate-500 dark:text-slate-400">Chargement des tâches...</p>
        </div>
      ) : viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {COLUMNS.map((col) => {
            const colTasks = groupedByColumn[col.id];
            const isOver = dragOverCol === col.id;
            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverCol !== col.id) setDragOverCol(col.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDragOverCol((prev) => (prev === col.id ? null : prev));
                  }
                }}
                onDrop={(e) => handleDropOnColumn(e, col.id)}
                className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-col min-h-[420px] transition-all ${
                  isOver ? `ring-2 ${col.dropRingClass}` : ''
                }`}
              >
                {/* Column header */}
                <div className={`h-1 w-full rounded-t-xl ${col.barClass}`} />
                <div className="px-3.5 py-3 flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${col.dotClass}`} />
                    <h3 className="text-sm font-semibold text-[#111827] dark:text-white">
                      {col.label}
                    </h3>
                  </div>
                  <span className={`text-xs font-semibold tabular-nums ${col.countClass}`}>
                    {colTasks.length}
                  </span>
                </div>

                {/* Column cards */}
                <div className="p-3 space-y-2.5 flex-1">
                  {colTasks.length === 0 ? (
                    <div className="h-28 rounded-lg border border-dashed border-slate-200 dark:border-slate-700/80 flex items-center justify-center px-3 text-center">
                      <p className="text-xs text-slate-400">
                        {isOver ? 'Déposer ici' : 'Aucune tâche'}
                      </p>
                    </div>
                  ) : (
                    colTasks.map((t) => {
                      const pStyle = prioriteStyle(t.priorite);
                      const late = isTaskOverdue(t, today);
                      const soon = isTaskDueSoon(t, today);
                      const movable = canMoveTask(t);
                      const avatarSrc = safeUrl(t.assigneePhotoUrl);
                      const isDragging = draggingId === t.id;
                      const isBusy = movingId === t.id;

                      return (
                        <div
                          key={t.id}
                          draggable={movable}
                          onDragStart={(e) => handleDragStart(e, t)}
                          onDragEnd={handleDragEnd}
                          className={`group rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 border-l-[3px] ${pStyle.border} p-3.5 space-y-2.5 shadow-sm hover:border-slate-300 dark:hover:border-slate-700 transition-all ${
                            movable ? 'cursor-grab active:cursor-grabbing' : ''
                          } ${isDragging ? 'opacity-40 scale-[0.98]' : ''} ${
                            isBusy ? 'opacity-70' : ''
                          }`}
                        >
                          {/* Top row: priority + actions */}
                          <div className="flex items-center justify-between gap-2">
                            <span className={`inline-flex items-center gap-1.5 text-[11px] ${pStyle.text}`}>
                              {movable && (
                                <GripVertical className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 -ml-1" />
                              )}
                              <span className={`w-1.5 h-1.5 rounded-full ${pStyle.dot}`} />
                              {t.priorite}
                            </span>
                            {canManage && (
                              <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                <button
                                  type="button"
                                  onClick={() => openEdit(t)}
                                  className="p-1 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  title="Modifier"
                                  aria-label="Modifier"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(t)}
                                  className="p-1 rounded text-slate-400 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                  title="Supprimer"
                                  aria-label="Supprimer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Title & description */}
                          <div>
                            <h4
                              className={`text-sm font-medium leading-snug ${
                                t.statut === 'Terminée'
                                  ? 'line-through text-slate-400'
                                  : 'text-[#111827] dark:text-white'
                              }`}
                            >
                              {t.titre}
                            </h4>
                            {t.description && (
                              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                                {t.description}
                              </p>
                            )}
                          </div>

                          {/* Project / Client link */}
                          {(t.projetNom || t.clientNom) && (
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              <FolderKanban className="w-3 h-3 shrink-0 text-[#2563EB]" />
                              <span className="truncate">
                                {t.projetNom ? t.projetNom : t.clientNom}
                              </span>
                            </div>
                          )}

                          {/* Assignee + Due date */}
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {t.assigneeNom ? (
                                <>
                                  <div className="w-6 h-6 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[10px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                                    {avatarSrc ? (
                                      <img
                                        src={avatarSrc}
                                        alt={t.assigneeNom}
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <span>{getInitials(t.assigneeNom)}</span>
                                    )}
                                  </div>
                                  <span className="text-xs text-slate-700 dark:text-slate-300 truncate">
                                    {t.assigneeNom}
                                  </span>
                                </>
                              ) : (
                                <span className="text-[11px] text-slate-400 italic">Non assignée</span>
                              )}
                            </div>

                            {t.echeance && (
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] tabular-nums shrink-0 ${
                                  late
                                    ? 'text-[#EF4444] font-semibold'
                                    : soon
                                    ? 'text-amber-600 dark:text-amber-400 font-medium'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                <Calendar className="w-3 h-3" />
                                {formatDate(t.echeance, dateFormat)}
                              </span>
                            )}
                          </div>

                          {/* Accessible quick move dropdown for touch/keyboard */}
                          {movable && (
                            <select
                              value={t.statut}
                              disabled={isBusy}
                              onChange={(e) =>
                                void handleMoveStatut(t, e.target.value as ProjetTacheStatut)
                              }
                              className="w-full px-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-[#2563EB]/40"
                              aria-label="Déplacer vers une colonne"
                            >
                              {STATUTS.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Column footer quick add */}
                {canManage && (
                  <div className="p-2.5 pt-0">
                    <button
                      type="button"
                      onClick={() => openCreate(col.id)}
                      className="w-full py-2 rounded-lg text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-[#2563EB] hover:bg-white dark:hover:bg-slate-800 border border-transparent hover:border-slate-200 dark:hover:border-slate-700 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Ajouter
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center">
          <ClipboardList className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            Aucune tâche trouvée
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Ajustez vos filtres ou créez une nouvelle tâche pour l’équipe.
          </p>
        </div>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tâche</th>
                  <th className="px-4 py-3 font-semibold">Employé assigné</th>
                  <th className="px-4 py-3 font-semibold">Projet / Client</th>
                  <th className="px-4 py-3 font-semibold">Priorité</th>
                  <th className="px-4 py-3 font-semibold">Échéance</th>
                  <th className="px-4 py-3 font-semibold">Statut</th>
                  {canManage && <th className="px-4 py-3 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginated.map((t) => {
                  const pStyle = prioriteStyle(t.priorite);
                  const late = isTaskOverdue(t, today);
                  const movable = canMoveTask(t);
                  const avatarSrc = safeUrl(t.assigneePhotoUrl);
                  return (
                    <tr
                      key={t.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3 max-w-xs">
                        <p
                          className={`font-medium ${
                            t.statut === 'Terminée'
                              ? 'line-through text-slate-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {t.titre}
                        </p>
                        {t.description && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {t.description}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {t.assigneeNom ? (
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[10px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                              {avatarSrc ? (
                                <img
                                  src={avatarSrc}
                                  alt={t.assigneeNom}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span>{getInitials(t.assigneeNom)}</span>
                              )}
                            </div>
                            <span className="text-sm text-slate-700 dark:text-slate-200">
                              {t.assigneeNom}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Non assignée</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                        {t.projetNom ? (
                          <div>
                            <p className="font-medium text-slate-800 dark:text-slate-200">{t.projetNom}</p>
                            {t.clientNom && <p className="text-slate-400">{t.clientNom}</p>}
                          </div>
                        ) : t.clientNom ? (
                          <span>{t.clientNom}</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1.5 text-xs ${pStyle.text}`}>
                          <span className={`w-2 h-2 rounded-full ${pStyle.dot}`} />
                          {t.priorite}
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-xs">
                        {t.echeance ? (
                          <span className={late ? 'text-[#EF4444] font-semibold' : 'text-slate-700 dark:text-slate-300'}>
                            {formatDate(t.echeance, dateFormat)}
                            {late ? ' (retard)' : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {movable ? (
                          <select
                            value={t.statut}
                            disabled={movingId === t.id}
                            onChange={(e) =>
                              void handleMoveStatut(t, e.target.value as ProjetTacheStatut)
                            }
                            className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                            aria-label="Statut de la tâche"
                          >
                            {STATUTS.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-xs text-slate-500 dark:text-slate-400">{t.statut}</span>
                        )}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(t)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              aria-label="Modifier"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(t)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              aria-label="Supprimer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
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

      {/* Create / Edit Task Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-xl max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h2 className="font-display text-lg font-bold text-[#111827] dark:text-white">
                  {editing ? 'Modifier la tâche' : 'Nouvelle tâche'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Attribuez un employé, une priorité, une échéance et un statut Kanban.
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

            <form onSubmit={handleSave} className="overflow-y-auto p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Titre de la tâche *
                </label>
                <input
                  type="text"
                  required
                  value={form.titre}
                  onChange={(e) => setForm((f) => ({ ...f, titre: e.target.value }))}
                  placeholder="Ex. Finaliser la maquette de la page d'accueil"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description / Consignes
                </label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="Détails, livrables attendus, liens utiles..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Employé assigné
                  </label>
                  <select
                    value={form.assigneeId}
                    onChange={(e) => setForm((f) => ({ ...f, assigneeId: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="">Non assignée</option>
                    {personnels.map((pe) => (
                      <option key={pe.id} value={String(pe.id)}>
                        {pe.prenom} {pe.nom} — {pe.poste}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Échéance
                  </label>
                  <input
                    type="date"
                    value={form.echeance}
                    onChange={(e) => setForm((f) => ({ ...f, echeance: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Priorité
                  </label>
                  <select
                    value={form.priorite}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, priorite: e.target.value as ProjetTachePriorite }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    {PRIORITES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Statut (Colonne Kanban)
                  </label>
                  <select
                    value={form.statut}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, statut: e.target.value as ProjetTacheStatut }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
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
                    Projet associé (optionnel)
                  </label>
                  <select
                    value={form.projetId}
                    onChange={(e) => {
                      const nextPid = e.target.value;
                      const matched = projets.find((p) => String(p.id) === nextPid);
                      setForm((f) => ({
                        ...f,
                        projetId: nextPid,
                        clientId: matched?.clientId ? String(matched.clientId) : f.clientId,
                      }));
                    }}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="">Tâche indépendante</option>
                    {projets.map((pr) => (
                      <option key={pr.id} value={String(pr.id)}>
                        {pr.codeProjet} — {pr.nom}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Client associé (optionnel)
                  </label>
                  <select
                    value={form.clientId}
                    onChange={(e) => setForm((f) => ({ ...f, clientId: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="">Aucun client</option>
                    {clients.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.nomComplet}
                      </option>
                    ))}
                  </select>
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
                  {saving ? 'Enregistrement...' : editing ? 'Mettre à jour' : 'Créer la tâche'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer cette tâche ?"
        description={
          deleteTarget
            ? `La tâche « ${deleteTarget.titre} » sera définitivement supprimée.`
            : ''
        }
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
