import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  UserPlus,
  Search,
  ShieldCheck,
  Shield,
  Users,
  UserCheck,
  Pencil,
  Trash2,
  X,
  Check,
  Minus,
  Power,
  Mail,
  Phone,
  Lock,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type { AppRole, UserProfile } from '../shared/types.ts';
import { formatDateTime, getInitials, roleLabel, safeUrl } from '../lib/format.ts';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface UtilisateursViewProps {
  currentUser: UserProfile;
  onCurrentUserUpdated?: (next: UserProfile) => void;
  onRefreshGlobal?: () => void;
}

type StatusFilter = 'all' | 'active' | 'inactive' | 'invited';

const PAGE_SIZE = 10;

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

const ROLE_DESCRIPTIONS: Record<AppRole, string> = {
  admin: 'Accès complet à tous les modules, aux paramètres de l’entreprise et à la gestion des utilisateurs.',
  gestionnaire: 'Gestion opérationnelle des clients, calendrier, devis, factures, paiements, finances et documents.',
  collaborateur: 'Consultation des données de l’agence et gestion de son propre profil personnel.',
};

interface PermissionRow {
  module: string;
  admin: string;
  manager: string;
  employe: string;
}

const PERMISSION_MATRIX: PermissionRow[] = [
  { module: 'Tableau de bord', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Personnels Expert Digital', admin: 'Complet', manager: 'Lecture', employe: 'Lecture' },
  { module: 'Clients', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Nos Packs', admin: 'Complet', manager: 'Lecture', employe: 'Lecture' },
  { module: 'Calendrier', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Devis', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Facturation', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Paiements', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Finances & Bénéfices', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Documents', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Rapports', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Utilisateurs & Rôles', admin: 'Complet', manager: 'Aucun', employe: 'Aucun' },
  { module: 'Paramètres entreprise', admin: 'Complet', manager: 'Profil seul', employe: 'Profil seul' },
];

function PermissionCell({ value }: { value: string }) {
  if (value === 'Complet') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#10B981]">
        <Check className="w-3.5 h-3.5 shrink-0" />
        Complet
      </span>
    );
  }
  if (value === 'Aucun') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
        <Minus className="w-3.5 h-3.5 shrink-0" />
        Aucun
      </span>
    );
  }
  return (
    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
      {value}
    </span>
  );
}

interface UserFormState {
  displayName: string;
  email: string;
  role: AppRole;
  poste: string;
  telephone: string;
  isActive: boolean;
}

const EMPTY_FORM: UserFormState = {
  displayName: '',
  email: '',
  role: 'collaborateur',
  poste: '',
  telephone: '',
  isActive: true,
};

export function UtilisateursView({
  currentUser,
  onCurrentUserUpdated,
  onRefreshGlobal,
}: UtilisateursViewProps) {
  const { showToast } = useToast();
  const isAdmin = currentUser.role === 'admin';

  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | AppRole>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [form, setForm] = useState<UserFormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<UserProfile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const res = await api.get<{ users: UserProfile[] }>('/users');
      setUsersList(res.data.users);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger les utilisateurs.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, showToast]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const stats = useMemo(() => {
    const total = usersList.length;
    const actifs = usersList.filter((u) => u.isActive !== false).length;
    const admins = usersList.filter((u) => u.role === 'admin').length;
    const managers = usersList.filter((u) => u.role === 'gestionnaire').length;
    const employes = usersList.filter((u) => u.role === 'collaborateur').length;
    return { total, actifs, admins, managers, employes };
  }, [usersList]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return usersList.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter === 'active' && u.isActive === false) return false;
      if (statusFilter === 'inactive' && u.isActive !== false) return false;
      if (statusFilter === 'invited' && !u.isInvited) return false;
      if (q) {
        const hay = `${u.displayName} ${u.email} ${u.poste ?? ''} ${u.telephone ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [usersList, search, roleFilter, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, roleFilter, statusFilter]);

  const paginatedUsers = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredUsers.slice(start, start + PAGE_SIZE);
  }, [filteredUsers, page]);

  const openCreateModal = () => {
    setEditingUser(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEditModal = (u: UserProfile) => {
    setEditingUser(u);
    setForm({
      displayName: u.displayName,
      email: u.email,
      role: u.role,
      poste: u.poste ?? '',
      telephone: u.telephone ?? '',
      isActive: u.isActive !== false,
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingUser) {
        const res = await api.put<{ user: UserProfile }>(`/users/${editingUser.id}`, {
          displayName: form.displayName.trim(),
          role: form.role,
          poste: form.poste.trim() || null,
          telephone: form.telephone.trim() || null,
          isActive: form.isActive,
        });
        setUsersList((prev) => prev.map((u) => (u.id === editingUser.id ? res.data.user : u)));
        if (editingUser.id === currentUser.id && onCurrentUserUpdated) {
          onCurrentUserUpdated(res.data.user);
        }
        showToast('Compte utilisateur mis à jour.', 'success');
      } else {
        const res = await api.post<{ user: UserProfile }>('/users', {
          displayName: form.displayName.trim(),
          email: form.email.trim().toLowerCase(),
          role: form.role,
          poste: form.poste.trim() || null,
          telephone: form.telephone.trim() || null,
          isActive: form.isActive,
        });
        setUsersList((prev) => [res.data.user, ...prev]);
        showToast('Utilisateur ajouté. Son rôle sera appliqué dès sa première connexion Google.', 'success');
      }
      setModalOpen(false);
      onRefreshGlobal?.();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’enregistrement du compte.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInlineRoleChange = async (u: UserProfile, nextRole: AppRole) => {
    if (u.role === nextRole) return;
    setBusyId(u.id);
    try {
      const res = await api.put<{ user: UserProfile }>(`/users/${u.id}/role`, { role: nextRole });
      setUsersList((prev) => prev.map((item) => (item.id === u.id ? res.data.user : item)));
      showToast(`Rôle de ${u.displayName} modifié en ${roleLabel(nextRole)}.`, 'success');
      onRefreshGlobal?.();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de modifier le rôle.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (u: UserProfile) => {
    const nextActive = u.isActive === false;
    setBusyId(u.id);
    try {
      const res = await api.put<{ user: UserProfile }>(`/users/${u.id}`, {
        displayName: u.displayName,
        role: u.role,
        poste: u.poste ?? null,
        telephone: u.telephone ?? null,
        isActive: nextActive,
      });
      setUsersList((prev) => prev.map((item) => (item.id === u.id ? res.data.user : item)));
      showToast(
        nextActive
          ? `Le compte de ${u.displayName} a été réactivé.`
          : `Le compte de ${u.displayName} a été désactivé.`,
        nextActive ? 'success' : 'info',
      );
      onRefreshGlobal?.();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de changer le statut du compte.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/users/${pendingDelete.id}`);
      setUsersList((prev) => prev.filter((u) => u.id !== pendingDelete.id));
      showToast(`Utilisateur ${pendingDelete.displayName} supprimé.`, 'success');
      setPendingDelete(null);
      onRefreshGlobal?.();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer cet utilisateur.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const permissionsMatrixCard = (
    <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
        <Shield className="w-5 h-5 text-[#2563EB]" />
        <div>
          <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
            Matrice des permissions par rôle
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Droits d’accès appliqués côté serveur à chaque module de l’application.
          </p>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-6 py-3">Module</th>
              <th className="px-6 py-3">Administrateur</th>
              <th className="px-6 py-3">Manager</th>
              <th className="px-6 py-3">Employé</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {PERMISSION_MATRIX.map((row) => (
              <tr key={row.module} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                <td className="px-6 py-2.5 font-medium text-[#111827] dark:text-white whitespace-nowrap">
                  {row.module}
                </td>
                <td className="px-6 py-2.5 whitespace-nowrap">
                  <PermissionCell value={row.admin} />
                </td>
                <td className="px-6 py-2.5 whitespace-nowrap">
                  <PermissionCell value={row.manager} />
                </td>
                <td className="px-6 py-2.5 whitespace-nowrap">
                  <PermissionCell value={row.employe} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex items-start gap-4">
          <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5 text-slate-500 dark:text-slate-400" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Accès réservé aux administrateurs
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Votre compte est actuellement configuré avec le rôle{' '}
              <span className="font-semibold text-[#111827] dark:text-white">
                {roleLabel(currentUser.role)}
              </span>
              . Seul un administrateur peut ajouter, modifier ou désactiver des utilisateurs.
            </p>
          </div>
        </div>
        {permissionsMatrixCard}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total utilisateurs</p>
            <Users className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.total}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.actifs} compte{stats.actifs > 1 ? 's' : ''} actif{stats.actifs > 1 ? 's' : ''}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Administrateurs</p>
            <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.admins}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Accès complet</p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Managers</p>
            <UserCheck className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.managers}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Gestion opérationnelle</p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Employés</p>
            <Shield className="w-4 h-4 text-slate-500" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.employes}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Accès consultation</p>
        </div>
      </div>

      {/* Main Users Card */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Toolbar */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher par nom, e-mail, poste..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
              />
            </div>

            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | AppRole)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
              aria-label="Filtrer par rôle"
            >
              <option value="all">Tous les rôles</option>
              <option value="admin">Administrateur</option>
              <option value="gestionnaire">Manager</option>
              <option value="collaborateur">Employé</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
              aria-label="Filtrer par statut"
            >
              <option value="all">Tous les statuts</option>
              <option value="active">Actifs</option>
              <option value="invited">En attente de connexion</option>
              <option value="inactive">Désactivés</option>
            </select>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            Nouvel utilisateur
          </button>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-5 py-3">Utilisateur</th>
                <th className="px-5 py-3">Contact</th>
                <th className="px-5 py-3">Rôle</th>
                <th className="px-5 py-3">Statut</th>
                <th className="px-5 py-3">Dernière connexion</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    Chargement des utilisateurs...
                  </td>
                </tr>
              ) : paginatedUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    Aucun utilisateur trouvé.
                  </td>
                </tr>
              ) : (
                paginatedUsers.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  const isActive = u.isActive !== false;
                  const photo = safeUrl(u.photoUrl);
                  return (
                    <tr
                      key={u.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700 shrink-0 flex items-center justify-center text-xs font-semibold text-slate-700 dark:text-slate-200">
                            {photo ? (
                              <img
                                src={photo}
                                alt={u.displayName}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span>{getInitials(u.displayName)}</span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-[#111827] dark:text-white">
                              {u.displayName}
                              {isSelf && (
                                <span className="ml-2 text-xs font-normal text-slate-400">
                                  (Vous)
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {u.poste || 'Poste non renseigné'}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                            <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{u.email}</span>
                          </div>
                          {u.telephone && (
                            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>{u.telephone}</span>
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <select
                          value={u.role}
                          disabled={isSelf || busyId === u.id}
                          onChange={(e) => void handleInlineRoleChange(u, e.target.value as AppRole)}
                          className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#111827] dark:text-slate-100 disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
                          aria-label={`Rôle de ${u.displayName}`}
                        >
                          <option value="admin">Administrateur</option>
                          <option value="gestionnaire">Manager</option>
                          <option value="collaborateur">Employé</option>
                        </select>
                      </td>

                      <td className="px-5 py-3.5 whitespace-nowrap">
                        {!isActive ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#EF4444]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444]" />
                            Désactivé
                          </span>
                        ) : u.isInvited ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                            En attente
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#10B981]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                            Actif
                          </span>
                        )}
                      </td>

                      <td className="px-5 py-3.5 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {u.lastLoginAt ? formatDateTime(u.lastLoginAt) : 'Jamais connecté'}
                      </td>

                      <td className="px-5 py-3.5 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            title="Modifier"
                            aria-label={`Modifier ${u.displayName}`}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleToggleActive(u)}
                            disabled={isSelf || busyId === u.id}
                            title={isActive ? 'Désactiver le compte' : 'Réactiver le compte'}
                            aria-label={isActive ? `Désactiver ${u.displayName}` : `Réactiver ${u.displayName}`}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                              isActive
                                ? 'text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800'
                                : 'text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                            }`}
                          >
                            <Power className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => setPendingDelete(u)}
                            disabled={isSelf}
                            title="Supprimer"
                            aria-label={`Supprimer ${u.displayName}`}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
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
            totalItems={filteredUsers.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        </div>
      </div>

      {/* Permissions Matrix */}
      {permissionsMatrixCard}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-modal-title"
        >
          <div className="animate-modal-in w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 id="user-modal-title" className="font-display text-base font-semibold text-[#111827] dark:text-white">
                {editingUser ? 'Modifier le compte utilisateur' : 'Ajouter un utilisateur'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div>
                <label className={labelClass} htmlFor="user-name">
                  Nom complet *
                </label>
                <input
                  id="user-name"
                  type="text"
                  required
                  value={form.displayName}
                  onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
                  placeholder="Ex : Aminata Diallo"
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="user-email">
                  Adresse e-mail Google *
                </label>
                <input
                  id="user-email"
                  type="email"
                  required
                  disabled={Boolean(editingUser)}
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="prenom.nom@expertdigital.sn"
                  className={`${inputClass} disabled:opacity-60 disabled:cursor-not-allowed`}
                />
                {!editingUser && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Le rôle et le statut seront automatiquement liés lors de sa première connexion avec cette adresse.
                  </p>
                )}
              </div>

              <div>
                <label className={labelClass} htmlFor="user-role">
                  Rôle & niveau d’accès *
                </label>
                <select
                  id="user-role"
                  value={form.role}
                  disabled={editingUser?.id === currentUser.id}
                  onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as AppRole }))}
                  className={`${inputClass} disabled:opacity-60 disabled:cursor-not-allowed`}
                >
                  <option value="admin">Administrateur</option>
                  <option value="gestionnaire">Manager</option>
                  <option value="collaborateur">Employé</option>
                </select>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {ROLE_DESCRIPTIONS[form.role]}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass} htmlFor="user-poste">
                    Poste / Fonction
                  </label>
                  <input
                    id="user-poste"
                    type="text"
                    value={form.poste}
                    onChange={(e) => setForm((f) => ({ ...f, poste: e.target.value }))}
                    placeholder="Ex : Chef de projet"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="user-phone">
                    Téléphone
                  </label>
                  <input
                    id="user-phone"
                    type="text"
                    value={form.telephone}
                    onChange={(e) => setForm((f) => ({ ...f, telephone: e.target.value }))}
                    placeholder="+221 77 000 00 00"
                    className={inputClass}
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 pt-2 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-[#111827] dark:text-white">Compte actif</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Un compte désactivé ne peut plus se connecter à la plateforme.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={form.isActive}
                  disabled={editingUser?.id === currentUser.id}
                  onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
                  className="w-4 h-4 accent-[#2563EB] disabled:opacity-60"
                />
              </label>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {submitting
                    ? 'Enregistrement...'
                    : editingUser
                    ? 'Enregistrer'
                    : 'Créer le compte'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Supprimer cet utilisateur ?"
        description={
          pendingDelete
            ? `Le compte « ${pendingDelete.displayName} » (${pendingDelete.email}) sera définitivement supprimé de l’agence.`
            : ''
        }
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => !deleting && setPendingDelete(null)}
      />
    </div>
  );
}
