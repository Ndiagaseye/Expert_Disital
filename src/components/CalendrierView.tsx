import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Clock,
  MapPin,
  User,
  Briefcase,
  Pencil,
  Trash2,
  X,
  Check,
  Search,
  Calendar as CalendarIcon,
  ExternalLink,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type {
  ClientRecord,
  EvenementPriorite,
  EvenementRecord,
  EvenementStatut,
  EvenementType,
  PersonnelRecord,
} from '../shared/types.ts';
import { formatDate, safeUrl, todayISO } from '../lib/format.ts';
import { StatusLabel } from './ui/StatusText.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface CalendrierViewProps {
  evenements: EvenementRecord[];
  clients: ClientRecord[];
  personnels: PersonnelRecord[];
  canManage: boolean;
  dateFormat: string;
  includeDeadlines: boolean;
  onToggleDeadlines: (val: boolean) => void;
  onRefresh: () => Promise<void>;
}

type ViewMode = 'month' | 'week' | 'agenda';

interface EventFormState {
  titre: string;
  type: EvenementType;
  dateEvenement: string;
  heureDebut: string;
  heureFin: string;
  journeeEntiere: boolean;
  lieu: string;
  description: string;
  clientId: string;
  personnelId: string;
  priorite: EvenementPriorite;
  statut: EvenementStatut;
}

const WEEKDAYS_FR = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const MONTHS_FR = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseISO(str: string): Date {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function startOfWeekMonday(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function eventAccentClasses(ev: EvenementRecord): string {
  if (ev.statut === 'Terminé') {
    return 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/60';
  }
  if (ev.statut === 'Annulé') {
    return 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 line-through border-slate-200 dark:border-slate-700';
  }
  if (ev.type === 'Échéance') {
    return 'bg-red-50 dark:bg-red-950/40 text-[#EF4444] dark:text-red-300 border-red-200 dark:border-red-900/60';
  }
  if (ev.type === 'Réunion') {
    return 'bg-slate-900 dark:bg-slate-700 text-white border-slate-800 dark:border-slate-600';
  }
  return 'bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300 border-blue-200 dark:border-blue-900/60';
}

function eventTypeColorDot(type: EvenementType): string {
  if (type === 'Échéance') return 'bg-[#EF4444]';
  if (type === 'Réunion') return 'bg-[#111827] dark:bg-slate-200';
  return 'bg-[#2563EB]';
}

const EMPTY_FORM = (defaultDate: string): EventFormState => ({
  titre: '',
  type: 'Rendez-vous',
  dateEvenement: defaultDate,
  heureDebut: '09:00',
  heureFin: '10:00',
  journeeEntiere: false,
  lieu: '',
  description: '',
  clientId: '',
  personnelId: '',
  priorite: 'Normale',
  statut: 'Planifié',
});

export function CalendrierView({
  evenements,
  clients,
  personnels,
  canManage,
  dateFormat,
  includeDeadlines,
  onToggleDeadlines,
  onRefresh,
}: CalendrierViewProps) {
  const { showToast } = useToast();
  const todayStr = todayISO();
  const [viewMode, setViewMode] = useState<ViewMode>('month');
  const [cursorDate, setCursorDate] = useState<Date>(() => new Date());
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  const [typeFilter, setTypeFilter] = useState<'all' | EvenementType>('all');
  const [query, setQuery] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<EvenementRecord | null>(null);
  const [form, setForm] = useState<EventFormState>(() => EMPTY_FORM(todayStr));
  const [submitting, setSubmitting] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<EvenementRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [dragEventId, setDragEventId] = useState<number | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);

  const filteredEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return evenements
      .filter((ev) => {
        if (typeFilter !== 'all' && ev.type !== typeFilter) return false;
        if (q) {
          const hay = `${ev.titre} ${ev.lieu ?? ''} ${ev.clientNom ?? ''} ${ev.personnelNom ?? ''} ${ev.description ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmp = a.dateEvenement.localeCompare(b.dateEvenement);
        if (cmp !== 0) return cmp;
        return (a.heureDebut ?? '00:00').localeCompare(b.heureDebut ?? '00:00');
      });
  }, [evenements, typeFilter, query]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, EvenementRecord[]>();
    for (const ev of filteredEvents) {
      const list = map.get(ev.dateEvenement) ?? [];
      list.push(ev);
      map.set(ev.dateEvenement, list);
    }
    return map;
  }, [filteredEvents]);

  const selectedDayEvents = useMemo(
    () => eventsByDate.get(selectedDate) ?? [],
    [eventsByDate, selectedDate],
  );

  // Upcoming 14 days deadlines & meetings
  const upcomingEvents = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const limit = new Date(now);
    limit.setDate(limit.getDate() + 14);
    const startISO = toISO(now);
    const endISO = toISO(limit);
    return filteredEvents
      .filter((ev) => ev.dateEvenement >= startISO && ev.dateEvenement <= endISO && ev.statut !== 'Annulé' && ev.statut !== 'Terminé')
      .slice(0, 6);
  }, [filteredEvents]);

  // Month grid (6 weeks x 7 days or exact weeks needed)
  const monthDays = useMemo(() => {
    const first = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
    const gridStart = startOfWeekMonday(first);
    const last = new Date(cursorDate.getFullYear(), cursorDate.getMonth() + 1, 0);
    const totalDays = Math.ceil(((first.getDay() === 0 ? 6 : first.getDay() - 1) + last.getDate()) / 7) * 7;

    const days: { date: Date; iso: string; inMonth: boolean }[] = [];
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      days.push({
        date: d,
        iso: toISO(d),
        inMonth: d.getMonth() === cursorDate.getMonth(),
      });
    }
    return days;
  }, [cursorDate]);

  // Week grid (7 days)
  const weekDays = useMemo(() => {
    const start = startOfWeekMonday(cursorDate);
    return Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return { date: d, iso: toISO(d) };
    });
  }, [cursorDate]);

  const headerTitle = useMemo(() => {
    if (viewMode === 'week') {
      const first = weekDays[0].date;
      const last = weekDays[6].date;
      if (first.getMonth() === last.getMonth()) {
        return `${first.getDate()}–${last.getDate()} ${MONTHS_FR[first.getMonth()]} ${first.getFullYear()}`;
      }
      return `${first.getDate()} ${MONTHS_FR[first.getMonth()].slice(0, 3)}. – ${last.getDate()} ${MONTHS_FR[last.getMonth()].slice(0, 3)}. ${last.getFullYear()}`;
    }
    return `${MONTHS_FR[cursorDate.getMonth()]} ${cursorDate.getFullYear()}`;
  }, [viewMode, cursorDate, weekDays]);

  const navigate = (dir: -1 | 1) => {
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'week') {
        next.setDate(next.getDate() + dir * 7);
      } else {
        next.setMonth(next.getMonth() + dir);
      }
      return next;
    });
  };

  const goToday = () => {
    const now = new Date();
    setCursorDate(now);
    setSelectedDate(toISO(now));
  };

  const openCreateModal = (dateIso?: string) => {
    setEditingEvent(null);
    setForm(EMPTY_FORM(dateIso ?? selectedDate));
    setModalOpen(true);
  };

  const openEditModal = (ev: EvenementRecord) => {
    if (ev.source && ev.source !== 'evenement') return;
    setEditingEvent(ev);
    setForm({
      titre: ev.titre,
      type: ev.type,
      dateEvenement: ev.dateEvenement,
      heureDebut: ev.heureDebut ?? '09:00',
      heureFin: ev.heureFin ?? '10:00',
      journeeEntiere: ev.journeeEntiere,
      lieu: ev.lieu ?? '',
      description: ev.description ?? '',
      clientId: ev.clientId ? String(ev.clientId) : '',
      personnelId: ev.personnelId ? String(ev.personnelId) : '',
      priorite: ev.priorite,
      statut: ev.statut,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSubmitting(true);
    try {
      const payload = {
        titre: form.titre,
        type: form.type,
        dateEvenement: form.dateEvenement,
        heureDebut: form.journeeEntiere ? null : form.heureDebut || null,
        heureFin: form.journeeEntiere ? null : form.heureFin || null,
        journeeEntiere: form.journeeEntiere,
        lieu: form.lieu || null,
        description: form.description || null,
        clientId: form.clientId ? Number(form.clientId) : null,
        personnelId: form.personnelId ? Number(form.personnelId) : null,
        priorite: form.priorite,
        statut: form.statut,
      };
      if (editingEvent) {
        await api.put(`/evenements/${editingEvent.id}`, payload);
        showToast('Événement mis à jour.', 'success');
      } else {
        await api.post('/evenements', payload);
        showToast(`${form.type} ajouté(e) au calendrier.`, 'success');
      }
      setSelectedDate(form.dateEvenement);
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’enregistrement.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickStatus = async (ev: EvenementRecord, nextStatut: EvenementStatut) => {
    if (!canManage || (ev.source && ev.source !== 'evenement')) return;
    try {
      await api.put(`/evenements/${ev.id}`, {
        titre: ev.titre,
        type: ev.type,
        dateEvenement: ev.dateEvenement,
        heureDebut: ev.heureDebut,
        heureFin: ev.heureFin,
        journeeEntiere: ev.journeeEntiere,
        lieu: ev.lieu,
        description: ev.description,
        clientId: ev.clientId,
        personnelId: ev.personnelId,
        priorite: ev.priorite,
        statut: nextStatut,
      });
      showToast(`Statut mis à jour : ${nextStatut}.`, 'success');
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de modifier le statut.'), 'error');
    }
  };

  const handleDropOnDate = async (targetIso: string) => {
    setDragOverDate(null);
    if (!canManage || dragEventId === null) return;
    const ev = evenements.find((item) => item.id === dragEventId);
    setDragEventId(null);
    if (!ev || ev.dateEvenement === targetIso || (ev.source && ev.source !== 'evenement')) return;

    try {
      await api.put(`/evenements/${ev.id}`, {
        titre: ev.titre,
        type: ev.type,
        dateEvenement: targetIso,
        heureDebut: ev.heureDebut,
        heureFin: ev.heureFin,
        journeeEntiere: ev.journeeEntiere,
        lieu: ev.lieu,
        description: ev.description,
        clientId: ev.clientId,
        personnelId: ev.personnelId,
        priorite: ev.priorite,
        statut: ev.statut,
      });
      setSelectedDate(targetIso);
      showToast(`« ${ev.titre} » déplacé au ${formatDate(targetIso, dateFormat)}.`, 'success');
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de reprogrammer l’événement.'), 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/evenements/${deleteTarget.id}`);
      showToast('Événement supprimé du calendrier.', 'success');
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer l’événement.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const countsByType = useMemo(() => {
    const rdv = evenements.filter((e) => e.type === 'Rendez-vous' && e.statut !== 'Annulé').length;
    const reunions = evenements.filter((e) => e.type === 'Réunion' && e.statut !== 'Annulé').length;
    const echeances = evenements.filter((e) => e.type === 'Échéance' && e.statut !== 'Annulé').length;
    return { rdv, reunions, echeances };
  }, [evenements]);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Compact Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Rendez-vous</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
              {countsByType.rdv}
            </p>
          </div>
          <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" aria-hidden="true" />
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Réunions</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
              {countsByType.reunions}
            </p>
          </div>
          <span className="w-2.5 h-2.5 rounded-full bg-[#111827] dark:bg-slate-200" aria-hidden="true" />
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Échéances actives</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
              {countsByType.echeances}
            </p>
          </div>
          <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444]" aria-hidden="true" />
        </div>
      </div>

      {/* Controls Bar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="p-2 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                aria-label="Période précédente"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={goToday}
                className="px-3 py-2 text-xs font-medium border-x border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
              >
                Aujourd'hui
              </button>
              <button
                type="button"
                onClick={() => navigate(1)}
                className="p-2 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                aria-label="Période suivante"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <h2 className="font-display text-lg font-bold text-[#111827] dark:text-white ml-2 whitespace-nowrap">
              {headerTitle}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              {([
                { id: 'month', label: 'Mois' },
                { id: 'week', label: 'Semaine' },
                { id: 'agenda', label: 'Agenda' },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    viewMode === m.id
                      ? 'bg-white dark:bg-slate-900 text-[#111827] dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {canManage && (
              <button
                type="button"
                onClick={() => openCreateModal(selectedDate)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Nouvel événement
              </button>
            )}
          </div>
        </div>

        {/* Filters Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'Rendez-vous', 'Réunion', 'Échéance'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  typeFilter === t
                    ? 'bg-[#111827] dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t === 'all' ? 'Tous les types' : t}
              </button>
            ))}

            <label className="ml-2 inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeDeadlines}
                onChange={(e) => onToggleDeadlines(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
              />
              Synchroniser les échéances clients & prestations
            </label>
          </div>

          <div className="relative w-full md:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un événement..."
              className={`${inputClass} pl-9 py-1.5 text-xs`}
            />
          </div>
        </div>
      </div>

      {/* Main Split: Calendar + Selected Day Side Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {viewMode === 'month' && (
            <div>
              <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                {WEEKDAYS_FR.map((d) => (
                  <div
                    key={d}
                    className="py-2.5 text-center text-xs font-medium text-slate-500 dark:text-slate-400"
                  >
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 divide-x divide-y divide-slate-100 dark:divide-slate-800">
                {monthDays.map((cell) => {
                  const dayEvents = eventsByDate.get(cell.iso) ?? [];
                  const isToday = cell.iso === todayStr;
                  const isSelected = cell.iso === selectedDate;
                  const isDropTarget = dragOverDate === cell.iso;

                  return (
                    <div
                      key={cell.iso}
                      onClick={() => setSelectedDate(cell.iso)}
                      onDoubleClick={() => canManage && openCreateModal(cell.iso)}
                      onDragOver={(e) => {
                        if (!canManage) return;
                        e.preventDefault();
                        if (dragOverDate !== cell.iso) setDragOverDate(cell.iso);
                      }}
                      onDragLeave={() => {
                        if (dragOverDate === cell.iso) setDragOverDate(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOnDate(cell.iso);
                      }}
                      className={`min-h-[104px] p-1.5 sm:p-2 transition-colors cursor-pointer ${
                        !cell.inMonth
                          ? 'bg-slate-50/60 dark:bg-slate-900/50 text-slate-400 dark:text-slate-600'
                          : isSelected
                            ? 'bg-blue-50/60 dark:bg-blue-950/25'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/35'
                      } ${isDropTarget ? 'ring-2 ring-inset ring-[#2563EB]' : ''}`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span
                          className={`inline-flex items-center justify-center w-6 h-6 text-xs font-medium rounded-full tabular-nums ${
                            isToday
                              ? 'bg-[#2563EB] text-white'
                              : isSelected
                                ? 'text-[#2563EB] font-semibold'
                                : ''
                          }`}
                        >
                          {cell.date.getDate()}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {dayEvents.slice(0, 3).map((ev) => {
                          const editable = !ev.source || ev.source === 'evenement';
                          return (
                            <div
                              key={`${ev.source ?? 'ev'}-${ev.id}`}
                              draggable={canManage && editable}
                              onDragStart={(e) => {
                                if (!canManage || !editable) return;
                                setDragEventId(ev.id);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedDate(cell.iso);
                                if (canManage && editable) openEditModal(ev);
                              }}
                              title={`${ev.type} : ${ev.titre}`}
                              className={`px-1.5 py-0.5 rounded border text-[11px] font-medium truncate transition-opacity ${eventAccentClasses(ev)} ${
                                canManage && editable ? 'cursor-grab active:cursor-grabbing hover:opacity-85' : ''
                              }`}
                            >
                              {!ev.journeeEntiere && ev.heureDebut ? (
                                <span className="font-mono text-[10px] mr-1 opacity-80">
                                  {ev.heureDebut}
                                </span>
                              ) : null}
                              {ev.titre}
                            </div>
                          );
                        })}
                        {dayEvents.length > 3 && (
                          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 pl-1 tabular-nums">
                            +{dayEvents.length - 3} autre(s)
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {canManage && (
                <p className="px-4 py-2.5 text-[11px] text-slate-400 dark:text-slate-500 border-t border-slate-100 dark:border-slate-800">
                  Astuce : double-cliquez sur une date pour créer un événement, ou glissez-déposez un événement pour le reprogrammer.
                </p>
              )}
            </div>
          )}

          {viewMode === 'week' && (
            <div className="grid grid-cols-1 sm:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-slate-800">
              {weekDays.map((wd, idx) => {
                const dayEvents = eventsByDate.get(wd.iso) ?? [];
                const isToday = wd.iso === todayStr;
                const isSelected = wd.iso === selectedDate;
                return (
                  <div
                    key={wd.iso}
                    onClick={() => setSelectedDate(wd.iso)}
                    className={`min-h-[320px] flex flex-col cursor-pointer ${
                      isSelected ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                    }`}
                  >
                    <div className="p-3 border-b border-slate-100 dark:border-slate-800 text-center">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {WEEKDAYS_FR[idx]}
                      </p>
                      <span
                        className={`mt-1 inline-flex items-center justify-center w-7 h-7 text-xs font-semibold rounded-full tabular-nums ${
                          isToday
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#111827] dark:text-white'
                        }`}
                      >
                        {wd.date.getDate()}
                      </span>
                    </div>
                    <div className="p-2 space-y-2 flex-1">
                      {dayEvents.map((ev) => {
                        const editable = !ev.source || ev.source === 'evenement';
                        return (
                          <button
                            key={`${ev.source ?? 'ev'}-${ev.id}`}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedDate(wd.iso);
                              if (canManage && editable) openEditModal(ev);
                            }}
                            className={`w-full text-left p-2 rounded-lg border text-xs transition-opacity hover:opacity-90 cursor-pointer ${eventAccentClasses(ev)}`}
                          >
                            <p className="font-semibold line-clamp-2">{ev.titre}</p>
                            <p className="mt-1 text-[10px] opacity-80 font-mono tabular-nums">
                              {ev.journeeEntiere ? 'Journée' : ev.heureDebut ?? '—'}
                            </p>
                          </button>
                        );
                      })}
                      {canManage && dayEvents.length === 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCreateModal(wd.iso);
                          }}
                          className="w-full py-3 rounded-lg border border-dashed border-slate-200 dark:border-slate-700 text-[11px] text-slate-400 hover:text-[#2563EB] hover:border-[#2563EB]/40 transition-colors cursor-pointer"
                        >
                          + Ajouter
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {viewMode === 'agenda' && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Date & Heure</th>
                    <th className="px-4 py-3 whitespace-nowrap">Titre</th>
                    <th className="px-4 py-3 whitespace-nowrap">Type</th>
                    <th className="px-4 py-3 whitespace-nowrap">Client / Responsable</th>
                    <th className="px-4 py-3 whitespace-nowrap">Statut</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredEvents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-500">
                        Aucun rendez-vous, réunion ou échéance trouvé.
                      </td>
                    </tr>
                  ) : (
                    filteredEvents.map((ev) => {
                      const editable = !ev.source || ev.source === 'evenement';
                      return (
                        <tr
                          key={`${ev.source ?? 'ev'}-${ev.id}`}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {formatDate(ev.dateEvenement, dateFormat)}
                            {!ev.journeeEntiere && ev.heureDebut ? ` · ${ev.heureDebut}` : ''}
                          </td>
                          <td className="px-4 py-3 font-medium text-[#111827] dark:text-white">
                            {ev.titre}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-xs">
                            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                              <span className={`w-2 h-2 rounded-full ${eventTypeColorDot(ev.type)}`} />
                              {ev.type}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {[ev.clientNom, ev.personnelNom].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusLabel status={ev.statut} />
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {canManage && editable ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleQuickStatus(ev, 'Terminé')}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                                  title="Marquer terminé"
                                >
                                  <Check className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(ev)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                  title="Modifier"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(ev)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                  title="Supprimer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {ev.source === 'contrat' ? 'Contrat' : ev.source === 'prestation' ? 'Prestation' : '—'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Side Panel: Selected Day + Upcoming Deadlines */}
        <div className="xl:col-span-4 space-y-5">
          {/* Selected day */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Journée sélectionnée</p>
                <h3 className="font-display text-base font-bold text-[#111827] dark:text-white capitalize">
                  {new Intl.DateTimeFormat('fr-FR', {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                  }).format(parseISO(selectedDate))}
                </h3>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => openCreateModal(selectedDate)}
                  className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-[#2563EB] hover:bg-blue-100 dark:hover:bg-blue-950/70 transition-colors cursor-pointer"
                  title="Ajouter ce jour"
                  aria-label="Ajouter un événement ce jour"
                >
                  <Plus className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="mt-4 space-y-3">
              {selectedDayEvents.length === 0 ? (
                <div className="py-6 text-center">
                  <CalendarIcon className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Aucun événement prévu ce jour.
                  </p>
                </div>
              ) : (
                selectedDayEvents.map((ev) => {
                  const editable = !ev.source || ev.source === 'evenement';
                  const link = ev.lieu && /^https?:\/\//i.test(ev.lieu) ? safeUrl(ev.lieu) : undefined;
                  return (
                    <div
                      key={`${ev.source ?? 'ev'}-${ev.id}`}
                      className="pb-3 border-b last:border-b-0 last:pb-0 border-slate-100 dark:border-slate-800 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            <span className={`w-2 h-2 rounded-full ${eventTypeColorDot(ev.type)}`} />
                            <span>{ev.type}</span>
                            {ev.priorite === 'Haute' && (
                              <span className="text-[#EF4444]">· Priorité haute</span>
                            )}
                          </div>
                          <p className="font-semibold text-sm text-[#111827] dark:text-white mt-0.5">
                            {ev.titre}
                          </p>
                        </div>
                        <StatusLabel status={ev.statut} />
                      </div>

                      <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
                        <p className="flex items-center gap-1.5 tabular-nums">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          {ev.journeeEntiere
                            ? 'Toute la journée'
                            : `${ev.heureDebut ?? '—'}${ev.heureFin ? ` – ${ev.heureFin}` : ''}`}
                        </p>
                        {ev.lieu && (
                          <p className="flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            {link ? (
                              <a
                                href={link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#2563EB] hover:underline inline-flex items-center gap-1 truncate"
                              >
                                Lien réunion
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <span className="truncate">{ev.lieu}</span>
                            )}
                          </p>
                        )}
                        {ev.clientNom && (
                          <p className="flex items-center gap-1.5">
                            <Briefcase className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{ev.clientNom}</span>
                          </p>
                        )}
                        {ev.personnelNom && (
                          <p className="flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{ev.personnelNom}</span>
                          </p>
                        )}
                        {ev.description && (
                          <p className="text-slate-600 dark:text-slate-400 pt-1 leading-relaxed">
                            {ev.description}
                          </p>
                        )}
                      </div>

                      {canManage && editable && (
                        <div className="pt-2 flex flex-wrap items-center gap-2">
                          {ev.statut !== 'Terminé' && (
                            <button
                              type="button"
                              onClick={() => handleQuickStatus(ev, 'Terminé')}
                              className="text-[11px] font-medium text-[#10B981] hover:underline cursor-pointer"
                            >
                              Marquer terminé
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(ev)}
                            className="text-[11px] font-medium text-[#2563EB] hover:underline cursor-pointer"
                          >
                            Modifier
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(ev)}
                            className="text-[11px] font-medium text-[#EF4444] hover:underline cursor-pointer"
                          >
                            Supprimer
                          </button>
                        </div>
                      )}
                      {!editable && (
                        <p className="pt-1 text-[11px] text-slate-400 italic">
                          Échéance synchronisée automatiquement depuis le module Clients.
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Upcoming 14 days */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white pb-3 border-b border-slate-100 dark:border-slate-800">
              Prochaines échéances (14 jours)
            </h3>
            <div className="mt-3 space-y-2.5">
              {upcomingEvents.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                  Aucune échéance imminente sur les 14 prochains jours.
                </p>
              ) : (
                upcomingEvents.map((ev) => (
                  <button
                    key={`${ev.source ?? 'ev'}-${ev.id}`}
                    type="button"
                    onClick={() => {
                      setSelectedDate(ev.dateEvenement);
                      setCursorDate(parseISO(ev.dateEvenement));
                    }}
                    className="w-full text-left flex items-start gap-2.5 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-2 -mx-2 transition-colors cursor-pointer"
                  >
                    <span
                      className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${eventTypeColorDot(ev.type)}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[#111827] dark:text-white truncate">
                        {ev.titre}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {formatDate(ev.dateEvenement, dateFormat)}
                        {!ev.journeeEntiere && ev.heureDebut ? ` · ${ev.heureDebut}` : ''}
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Add / Edit Event Modal */}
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
                {editingEvent ? 'Modifier l’événement' : 'Nouvel événement'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className={labelClass}>Titre *</label>
                <input
                  type="text"
                  required
                  value={form.titre}
                  onChange={(e) => setForm((f) => ({ ...f, titre: e.target.value }))}
                  placeholder="Ex. Réunion de lancement site vitrine"
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelClass}>Type *</label>
                  <select
                    value={form.type}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, type: e.target.value as EvenementType }))
                    }
                    className={inputClass}
                  >
                    <option value="Rendez-vous">Rendez-vous</option>
                    <option value="Réunion">Réunion</option>
                    <option value="Échéance">Échéance</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Priorité</label>
                  <select
                    value={form.priorite}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, priorite: e.target.value as EvenementPriorite }))
                    }
                    className={inputClass}
                  >
                    <option value="Basse">Basse</option>
                    <option value="Normale">Normale</option>
                    <option value="Haute">Haute</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Statut</label>
                  <select
                    value={form.statut}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, statut: e.target.value as EvenementStatut }))
                    }
                    className={inputClass}
                  >
                    <option value="Planifié">Planifié</option>
                    <option value="Confirmé">Confirmé</option>
                    <option value="Terminé">Terminé</option>
                    <option value="Annulé">Annulé</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelClass}>Date *</label>
                  <input
                    type="date"
                    required
                    value={form.dateEvenement}
                    onChange={(e) => setForm((f) => ({ ...f, dateEvenement: e.target.value }))}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Heure début</label>
                  <input
                    type="time"
                    disabled={form.journeeEntiere}
                    value={form.heureDebut}
                    onChange={(e) => setForm((f) => ({ ...f, heureDebut: e.target.value }))}
                    className={`${inputClass} disabled:opacity-50`}
                  />
                </div>
                <div>
                  <label className={labelClass}>Heure fin</label>
                  <input
                    type="time"
                    disabled={form.journeeEntiere}
                    value={form.heureFin}
                    onChange={(e) => setForm((f) => ({ ...f, heureFin: e.target.value }))}
                    className={`${inputClass} disabled:opacity-50`}
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.journeeEntiere}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, journeeEntiere: e.target.checked }))
                  }
                  className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                />
                Événement sur toute la journée
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Client associé</label>
                  <select
                    value={form.clientId}
                    onChange={(e) => setForm((f) => ({ ...f, clientId: e.target.value }))}
                    className={inputClass}
                  >
                    <option value="">Aucun client</option>
                    {clients.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.codeClient} – {c.nomComplet}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Membre responsable</label>
                  <select
                    value={form.personnelId}
                    onChange={(e) => setForm((f) => ({ ...f, personnelId: e.target.value }))}
                    className={inputClass}
                  >
                    <option value="">Non assigné</option>
                    {personnels.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.prenom} {p.nom} ({p.poste})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className={labelClass}>Lieu ou lien de visioconférence</label>
                <input
                  type="text"
                  value={form.lieu}
                  onChange={(e) => setForm((f) => ({ ...f, lieu: e.target.value }))}
                  placeholder="Salle de réunion, adresse ou lien https://..."
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass}>Description / Ordre du jour</label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="Points à aborder, livrables attendus ou remarques"
                  className={inputClass}
                />
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-between gap-3">
              <div>
                {editingEvent && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = editingEvent;
                      setModalOpen(false);
                      setDeleteTarget(target);
                    }}
                    className="px-3 py-2 text-xs font-medium rounded-lg text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                  >
                    Supprimer
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white disabled:opacity-60 cursor-pointer"
                >
                  {submitting
                    ? 'Enregistrement...'
                    : editingEvent
                      ? 'Mettre à jour'
                      : 'Enregistrer'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer cet événement ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement « ${deleteTarget.titre} » du calendrier.`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
