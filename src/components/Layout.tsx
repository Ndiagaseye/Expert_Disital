import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Briefcase,
  Package,
  BarChart3,
  Settings,
  Bell,
  LogOut,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  Moon,
  CheckCheck,
  CalendarDays,
  FileText,
  Receipt,
  Wallet,
  TrendingUp,
  FolderOpen,
  ShieldCheck,
  Sparkles,
  Megaphone,
  ArrowLeftRight,
  FolderKanban,
  CheckSquare,
  RefreshCw,
  UserPlus,
  CalendarClock,
  History,
  Lock,
} from 'lucide-react';
import type {
  NavSection,
  NotificationCategorie,
  NotificationRecord,
  ParametresRecord,
  UserProfile,
} from '../shared/types.ts';
import { BrandLogo } from './ui/BrandLogo.tsx';
import { formatDateTime, getInitials, roleLabel, safeUrl } from '../lib/format.ts';

interface LayoutProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  user: UserProfile;
  parametres: ParametresRecord | null;
  notifications: NotificationRecord[];
  syncingNotifications?: boolean;
  onSyncNotifications?: () => void;
  onMarkNotificationRead: (id: number) => void;
  onMarkAllNotificationsRead: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }>; adminOnly?: boolean }[] = [
  { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
  { id: 'personnels', label: 'Personnels Expert Digital', icon: Users },
  { id: 'clients', label: 'Clients', icon: Briefcase },
  { id: 'packs', label: 'Nos Packs', icon: Package },
  { id: 'projets', label: 'Projets', icon: FolderKanban },
  { id: 'taches', label: 'Tâches & Kanban', icon: CheckSquare },
  { id: 'calendrier', label: 'Calendrier', icon: CalendarDays },
  { id: 'devis', label: 'Devis', icon: FileText },
  { id: 'facturation', label: 'Facturation', icon: Receipt },
  { id: 'paiements', label: 'Paiements', icon: Wallet },
  { id: 'finances', label: 'Finances', icon: TrendingUp },
  { id: 'documents', label: 'Documents', icon: FolderOpen },
  { id: 'rapports', label: 'Rapports', icon: BarChart3 },
  { id: 'donnees', label: 'Import / Export', icon: ArrowLeftRight },
  { id: 'assistant', label: 'Assistant IA', icon: Sparkles },
  { id: 'studio-ia', label: 'Studio Marketing IA', icon: Megaphone },
  { id: 'utilisateurs', label: 'Utilisateurs', icon: ShieldCheck, adminOnly: true },
  { id: 'journal', label: "Journal d'activité", icon: History },
  { id: 'securite', label: 'Sécurité & Sauvegardes', icon: Lock, adminOnly: true },
  { id: 'parametres', label: 'Paramètres', icon: Settings },
];

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: 'Tableau de bord',
  personnels: 'Personnels Expert Digital',
  clients: 'Clients',
  packs: 'Nos Packs',
  projets: 'Gestion des Projets',
  taches: 'Tâches & Kanban',
  calendrier: 'Calendrier',
  devis: 'Devis',
  facturation: 'Facturation',
  paiements: 'Paiements clients',
  finances: 'Finances & Bénéfices',
  documents: 'Espace Documents',
  rapports: 'Rapports',
  donnees: 'Import / Export',
  assistant: 'Assistant IA',
  'studio-ia': 'Studio Marketing IA',
  utilisateurs: 'Utilisateurs & Rôles',
  notifications: 'Centre de notifications',
  journal: "Journal d'activité",
  securite: 'Sécurité & Sauvegardes',
  parametres: 'Paramètres',
};

const DEFAULT_AVATAR = '/src/assets/images/avatar_admin_director_1797707647615.jpg';

export function Layout({
  activeSection,
  onSelectSection,
  user,
  parametres,
  notifications,
  syncingNotifications = false,
  onSyncNotifications,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  darkMode,
  onToggleTheme,
  onLogout,
  children,
}: LayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifTab, setNotifTab] = useState<'ALL' | NotificationCategorie>('ALL');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const visibleNotifications = (
    notifTab === 'ALL'
      ? notifications
      : notifications.filter((n) => n.categorie === notifTab)
  ).slice(0, 12);
  const userPhoto = safeUrl(user.photoUrl) ?? (user.role === 'admin' && !avatarFailed ? DEFAULT_AVATAR : undefined);
  const agencyName = parametres?.nomEntreprise || 'EXPERT DIGITAL';
  const agencyLogo = safeUrl(parametres?.logoUrl);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleNavClick = (id: NavSection) => {
    onSelectSection(id);
    setMobileOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-[#F3F4F6] dark:bg-[#0B1120] text-[#111827] dark:text-slate-100">
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Fixed Midnight-Navy Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col bg-[#111827] text-slate-200 transition-all duration-200 ease-out border-r border-slate-800 ${
          collapsed ? 'w-[76px]' : 'w-[264px]'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Top brand */}
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800/80 shrink-0">
          <BrandLogo collapsed={collapsed} light name={agencyName} logoUrl={agencyLogo} />
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            aria-label="Fermer le menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation links */}
        <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-1" aria-label="Navigation principale">
          {NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin').map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap overflow-hidden ${
                  isActive
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-300 hover:bg-slate-800/90 hover:text-white'
                } ${collapsed ? 'justify-center px-0' : ''}`}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* Bottom user profile & logout */}
        <div className="border-t border-slate-800/80 p-3 shrink-0 space-y-2">
          <div
            className={`flex items-center gap-3 p-2 rounded-lg bg-slate-800/40 ${
              collapsed ? 'justify-center' : ''
            }`}
          >
            <div className="w-9 h-9 rounded-full overflow-hidden bg-slate-700 shrink-0 flex items-center justify-center text-xs font-semibold text-white">
              {userPhoto ? (
                <img
                  src={userPhoto}
                  alt={user.displayName}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{getInitials(user.displayName)}</span>
              )}
            </div>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-white truncate">{user.displayName}</p>
                <p className="text-xs text-slate-400 truncate">{roleLabel(user.role)}</p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onLogout}
            title={collapsed ? 'Déconnexion' : undefined}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap ${
              collapsed ? 'justify-center px-0' : ''
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Déconnexion</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-200 ease-out ${
          collapsed ? 'lg:pl-[76px]' : 'lg:pl-[264px]'
        }`}
      >
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Ouvrir le menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed((prev) => !prev)}
              className="hidden lg:inline-flex p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label={collapsed ? 'Agrandir le menu latéral' : 'Réduire le menu latéral'}
              title={collapsed ? 'Agrandir le menu' : 'Réduire le menu'}
            >
              {collapsed ? (
                <PanelLeftOpen className="w-[18px] h-[18px]" />
              ) : (
                <PanelLeftClose className="w-[18px] h-[18px]" />
              )}
            </button>
            <h1 className="font-display text-lg font-semibold text-[#111827] dark:text-white truncate whitespace-nowrap">
              {SECTION_TITLES[activeSection]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label={darkMode ? 'Passer au mode clair' : 'Passer au mode sombre'}
              title={darkMode ? 'Mode clair' : 'Mode sombre'}
            >
              {darkMode ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
            </button>

            {/* Notifications popover */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="relative p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-[18px] h-[18px]" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-semibold flex items-center justify-center leading-none tabular-nums">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="animate-modal-in absolute right-0 mt-2 w-80 sm:w-[420px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      Notifications
                      {unreadCount > 0 && (
                        <span className="ml-1.5 text-xs font-medium text-[#2563EB] tabular-nums">
                          ({unreadCount})
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2.5">
                      {onSyncNotifications && (
                        <button
                          type="button"
                          onClick={onSyncNotifications}
                          disabled={syncingNotifications}
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40 cursor-pointer"
                          title="Vérifier les alertes"
                          aria-label="Vérifier les alertes"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${syncingNotifications ? 'animate-spin' : ''}`} />
                        </button>
                      )}
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={onMarkAllNotificationsRead}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:text-blue-700 cursor-pointer"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          Tout lire
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Quick category filter row */}
                  <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1 overflow-x-auto">
                    {(
                      [
                        { id: 'ALL', label: 'Tout' },
                        { id: 'client', label: 'Clients' },
                        { id: 'echeance', label: 'Échéances' },
                        { id: 'tache', label: 'Tâches' },
                        { id: 'facture', label: 'Factures' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setNotifTab(f.id)}
                        className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          notifTab === f.id
                            ? 'bg-[#111827] text-white dark:bg-[#2563EB]'
                            : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {visibleNotifications.length === 0 ? (
                      <p className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        Aucune notification dans cette catégorie.
                      </p>
                    ) : (
                      visibleNotifications.map((n) => {
                        const CatIcon =
                          n.categorie === 'client'
                            ? UserPlus
                            : n.categorie === 'echeance'
                            ? CalendarClock
                            : n.categorie === 'tache'
                            ? CheckSquare
                            : n.categorie === 'facture'
                            ? Receipt
                            : Bell;
                        const dotColor =
                          n.type === 'danger'
                            ? 'bg-[#EF4444]'
                            : n.type === 'warning'
                            ? 'bg-amber-500'
                            : n.type === 'success'
                            ? 'bg-[#10B981]'
                            : 'bg-[#2563EB]';
                        return (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              if (!n.isRead) onMarkNotificationRead(n.id);
                              if (n.lienSection) {
                                handleNavClick(n.lienSection);
                                setNotifOpen(false);
                              }
                            }}
                            className={`w-full text-left px-4 py-3 flex items-start gap-2.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer ${
                              !n.isRead ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                            }`}
                          >
                            <CatIcon className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                                  <span className="truncate">{n.titre}</span>
                                </p>
                                {!n.isRead && (
                                  <span className="text-[10px] font-medium text-[#2563EB] shrink-0">
                                    Nouveau
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                                {n.message}
                              </p>
                              <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
                                {formatDateTime(n.createdAt)}
                              </p>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                    <button
                      type="button"
                      onClick={() => {
                        handleNavClick('notifications');
                        setNotifOpen(false);
                      }}
                      className="w-full text-center text-xs font-semibold text-[#2563EB] hover:text-blue-700 cursor-pointer"
                    >
                      Voir toutes les notifications ({notifications.length})
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User Profile shortcut */}
            <button
              type="button"
              onClick={() => handleNavClick('parametres')}
              className="hidden sm:flex items-center gap-2.5 pl-2 pr-1 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <div className="w-8 h-8 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-xs font-semibold text-slate-700 dark:text-slate-200">
                {userPhoto ? (
                  <img
                    src={userPhoto}
                    alt={user.displayName}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span>{getInitials(user.displayName)}</span>
                )}
              </div>
              <span className="text-sm font-medium text-slate-700 dark:text-slate-200 max-w-[140px] truncate">
                {user.displayName}
              </span>
            </button>
          </div>
        </header>

        {/* Page body */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1520px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
