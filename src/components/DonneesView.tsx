import React, { useMemo, useRef, useState } from 'react';
import {
  Upload,
  Download,
  FileSpreadsheet,
  FileText,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Lock,
  Trash2,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type {
  AppRole,
  ClientRecord,
  DevisRecord,
  DocumentRecord,
  EvenementRecord,
  FactureRecord,
  FinanceSummaryResponse,
  MarketingContentRecord,
  PackRecord,
  PaiementRecord,
  PersonnelRecord,
} from '../shared/types.ts';
import { exportToCSV, exportToExcel, exportToPDF } from '../lib/exports.ts';
import {
  IMPORT_ENTITY_CONFIGS,
  autoMapColumns,
  parseSpreadsheetFile,
  type ImportEntityKey,
  type ParsedSpreadsheet,
} from '../lib/spreadsheetImport.ts';
import { formatDate } from '../lib/format.ts';
import { useToast } from './ui/Toast.tsx';

interface DonneesViewProps {
  role: AppRole;
  devise: string;
  dateFormat: string;
  clients: ClientRecord[];
  personnels: PersonnelRecord[];
  packs: PackRecord[];
  devisList: DevisRecord[];
  factures: FactureRecord[];
  paiements: PaiementRecord[];
  evenements: EvenementRecord[];
  documents: DocumentRecord[];
  onRefresh: () => void;
}

interface ImportReport {
  entity: string;
  importedCount: number;
  skippedCount: number;
  errorCount: number;
  errors: { row: number; message: string }[];
}

export function DonneesView({
  role,
  devise,
  dateFormat,
  clients,
  personnels,
  packs,
  devisList,
  factures,
  paiements,
  evenements,
  documents,
  onRefresh,
}: DonneesViewProps) {
  const { showToast } = useToast();
  const isAdmin = role === 'admin';
  const canImportAny = role === 'admin' || role === 'gestionnaire';

  const [activeTab, setActiveTab] = useState<'import' | 'export'>(canImportAny ? 'import' : 'export');

  // Import state
  const availableConfigs = useMemo(
    () => IMPORT_ENTITY_CONFIGS.filter((c) => !c.adminOnly || isAdmin),
    [isAdmin],
  );
  const [selectedEntity, setSelectedEntity] = useState<ImportEntityKey>(
    availableConfigs[0]?.key ?? 'clients',
  );
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedData, setParsedData] = useState<ParsedSpreadsheet | null>(null);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Export busy state for on-demand fetched tables
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const activeConfig = useMemo(
    () => availableConfigs.find((c) => c.key === selectedEntity) ?? availableConfigs[0],
    [availableConfigs, selectedEntity],
  );

  const resetImport = () => {
    setFileName(null);
    setParsedData(null);
    setColumnMap({});
    setReport(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleEntityChange = (next: ImportEntityKey) => {
    setSelectedEntity(next);
    setReport(null);
    if (parsedData) {
      const cfg = IMPORT_ENTITY_CONFIGS.find((c) => c.key === next);
      if (cfg) {
        setColumnMap(autoMapColumns(parsedData.headers, cfg.fields));
      }
    }
  };

  const handleFileSelected = async (file: File) => {
    setParsing(true);
    setReport(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      setParsedData(parsed);
      setFileName(file.name);
      if (activeConfig) {
        setColumnMap(autoMapColumns(parsed.headers, activeConfig.fields));
      }
      if (parsed.truncated) {
        showToast(
          `Fichier chargé (${parsed.totalRawRows} lignes détectées ; les 500 premières seront importées).`,
          'info',
        );
      } else {
        showToast(`${parsed.rows.length} ligne(s) prête(s) à être vérifiée(s).`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur de lecture du fichier.', 'error');
      resetImport();
    } finally {
      setParsing(false);
    }
  };

  const handleDownloadTemplate = (format: 'xls' | 'csv') => {
    if (!activeConfig) return;
    const columns = activeConfig.fields.map((f) => f.label);
    const exampleRow = activeConfig.fields.map((f) => f.example);
    const filename = `modele-import-${activeConfig.key}`;
    if (format === 'xls') {
      exportToExcel({
        title: activeConfig.label,
        filename,
        columns,
        rows: [exampleRow],
      });
    } else {
      exportToCSV({ filename, columns, rows: [exampleRow] });
    }
    showToast(`Modèle ${format.toUpperCase()} téléchargé.`, 'success');
  };

  const mappedPreviewRows = useMemo(() => {
    if (!parsedData || !activeConfig) return [];
    return parsedData.rows.map((row) => {
      const out: Record<string, string> = {};
      for (const field of activeConfig.fields) {
        const srcCol = columnMap[field.key];
        out[field.key] = srcCol ? row[srcCol] ?? '' : '';
      }
      return out;
    });
  }, [parsedData, activeConfig, columnMap]);

  const missingRequired = useMemo(() => {
    if (!activeConfig) return [];
    return activeConfig.fields.filter((f) => f.required && !columnMap[f.key]);
  }, [activeConfig, columnMap]);

  const handleExecuteImport = async () => {
    if (!activeConfig || mappedPreviewRows.length === 0) return;
    if (missingRequired.length > 0) {
      showToast(
        `Associez les colonnes obligatoires : ${missingRequired.map((f) => f.label).join(', ')}.`,
        'error',
      );
      return;
    }

    setImporting(true);
    setReport(null);
    try {
      const res = await api.post<ImportReport>(`/import/${activeConfig.key}`, {
        rows: mappedPreviewRows,
        skipDuplicates,
      });
      setReport(res.data);
      if (res.data.importedCount > 0) {
        showToast(
          `${res.data.importedCount} entrée(s) importée(s) avec succès.`,
          'success',
        );
        onRefresh();
      } else {
        showToast('Aucune nouvelle entrée ajoutée (doublons ou erreurs).', 'info');
      }
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors de l’importation.'), 'error');
    } finally {
      setImporting(false);
    }
  };

  const runExport = async (
    key: string,
    format: 'pdf' | 'xls' | 'csv',
    build: () => Promise<{ title: string; subtitle?: string; filename: string; columns: string[]; rows: (string | number | null | undefined)[][] }>,
  ) => {
    setExportingKey(`${key}-${format}`);
    try {
      const payload = await build();
      if (payload.rows.length === 0) {
        showToast('Aucune donnée à exporter pour ce module.', 'info');
        return;
      }
      if (format === 'pdf') exportToPDF(payload);
      else if (format === 'xls') exportToExcel(payload);
      else exportToCSV({ filename: payload.filename, columns: payload.columns, rows: payload.rows });
      showToast(`Export ${format.toUpperCase()} généré (${payload.rows.length} lignes).`, 'success');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de générer l’export.'), 'error');
    } finally {
      setExportingKey(null);
    }
  };

  const todaySuffix = new Date().toISOString().slice(0, 10);

  const exportItems = [
    {
      key: 'clients',
      label: 'Clients',
      count: clients.length,
      description: 'Portefeuille complet avec codes, contacts, packs, montants et statuts.',
      build: async () => ({
        title: 'Liste des Clients',
        subtitle: `${clients.length} client(s) — Devise : ${devise}`,
        filename: `clients-${todaySuffix}`,
        columns: ['Code', 'Nom complet', 'Type', 'Entreprise', 'Téléphone', 'E-mail', 'Pack', 'Montant contrat', 'Payé', 'Statut paiement', 'Statut client'],
        rows: clients.map((c) => [
          c.codeClient,
          c.nomComplet,
          c.typeClient,
          c.nomEntreprise ?? '',
          c.telephone,
          c.email,
          c.packNom ?? '',
          c.montantContrat,
          c.totalPaye ?? 0,
          c.statutPaiement,
          c.statutClient,
        ]),
      }),
    },
    {
      key: 'personnels',
      label: 'Personnels Expert Digital',
      count: personnels.length,
      description: 'Équipe, postes, départements, contrats, salaires et statuts.',
      build: async () => ({
        title: 'Personnels Expert Digital',
        subtitle: `${personnels.length} collaborateur(s) — Devise : ${devise}`,
        filename: `personnels-${todaySuffix}`,
        columns: ['Nom', 'Prénom', 'Sexe', 'Téléphone', 'E-mail', 'Poste', 'Département', 'Contrat', 'Salaire mensuel', 'Recrutement', 'Statut'],
        rows: personnels.map((p) => [
          p.nom,
          p.prenom,
          p.sexe,
          p.telephone,
          p.email,
          p.poste,
          p.departement,
          p.typeContrat,
          p.salaireMensuel,
          formatDate(p.dateRecrutement, dateFormat),
          p.statut,
        ]),
      }),
    },
    {
      key: 'packs',
      label: 'Nos Packs',
      count: packs.length,
      description: 'Catalogue des offres, tarifs, durées et prestations incluses.',
      build: async () => ({
        title: 'Catalogue Nos Packs',
        subtitle: `${packs.length} pack(s) — Devise : ${devise}`,
        filename: `packs-${todaySuffix}`,
        columns: ['Numéro', 'Nom', 'Prix', 'Durée', 'Statut', 'Clients liés', 'Prestations'],
        rows: packs.map((p) => [
          p.numero,
          p.nom,
          p.prix,
          p.duree,
          p.statut,
          p.clientCount ?? 0,
          (p.prestations ?? []).join(' | '),
        ]),
      }),
    },
    {
      key: 'devis',
      label: 'Devis',
      count: devisList.length,
      description: 'Historique des devis émis avec HT, TVA, TTC et statuts.',
      build: async () => ({
        title: 'Devis',
        subtitle: `${devisList.length} devis — Devise : ${devise}`,
        filename: `devis-${todaySuffix}`,
        columns: ['Numéro', 'Client', 'Objet', 'Émission', 'Validité', 'Total HT', 'TVA', 'Total TTC', 'Statut'],
        rows: devisList.map((d) => [
          d.numero,
          d.clientNom,
          d.objet,
          formatDate(d.dateEmission, dateFormat),
          formatDate(d.dateValidite, dateFormat),
          d.totalHtApresRemise,
          d.montantTva,
          d.totalTtc,
          d.statut,
        ]),
      }),
    },
    {
      key: 'factures',
      label: 'Factures',
      count: factures.length,
      description: 'Facturation complète avec montants TTC, encaissés et échéances.',
      build: async () => ({
        title: 'Facturation',
        subtitle: `${factures.length} facture(s) — Devise : ${devise}`,
        filename: `factures-${todaySuffix}`,
        columns: ['Numéro', 'Client', 'Objet', 'Émission', 'Échéance', 'Total TTC', 'Payé', 'Reste dû', 'Statut'],
        rows: factures.map((f) => [
          f.numero,
          f.clientNom,
          f.objet,
          formatDate(f.dateEmission, dateFormat),
          formatDate(f.dateEcheance, dateFormat),
          f.totalTtc,
          f.montantPaye,
          Math.max(0, f.totalTtc - f.montantPaye),
          f.statut,
        ]),
      }),
    },
    {
      key: 'paiements',
      label: 'Paiements clients',
      count: paiements.length,
      description: 'Journal de tous les encaissements, modes de paiement et références.',
      build: async () => ({
        title: 'Paiements clients',
        subtitle: `${paiements.length} paiement(s) — Devise : ${devise}`,
        filename: `paiements-${todaySuffix}`,
        columns: ['Date', 'Client', 'Facture', 'Montant', 'Mode de paiement', 'Référence', 'Notes'],
        rows: paiements.map((p) => [
          formatDate(p.datePaiement, dateFormat),
          p.clientNom ?? '',
          p.factureNumero ?? '',
          p.montant,
          p.modePaiement,
          p.reference ?? '',
          p.notes ?? '',
        ]),
      }),
    },
    {
      key: 'finances',
      label: 'Finances (Revenus & Dépenses)',
      count: null as number | null,
      description: 'Grand livre consolidé des revenus et dépenses de l’agence.',
      build: async () => {
        const res = await api.get<FinanceSummaryResponse>('/finances', { params: { period: 'year' } });
        const list = res.data.transactions;
        return {
          title: 'Journal Financier (Année en cours)',
          subtitle: `${list.length} transaction(s) — Devise : ${devise}`,
          filename: `finances-${todaySuffix}`,
          columns: ['Date', 'Type', 'Catégorie', 'Libellé', 'Montant', 'Mode', 'Source', 'Référence'],
          rows: list.map((t) => [
            formatDate(t.dateTransaction, dateFormat),
            t.type,
            t.categorie,
            t.libelle,
            t.montant,
            t.modePaiement,
            t.source === 'paiement_client' ? 'Paiement client' : 'Manuel',
            t.reference ?? '',
          ]),
        };
      },
    },
    {
      key: 'evenements',
      label: 'Calendrier (Événements)',
      count: evenements.filter((e) => !e.source || e.source === 'evenement').length,
      description: 'Rendez-vous, réunions et échéances planifiés.',
      build: async () => {
        const list = evenements.filter((e) => !e.source || e.source === 'evenement');
        return {
          title: 'Calendrier des Événements',
          subtitle: `${list.length} événement(s)`,
          filename: `calendrier-${todaySuffix}`,
          columns: ['Date', 'Début', 'Fin', 'Titre', 'Type', 'Lieu', 'Client', 'Priorité', 'Statut'],
          rows: list.map((e) => [
            formatDate(e.dateEvenement, dateFormat),
            e.heureDebut ?? '',
            e.heureFin ?? '',
            e.titre,
            e.type,
            e.lieu ?? '',
            e.clientNom ?? '',
            e.priorite,
            e.statut,
          ]),
        };
      },
    },
    {
      key: 'documents',
      label: 'Documents (métadonnées)',
      count: documents.length,
      description: 'Inventaire des fichiers stockés par dossier et client.',
      build: async () => ({
        title: 'Inventaire des Documents',
        subtitle: `${documents.length} fichier(s)`,
        filename: `documents-${todaySuffix}`,
        columns: ['Nom', 'Fichier', 'Catégorie', 'Type MIME', 'Taille (Ko)', 'Client', 'Ajouté le'],
        rows: documents.map((d) => [
          d.nom,
          d.nomFichier,
          d.categorie,
          d.mimeType,
          Math.round(d.tailleOctets / 1024),
          d.clientNom ?? '',
          formatDate(d.createdAt, dateFormat),
        ]),
      }),
    },
    {
      key: 'marketing',
      label: 'Contenus Marketing IA',
      count: null as number | null,
      description: 'Publications sociales, contenus SEO et campagnes publicitaires générés.',
      build: async () => {
        const res = await api.get<{ items: MarketingContentRecord[] }>('/marketing');
        const list = res.data.items;
        return {
          title: 'Contenus Marketing IA',
          subtitle: `${list.length} contenu(s)`,
          filename: `marketing-ia-${todaySuffix}`,
          columns: ['Titre', 'Type', 'Plateforme', 'Client', 'Pack', 'Ton', 'Statut', 'Créé le'],
          rows: list.map((m) => [
            m.titre,
            m.type,
            m.plateforme ?? '',
            m.clientNom ?? 'Agence',
            m.packNom ?? '',
            m.ton,
            m.statut,
            formatDate(m.createdAt, dateFormat),
          ]),
        };
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('import')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
            activeTab === 'import'
              ? 'bg-[#2563EB] text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <Upload className="w-4 h-4" />
          Importer (Excel / CSV)
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('export')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
            activeTab === 'export'
              ? 'bg-[#2563EB] text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <Download className="w-4 h-4" />
          Exporter (PDF / Excel / CSV)
        </button>
      </div>

      {/* IMPORT TAB */}
      {activeTab === 'import' && (
        <>
          {!canImportAny ? (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex items-start gap-4">
              <Lock className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                  Importation réservée aux Administrateurs et Managers
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Vous pouvez toutefois exporter toutes les données de l’agence depuis l’onglet Exporter.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Step 1: Select Module & Template */}
              <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                      1. Choisir le module cible
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {activeConfig?.description}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadTemplate('xls')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#10B981]" />
                      Modèle Excel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadTemplate('csv')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#2563EB]" />
                      Modèle CSV
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {availableConfigs.map((cfg) => {
                    const isActive = cfg.key === selectedEntity;
                    return (
                      <button
                        key={cfg.key}
                        type="button"
                        onClick={() => handleEntityChange(cfg.key)}
                        className={`text-left px-3.5 py-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          isActive
                            ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/40 text-[#2563EB] dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        {cfg.label}
                      </button>
                    );
                  })}
                </div>

                {/* Step 2: Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void handleFileSelected(file);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
                    dragOver
                      ? 'border-[#2563EB] bg-blue-50/60 dark:bg-blue-950/20'
                      : 'border-slate-300 dark:border-slate-700 hover:border-[#2563EB]/60 bg-slate-50/50 dark:bg-slate-800/20'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv,.txt"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileSelected(file);
                    }}
                    className="hidden"
                  />
                  <Upload className="w-7 h-7 text-[#2563EB] mx-auto mb-2.5" />
                  <p className="text-sm font-medium text-[#111827] dark:text-white">
                    {parsing
                      ? 'Lecture du fichier en cours...'
                      : fileName
                      ? `Fichier sélectionné : ${fileName}`
                      : 'Glissez-déposez un fichier Excel (.xlsx, .xls) ou CSV ici'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    ou cliquez pour parcourir (maximum 500 lignes par importation)
                  </p>
                </div>

                {parsedData && (
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                    <span className="tabular-nums">
                      {parsedData.rows.length} ligne(s) détectée(s) · {parsedData.headers.length} colonne(s)
                    </span>
                    <button
                      type="button"
                      onClick={resetImport}
                      className="inline-flex items-center gap-1 text-[#EF4444] hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Retirer le fichier
                    </button>
                  </div>
                )}
              </div>

              {/* Step 3: Mapping & Preview */}
              {parsedData && activeConfig && (
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                        2. Correspondance des colonnes
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Les colonnes ont été associées automatiquement. Ajustez-les si nécessaire avant l’import.
                      </p>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                        className="w-4 h-4 accent-[#2563EB]"
                      />
                      Ignorer les doublons existants
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {activeConfig.fields.map((field) => (
                      <div key={field.key} className="space-y-1">
                        <label className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1">
                          <span>{field.label}</span>
                          {field.required && <span className="text-[#EF4444]">*</span>}
                        </label>
                        <select
                          value={columnMap[field.key] ?? ''}
                          onChange={(e) =>
                            setColumnMap((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#111827] dark:text-slate-100"
                        >
                          <option value="">— Ignorer —</option>
                          {parsedData.headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>

                  {missingRequired.length > 0 && (
                    <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        Colonnes obligatoires non associées :{' '}
                        <strong>{missingRequired.map((f) => f.label).join(', ')}</strong>
                      </span>
                    </div>
                  )}

                  {/* Preview table */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#111827] dark:text-white">
                      Aperçu des données ({Math.min(8, mappedPreviewRows.length)} premières lignes sur {mappedPreviewRows.length})
                    </p>
                    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500 dark:text-slate-400">
                          <tr>
                            <th className="px-3 py-2">#</th>
                            {activeConfig.fields
                              .filter((f) => f.required || columnMap[f.key])
                              .slice(0, 7)
                              .map((f) => (
                                <th key={f.key} className="px-3 py-2 whitespace-nowrap font-medium">
                                  {f.label}
                                </th>
                              ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {mappedPreviewRows.slice(0, 8).map((row, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-2 text-slate-400 tabular-nums">{idx + 1}</td>
                              {activeConfig.fields
                                .filter((f) => f.required || columnMap[f.key])
                                .slice(0, 7)
                                .map((f) => (
                                  <td
                                    key={f.key}
                                    className="px-3 py-2 text-slate-700 dark:text-slate-200 whitespace-nowrap max-w-[180px] truncate"
                                  >
                                    {row[f.key] || '—'}
                                  </td>
                                ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => void handleExecuteImport()}
                      disabled={importing || missingRequired.length > 0}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <span>
                        {importing
                          ? 'Importation en cours...'
                          : `Lancer l’importation (${mappedPreviewRows.length} lignes)`}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Import Report */}
              {report && (
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-[#10B981]" />
                    <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                      Rapport d’importation
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                      <p className="text-xs text-slate-500">Importées</p>
                      <p className="font-display text-xl font-bold text-[#10B981] tabular-nums">
                        {report.importedCount}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                      <p className="text-xs text-slate-500">Doublons ignorés</p>
                      <p className="font-display text-xl font-bold text-amber-600 tabular-nums">
                        {report.skippedCount}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                      <p className="text-xs text-slate-500">Erreurs de validation</p>
                      <p className="font-display text-xl font-bold text-[#EF4444] tabular-nums">
                        {report.errorCount}
                      </p>
                    </div>
                  </div>

                  {report.errors.length > 0 && (
                    <div className="max-h-48 overflow-y-auto rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50/50 dark:bg-red-950/20 p-3 space-y-1 text-xs text-[#EF4444]">
                      {report.errors.map((err, i) => (
                        <p key={i} className="tabular-nums">
                          <strong>Ligne {err.row} :</strong> {err.message}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* EXPORT TAB */}
      {activeTab === 'export' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {exportItems.map((item) => (
            <div
              key={item.key}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-white">
                    {item.label}
                  </h3>
                  {item.count !== null && (
                    <span className="text-xs font-semibold text-[#2563EB] tabular-nums">
                      {item.count}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {item.description}
                </p>
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={exportingKey === `${item.key}-pdf`}
                  onClick={() => void runExport(item.key, 'pdf', item.build)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5 text-[#EF4444]" />
                  PDF
                </button>
                <button
                  type="button"
                  disabled={exportingKey === `${item.key}-xls`}
                  onClick={() => void runExport(item.key, 'xls', item.build)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#10B981]" />
                  Excel
                </button>
                <button
                  type="button"
                  disabled={exportingKey === `${item.key}-csv`}
                  onClick={() => void runExport(item.key, 'csv', item.build)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-[#2563EB]" />
                  CSV
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
