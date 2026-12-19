import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Database,
  Download,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import { formatDateTime } from '../lib/format.ts';
import type {
  BackupFrequence,
  NavSection,
  SauvegardeRecord,
  SecurityOverviewResponse,
} from '../shared/types.ts';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface SecuriteViewProps {
  onNavigate: (section: NavSection) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

const PERMISSION_MATRIX: { module: string; admin: string; manager: string; employe: string }[] = [
  { module: 'Utilisateurs & Rôles', admin: 'Complet', manager: 'Aucun', employe: 'Aucun' },
  { module: 'Sécurité & Sauvegardes', admin: 'Complet', manager: 'Aucun', employe: 'Aucun' },
  { module: 'Personnels & Packs', admin: 'Complet', manager: 'Lecture', employe: 'Lecture' },
  { module: 'Clients & Calendrier', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Projets', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Tâches & Kanban', admin: 'Complet', manager: 'Complet', employe: 'Déplacer ses tâches' },
  { module: 'Devis, Factures & Paiements', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Finances & Bénéfices', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Documents & Studio Marketing IA', admin: 'Complet', manager: 'Complet', employe: 'Lecture' },
  { module: 'Import Excel/CSV', admin: 'Complet', manager: 'Complet', employe: 'Aucun' },
  { module: 'Assistant IA (privé)', admin: 'Ses échanges', manager: 'Ses échanges', employe: 'Ses échanges' },
  { module: "Journal d'activité", admin: 'Équipe complète', manager: 'Équipe complète', employe: 'Ses opérations' },
];

export function SecuriteView({ onNavigate }: SecuriteViewProps) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'backups' | 'permissions' | 'protections'>('backups');
  const [data, setData] = useState<SecurityOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Config form state
  const [autoActif, setAutoActif] = useState(true);
  const [frequence, setFrequence] = useState<BackupFrequence>('daily');
  const [retention, setRetention] = useState(14);
  const [savingConfig, setSavingConfig] = useState(false);

  // Backup action state
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [verifiedMap, setVerifiedMap] = useState<Record<number, boolean>>({});
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SauvegardeRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<SecurityOverviewResponse>('/security/overview');
      setData(res.data);
      setAutoActif(res.data.config.backupAutoActif);
      setFrequence(res.data.config.backupFrequence);
      setRetention(res.data.config.backupRetention);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger les données de sécurité.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      await api.put('/security/config', {
        backupAutoActif: autoActif,
        backupFrequence: frequence,
        backupRetention: Number(retention) || 14,
      });
      showToast('Planification des sauvegardes enregistrée.', 'success');
      await loadOverview();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de sauvegarder la configuration.'), 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      const res = await api.post<{ backup: SauvegardeRecord }>('/backups', {});
      showToast(
        `Sauvegarde créée (${res.data.backup.nbEnregistrements} enregistrements).`,
        'success',
      );
      await loadOverview();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de créer la sauvegarde.'), 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleVerifyBackup = async (b: SauvegardeRecord) => {
    setVerifyingId(b.id);
    try {
      const res = await api.post<{ valid: boolean }>(`/backups/${b.id}/verify`);
      setVerifiedMap((prev) => ({ ...prev, [b.id]: res.data.valid }));
      if (res.data.valid) {
        showToast('Intégrité confirmée (empreinte SHA-256 valide).', 'success');
      } else {
        showToast('Alerte : l’empreinte ne correspond plus.', 'error');
      }
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de vérifier la sauvegarde.'), 'error');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleDownloadBackup = async (b: SauvegardeRecord) => {
    setDownloadingId(b.id);
    try {
      const res = await api.get<Blob>(`/backups/${b.id}/download`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup-expert-digital-${b.id}-${b.createdAt.slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Sauvegarde téléchargée.', 'info');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de télécharger la sauvegarde.'), 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/backups/${deleteTarget.id}`);
      setDeleteTarget(null);
      showToast('Sauvegarde supprimée.', 'success');
      await loadOverview();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer la sauvegarde.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 flex flex-col items-center justify-center gap-3">
        <div className="w-7 h-7 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
        <p className="text-sm text-slate-500 dark:text-slate-400">Chargement de la sécurité...</p>
      </div>
    );
  }

  if (!data) return null;

  const activeChecksCount = data.checks.filter((c) => c.status === 'active').length;

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Protections actives
            </span>
            <ShieldCheck className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {activeChecksCount} / {data.checks.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Auth, RBAC, validation & sauvegardes
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Comptes actifs
            </span>
            <Users className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {data.stats.activeUsers}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.stats.adminsCount} admin · {data.stats.managersCount} manager · {data.stats.employeesCount} employé
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Sauvegardes stockées
            </span>
            <Database className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {data.stats.totalBackups}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.stats.autoBackups} auto · {formatBytes(data.stats.totalBackupBytes)}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Dernière sauvegarde
            </span>
            <Lock className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-base font-bold text-[#111827] dark:text-white tabular-nums">
            {data.stats.lastBackupAt ? formatDateTime(data.stats.lastBackupAt) : 'Aucune'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.stats.nextScheduledAt
              ? `Prochaine : ${formatDateTime(data.stats.nextScheduledAt)}`
              : data.config.backupAutoActif
              ? 'Planification prête'
              : 'Automatique en pause'}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'backups', label: 'Sauvegardes automatiques' },
              { id: 'permissions', label: 'Authentification & Permissions' },
              { id: 'protections', label: 'Contrôles & Validation' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === t.id
                  ? 'bg-[#111827] text-white dark:bg-[#2563EB]'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void handleCreateBackup()}
          disabled={creatingBackup}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60 cursor-pointer whitespace-nowrap"
        >
          <Database className={`w-4 h-4 ${creatingBackup ? 'animate-pulse' : ''}`} />
          {creatingBackup ? 'Sauvegarde en cours...' : 'Sauvegarder maintenant'}
        </button>
      </div>

      {tab === 'backups' && (
        <div className="space-y-6">
          {/* Scheduler Configuration */}
          <form
            onSubmit={handleSaveConfig}
            className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#111827] dark:text-white">
                  Planification automatique
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Le serveur exécute et vérifie automatiquement les sauvegardes complètes de la base PostgreSQL avec empreinte SHA-256.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoActif}
                  onChange={(e) => setAutoActif(e.target.checked)}
                  className="w-4 h-4 accent-[#2563EB] rounded"
                />
                Activer les sauvegardes automatiques
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Fréquence
                </label>
                <select
                  value={frequence}
                  onChange={(e) => setFrequence(e.target.value as BackupFrequence)}
                  disabled={!autoActif}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white disabled:opacity-50"
                >
                  <option value="hourly">Toutes les heures</option>
                  <option value="daily">Quotidienne (24h)</option>
                  <option value="weekly">Hebdomadaire (7 jours)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Rétention automatique (copies max)
                </label>
                <input
                  type="number"
                  min={3}
                  max={60}
                  value={retention}
                  disabled={!autoActif}
                  onChange={(e) => setRetention(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums disabled:opacity-50"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="w-full sm:w-auto px-5 py-2 rounded-lg bg-[#111827] hover:bg-slate-800 dark:bg-[#2563EB] dark:hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60 cursor-pointer"
                >
                  {savingConfig ? 'Enregistrement...' : 'Enregistrer la planification'}
                </button>
              </div>
            </div>
          </form>

          {/* Backups History Table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111827] dark:text-white">
                Historique des sauvegardes ({data.backups.length})
              </h3>
              <button
                type="button"
                onClick={() => void loadOverview()}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#2563EB] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Actualiser
              </button>
            </div>

            {data.backups.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                Aucune sauvegarde enregistrée. Cliquez sur « Sauvegarder maintenant » pour créer votre première copie.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Sauvegarde</th>
                      <th className="px-4 py-3 font-semibold">Type</th>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Volume</th>
                      <th className="px-4 py-3 font-semibold">Empreinte SHA-256</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.backups.map((b) => {
                      const verified = verifiedMap[b.id];
                      return (
                        <tr
                          key={b.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-900 dark:text-white">{b.nom}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Par {b.createdByNom ?? 'Système'}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs font-medium text-slate-600 dark:text-slate-300">
                            {b.type === 'automatique' ? 'Automatique' : 'Manuelle'}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                            {formatDateTime(b.createdAt)}
                          </td>
                          <td className="px-4 py-3 text-xs tabular-nums">
                            <p className="font-medium text-slate-900 dark:text-white">
                              {b.nbEnregistrements} entrées
                            </p>
                            <p className="text-slate-500 dark:text-slate-400">
                              {formatBytes(b.tailleOctets)}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs font-mono text-slate-500 dark:text-slate-400">
                            <div className="flex items-center gap-1.5">
                              <span>{b.checksumSha256.slice(0, 12)}…</span>
                              {verified === true && (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                              )}
                              {verified === false && (
                                <AlertTriangle className="w-3.5 h-3.5 text-[#EF4444]" />
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={verifyingId === b.id}
                                onClick={() => void handleVerifyBackup(b)}
                                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                                title="Vérifier l'intégrité SHA-256"
                              >
                                {verifyingId === b.id ? '...' : 'Vérifier'}
                              </button>
                              <button
                                type="button"
                                disabled={downloadingId === b.id}
                                onClick={() => void handleDownloadBackup(b)}
                                className="p-1.5 rounded-lg text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                title="Télécharger JSON"
                                aria-label="Télécharger JSON"
                              >
                                <Download className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(b)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                title="Supprimer"
                                aria-label="Supprimer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'permissions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Matrice des permissions appliquée côté serveur sur chaque route API.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('utilisateurs')}
              className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
            >
              Gérer les utilisateurs & rôles →
            </button>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Module</th>
                    <th className="px-4 py-3 font-semibold">Administrateur</th>
                    <th className="px-4 py-3 font-semibold">Manager</th>
                    <th className="px-4 py-3 font-semibold">Employé</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {PERMISSION_MATRIX.map((row) => (
                    <tr key={row.module} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">
                        {row.module}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#10B981] font-medium">
                        {row.admin}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                        {row.manager === 'Aucun' ? (
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            <X className="w-3.5 h-3.5" /> Aucun
                          </span>
                        ) : (
                          row.manager
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                        {row.employe === 'Aucun' ? (
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            <X className="w-3.5 h-3.5" /> Aucun
                          </span>
                        ) : (
                          row.employe
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'protections' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data.checks.map((c) => {
            const ok = c.status === 'active';
            return (
              <div
                key={c.id}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex items-start gap-3.5"
              >
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    ok
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-[#10B981]'
                      : 'bg-amber-50 dark:bg-amber-950/40 text-amber-600'
                  }`}
                >
                  {ok ? <Check className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-[#111827] dark:text-white">
                    {c.label}
                  </h4>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {c.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer cette sauvegarde ?"
        description={
          deleteTarget
            ? `La sauvegarde « ${deleteTarget.nom} » sera définitivement supprimée de la base de données.`
            : ''
        }
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
