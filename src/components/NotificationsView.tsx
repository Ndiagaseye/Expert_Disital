import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarClock,
  Check,
  CheckCheck,
  CheckSquare,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { formatDateTime } from '../lib/format.ts';
import type { NavSection, NotificationCategorie, NotificationRecord } from '../shared/types.ts';

interface NotificationsViewProps {
  notifications: NotificationRecord[];
  notificationsEnabled: boolean;
  syncing: boolean;
  onSync: () => Promise<void>;
  onMarkRead: (id: number) => void;
  onMarkAllRead: (categorie?: NotificationCategorie) => void;
  onDelete: (id: number) => void;
  onClearRead: () => void;
  onNavigate: (section: NavSection) => void;
}

type FilterTab = 'ALL' | 'UNREAD' | 'client' | 'echeance' | 'tache' | 'facture';

function categoryMeta(cat?: NotificationCategorie): {
  label: string;
  icon: typeof Bell;
  accent: string;
} {
  switch (cat) {
    case 'client':
      return { label: 'Client', icon: UserPlus, accent: 'text-[#10B981] bg-emerald-50 dark:bg-emerald-950/40' };
    case 'echeance':
      return { label: 'Échéance', icon: CalendarClock, accent: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40' };
    case 'tache':
      return { label: 'Tâche', icon: CheckSquare, accent: 'text-[#2563EB] dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40' };
    case 'facture':
      return { label: 'Facture', icon: Receipt, accent: 'text-[#EF4444] dark:text-red-400 bg-red-50 dark:bg-red-950/40' };
    default:
      return { label: 'Système', icon: Bell, accent: 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800' };
  }
}

function severityDot(type: NotificationRecord['type']): string {
  switch (type) {
    case 'danger':
      return 'bg-[#EF4444]';
    case 'warning':
      return 'bg-amber-500';
    case 'success':
      return 'bg-[#10B981]';
    default:
      return 'bg-[#2563EB]';
  }
}

export function NotificationsView({
  notifications,
  notificationsEnabled,
  syncing,
  onSync,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onClearRead,
  onNavigate,
}: NotificationsViewProps) {
  const [tab, setTab] = useState<FilterTab>('ALL');
  const [search, setSearch] = useState('');

  const counts = useMemo(() => {
    const unread = notifications.filter((n) => !n.isRead).length;
    const read = notifications.length - unread;
    const client = notifications.filter((n) => n.categorie === 'client').length;
    const echeance = notifications.filter((n) => n.categorie === 'echeance').length;
    const tache = notifications.filter((n) => n.categorie === 'tache').length;
    const facture = notifications.filter((n) => n.categorie === 'facture').length;
    const unreadFactures = notifications.filter((n) => !n.isRead && n.categorie === 'facture').length;
    const unreadTaches = notifications.filter((n) => !n.isRead && n.categorie === 'tache').length;
    return {
      all: notifications.length,
      unread,
      read,
      client,
      echeance,
      tache,
      facture,
      unreadFactures,
      unreadTaches,
    };
  }, [notifications]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notifications.filter((n) => {
      if (tab === 'UNREAD' && n.isRead) return false;
      if (tab !== 'ALL' && tab !== 'UNREAD' && n.categorie !== tab) return false;
      if (!q) return true;
      return (
        n.titre.toLowerCase().includes(q) ||
        n.message.toLowerCase().includes(q)
      );
    });
  }, [notifications, tab, search]);

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: 'ALL', label: 'Toutes', count: counts.all },
    { id: 'UNREAD', label: 'Non lues', count: counts.unread },
    { id: 'client', label: 'Clients', count: counts.client },
    { id: 'echeance', label: 'Échéances', count: counts.echeance },
    { id: 'tache', label: 'Tâches', count: counts.tache },
    { id: 'facture', label: 'Factures impayées', count: counts.facture },
  ];

  return (
    <div className="space-y-6">
      {!notificationsEnabled && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Les notifications automatiques sont actuellement désactivées dans les Paramètres.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('parametres')}
            className="text-xs font-semibold text-amber-900 dark:text-amber-200 hover:underline cursor-pointer"
          >
            Ouvrir les paramètres
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Non lues
            </span>
            <Bell className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {counts.unread}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Sur {counts.all} notification(s)
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Factures impayées
            </span>
            <Receipt className={`w-4 h-4 ${counts.unreadFactures > 0 ? 'text-[#EF4444]' : 'text-slate-400'}`} />
          </div>
          <p
            className={`mt-2 font-display text-2xl font-bold tabular-nums ${
              counts.unreadFactures > 0 ? 'text-[#EF4444]' : 'text-[#111827] dark:text-white'
            }`}
          >
            {counts.facture}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {counts.unreadFactures} non lue(s)
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Tâches & échéances
            </span>
            <CalendarClock className="w-4 h-4 text-amber-500" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {counts.tache + counts.echeance}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {counts.tache} tâche(s) · {counts.echeance} échéance(s)
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Nouveaux clients
            </span>
            <UserPlus className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {counts.client}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Alertes inscriptions & souscriptions
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher dans les alertes..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void onSync()}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Vérification...' : 'Vérifier les alertes'}
            </button>

            {counts.unread > 0 && (
              <button
                type="button"
                onClick={() =>
                  onMarkAllRead(
                    tab !== 'ALL' && tab !== 'UNREAD' ? tab : undefined,
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Tout marquer lu
              </button>
            )}

            {counts.read > 0 && (
              <button
                type="button"
                onClick={onClearRead}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#EF4444] hover:border-red-200 dark:hover:border-red-900 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Nettoyer lues
              </button>
            )}
          </div>
        </div>

        {/* Category tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 dark:border-slate-800 pt-3">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#111827] text-white dark:bg-[#2563EB]'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t.label}{' '}
                <span className={`ml-1 tabular-nums ${active ? 'text-slate-300 dark:text-blue-100' : 'text-slate-400'}`}>
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Feed */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Bell className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
              Aucune notification
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {tab === 'UNREAD'
                ? 'Toutes vos notifications sont lues.'
                : 'Aucune alerte détectée dans cette catégorie.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((n) => {
              const meta = categoryMeta(n.categorie);
              const Icon = meta.icon;
              return (
                <div
                  key={n.id}
                  className={`px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${
                    !n.isRead ? 'bg-blue-50/35 dark:bg-blue-950/15' : ''
                  }`}
                >
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${meta.accent}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${severityDot(n.type)}`} />
                        <h4 className="text-sm font-semibold text-[#111827] dark:text-white">
                          {n.titre}
                        </h4>
                        <span className="text-[11px] text-slate-400">· {meta.label}</span>
                        {!n.isRead && (
                          <span className="text-[11px] font-medium text-[#2563EB]">Non lue</span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {n.message}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
                        {formatDateTime(n.createdAt)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    {n.lienSection && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!n.isRead) onMarkRead(n.id);
                          onNavigate(n.lienSection!);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer whitespace-nowrap"
                      >
                        Ouvrir
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!n.isRead && (
                      <button
                        type="button"
                        onClick={() => onMarkRead(n.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                        title="Marquer comme lue"
                        aria-label="Marquer comme lue"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDelete(n.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      title="Supprimer"
                      aria-label="Supprimer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
