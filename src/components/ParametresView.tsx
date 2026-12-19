import React, { useEffect, useState } from 'react';
import { Building2, User, SlidersHorizontal, Shield, Save, Sun, Moon } from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type { AppRole, ParametresRecord, UserProfile } from '../shared/types.ts';
import { roleLabel } from '../lib/format.ts';
import { ImageUpload } from './ui/ImageUpload.tsx';
import { useToast } from './ui/Toast.tsx';

interface ParametresViewProps {
  user: UserProfile;
  parametres: ParametresRecord | null;
  darkMode: boolean;
  onToggleTheme: (nextDark?: boolean) => void;
  onUserUpdated: (next: UserProfile) => void;
  onParametresUpdated: (next: ParametresRecord) => void;
}

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

export function ParametresView({
  user,
  parametres,
  darkMode,
  onToggleTheme,
  onUserUpdated,
  onParametresUpdated,
}: ParametresViewProps) {
  const { showToast } = useToast();
  const isAdmin = user.role === 'admin';

  // Company + General form state
  const [companyForm, setCompanyForm] = useState({
    nomEntreprise: parametres?.nomEntreprise ?? 'EXPERT DIGITAL',
    logoUrl: parametres?.logoUrl ?? null,
    adresse: parametres?.adresse ?? '',
    telephone: parametres?.telephone ?? '',
    email: parametres?.email ?? '',
    siteWeb: parametres?.siteWeb ?? '',
    description: parametres?.description ?? '',
    devise: parametres?.devise ?? 'FCFA',
    formatDate: parametres?.formatDate ?? 'DD/MM/YYYY',
    notificationsActives: parametres?.notificationsActives ?? true,
    themeDefaut: (parametres?.themeDefaut ?? (darkMode ? 'dark' : 'light')) as 'light' | 'dark',
  });
  const [savingCompany, setSavingCompany] = useState(false);

  // Account profile form
  const [profileForm, setProfileForm] = useState({
    displayName: user.displayName,
    photoUrl: user.photoUrl,
  });
  const [savingProfile, setSavingProfile] = useState(false);

  // Users RBAC table (admin only)
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);

  useEffect(() => {
    if (parametres) {
      setCompanyForm({
        nomEntreprise: parametres.nomEntreprise,
        logoUrl: parametres.logoUrl,
        adresse: parametres.adresse,
        telephone: parametres.telephone,
        email: parametres.email,
        siteWeb: parametres.siteWeb,
        description: parametres.description,
        devise: parametres.devise,
        formatDate: parametres.formatDate,
        notificationsActives: parametres.notificationsActives,
        themeDefaut: parametres.themeDefaut,
      });
    }
  }, [parametres]);

  useEffect(() => {
    if (!isAdmin) return;
    setUsersLoading(true);
    api
      .get<{ users: UserProfile[] }>('/users')
      .then((res) => setAllUsers(res.data.users))
      .catch(() => {})
      .finally(() => setUsersLoading(false));
  }, [isAdmin]);

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSavingCompany(true);
    try {
      const res = await api.put<{ parametres: ParametresRecord }>('/parametres', companyForm);
      onParametresUpdated(res.data.parametres);
      onToggleTheme(companyForm.themeDefaut === 'dark');
      showToast('Paramètres de l’entreprise enregistrés.', 'success');
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de la sauvegarde.'), 'error');
    } finally {
      setSavingCompany(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await api.put<{ user: UserProfile }>('/auth/me', profileForm);
      onUserUpdated(res.data.user);
      showToast('Profil utilisateur mis à jour.', 'success');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de mettre à jour le profil.'), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRoleChange = async (targetUserId: number, role: AppRole) => {
    try {
      const res = await api.put<{ user: UserProfile }>(`/users/${targetUserId}/role`, { role });
      setAllUsers((prev) => prev.map((u) => (u.id === targetUserId ? res.data.user : u)));
      showToast(`Rôle mis à jour : ${roleLabel(role)}.`, 'success');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de modifier le rôle.'), 'error');
    }
  };

  return (
    <div className="space-y-6 animate-fade-in max-w-5xl">
      {/* 1. Informations de l'entreprise + Paramètres généraux */}
      <form
        onSubmit={handleSaveCompany}
        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-6"
      >
        <div className="flex items-center gap-2.5 pb-4 border-b border-slate-200 dark:border-slate-800">
          <Building2 className="w-5 h-5 text-[#2563EB]" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Informations de l’entreprise
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Identité affichée sur le tableau de bord, la barre latérale et les exports PDF.
            </p>
          </div>
        </div>

        <ImageUpload
          label="Logo de l’entreprise"
          value={companyForm.logoUrl}
          fallbackName={companyForm.nomEntreprise}
          shape="rounded"
          onChange={(url) => setCompanyForm((f) => ({ ...f, logoUrl: url }))}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>Nom de l’entreprise *</label>
            <input
              type="text"
              required
              disabled={!isAdmin}
              value={companyForm.nomEntreprise}
              onChange={(e) => setCompanyForm((f) => ({ ...f, nomEntreprise: e.target.value }))}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Téléphone professionnel *</label>
            <input
              type="tel"
              required
              disabled={!isAdmin}
              value={companyForm.telephone}
              onChange={(e) => setCompanyForm((f) => ({ ...f, telephone: e.target.value }))}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>E-mail professionnel *</label>
            <input
              type="email"
              required
              disabled={!isAdmin}
              value={companyForm.email}
              onChange={(e) => setCompanyForm((f) => ({ ...f, email: e.target.value }))}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Site web</label>
            <input
              type="url"
              disabled={!isAdmin}
              value={companyForm.siteWeb}
              onChange={(e) => setCompanyForm((f) => ({ ...f, siteWeb: e.target.value }))}
              placeholder="https://expertdigital.sn"
              className={inputClass}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass}>Adresse</label>
            <input
              type="text"
              disabled={!isAdmin}
              value={companyForm.adresse}
              onChange={(e) => setCompanyForm((f) => ({ ...f, adresse: e.target.value }))}
              className={inputClass}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass}>Description de l’entreprise</label>
            <textarea
              rows={2}
              disabled={!isAdmin}
              value={companyForm.description}
              onChange={(e) => setCompanyForm((f) => ({ ...f, description: e.target.value }))}
              className={inputClass}
            />
          </div>
        </div>

        {/* General Preferences */}
        <div className="pt-5 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 mb-4">
            <SlidersHorizontal className="w-4 h-4 text-[#2563EB]" />
            <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
              Paramètres généraux
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Devise par défaut</label>
              <select
                disabled={!isAdmin}
                value={companyForm.devise}
                onChange={(e) => setCompanyForm((f) => ({ ...f, devise: e.target.value }))}
                className={inputClass}
              >
                <option value="FCFA">FCFA (XOF)</option>
                <option value="EUR">EUR (€)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Format de date</label>
              <select
                disabled={!isAdmin}
                value={companyForm.formatDate}
                onChange={(e) => setCompanyForm((f) => ({ ...f, formatDate: e.target.value }))}
                className={inputClass}
              >
                <option value="DD/MM/YYYY">JJ/MM/AAAA</option>
                <option value="YYYY-MM-DD">AAAA-MM-JJ</option>
                <option value="MM/DD/YYYY">MM/JJ/AAAA</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Thème d’affichage</label>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setCompanyForm((f) => ({ ...f, themeDefaut: 'light' }));
                    onToggleTheme(false);
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    !darkMode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  Clair
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCompanyForm((f) => ({ ...f, themeDefaut: 'dark' }));
                    onToggleTheme(true);
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    darkMode ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  Sombre
                </button>
              </div>
            </div>
          </div>

          <label className="mt-4 inline-flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={companyForm.notificationsActives}
              onChange={(e) =>
                setCompanyForm((f) => ({ ...f, notificationsActives: e.target.checked }))
              }
              className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
            />
            Activer les notifications d’activité dans la barre supérieure
          </label>
        </div>

        {isAdmin && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-end">
            <button
              type="submit"
              disabled={savingCompany}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {savingCompany ? 'Enregistrement...' : 'Enregistrer la configuration'}
            </button>
          </div>
        )}
      </form>

      {/* 2. Gestion du compte */}
      <form
        onSubmit={handleSaveProfile}
        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5"
      >
        <div className="flex items-center gap-2.5 pb-4 border-b border-slate-200 dark:border-slate-800">
          <User className="w-5 h-5 text-[#2563EB]" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
              Gestion de mon compte
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Rôle actuel : <span className="font-medium text-slate-900 dark:text-white">{roleLabel(user.role)}</span>
            </p>
          </div>
        </div>

        <ImageUpload
          label="Photo de profil"
          value={profileForm.photoUrl}
          fallbackName={profileForm.displayName}
          onChange={(url) => setProfileForm((f) => ({ ...f, photoUrl: url }))}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>Nom affiché *</label>
            <input
              type="text"
              required
              value={profileForm.displayName}
              onChange={(e) => setProfileForm((f) => ({ ...f, displayName: e.target.value }))}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Adresse e-mail</label>
            <input
              type="email"
              disabled
              value={user.email}
              className={`${inputClass} opacity-70 cursor-not-allowed`}
            />
          </div>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          La sécurité du compte et le changement de mot de passe sont gérés directement via votre compte Google connecté (authentification sécurisée sans stockage de mot de passe local).
        </p>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#111827] dark:bg-slate-700 hover:bg-slate-800 text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {savingProfile ? 'Mise à jour...' : 'Mettre à jour mon profil'}
          </button>
        </div>
      </form>

      {/* 3. Gestion des utilisateurs et rôles (Admin uniquement) */}
      {isAdmin && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-[#2563EB]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                Utilisateurs & permissions (RBAC)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Attribuez les rôles Administrateur, Manager ou Employé.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-6 py-3">Utilisateur</th>
                  <th className="px-6 py-3">E-mail</th>
                  <th className="px-6 py-3 text-right">Rôle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {usersLoading ? (
                  <tr>
                    <td colSpan={3} className="px-6 py-8 text-center text-xs text-slate-500">
                      Chargement...
                    </td>
                  </tr>
                ) : (
                  allUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-6 py-3 font-medium text-[#111827] dark:text-white whitespace-nowrap">
                        {u.displayName}
                        {u.id === user.id && (
                          <span className="ml-2 text-xs text-slate-400">(Vous)</span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {u.email}
                      </td>
                      <td className="px-6 py-3 text-right whitespace-nowrap">
                        <select
                          value={u.role}
                          disabled={u.id === user.id}
                          onChange={(e) => handleRoleChange(u.id, e.target.value as AppRole)}
                          className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 disabled:opacity-60"
                        >
                          <option value="admin">Administrateur</option>
                          <option value="gestionnaire">Manager</option>
                          <option value="collaborateur">Employé</option>
                        </select>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
