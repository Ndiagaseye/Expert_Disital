import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Upload,
  FileText,
  Receipt,
  FileSpreadsheet,
  Image as ImageIcon,
  File as FileIcon,
  Download,
  Eye,
  Pencil,
  Trash2,
  Search,
  X,
  HardDrive,
  FileSignature,
} from 'lucide-react';
import { api, extractApiError } from '../lib/api.ts';
import type {
  ClientRecord,
  DevisRecord,
  DocumentCategorie,
  DocumentRecord,
  FactureRecord,
  ParametresRecord,
} from '../shared/types.ts';
import { formatCurrency, formatDate } from '../lib/format.ts';
import { exportDevisPDF } from '../lib/devisPdf.ts';
import { exportFacturePDF } from '../lib/facturePdf.ts';
import { StatusLabel } from './ui/StatusText.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface DocumentsViewProps {
  documents: DocumentRecord[];
  clients: ClientRecord[];
  devisList: DevisRecord[];
  factures: FactureRecord[];
  parametres: ParametresRecord | null;
  canManage: boolean;
  devise: string;
  dateFormat: string;
  onRefresh: () => Promise<void>;
}

const CATEGORIES: DocumentCategorie[] = [
  'Contrats',
  'Devis',
  'Factures',
  'Fichiers clients',
  'Autres',
];

const MAX_FILE_BYTES = 3_500_000;
const ACCEPTED_EXT = '.pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.xls,.xlsx,.csv,.txt';

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Ko';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

function getFileIcon(mimeType: string) {
  if (mimeType === 'application/pdf') return FileText;
  if (mimeType.startsWith('image/')) return ImageIcon;
  if (
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    mimeType === 'text/csv'
  ) {
    return FileSpreadsheet;
  }
  return FileIcon;
}

function inferMimeType(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv',
    txt: 'text/plain',
  };
  return map[ext] ?? '';
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Impossible de lire ce fichier.'));
    reader.readAsDataURL(file);
  });
}

type ViewTab = 'stockage' | 'devis_auto' | 'factures_auto';

export function DocumentsView({
  documents,
  clients,
  devisList,
  factures,
  parametres,
  canManage,
  devise,
  dateFormat,
  onRefresh,
}: DocumentsViewProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<ViewTab>('stockage');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [filterClient, setFilterClient] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Upload state
  const [dragActive, setDragActive] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [uploadNom, setUploadNom] = useState('');
  const [uploadCat, setUploadCat] = useState<DocumentCategorie>('Contrats');
  const [uploadClient, setUploadClient] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [uploading, setUploading] = useState(false);

  // Edit metadata modal
  const [editTarget, setEditTarget] = useState<DocumentRecord | null>(null);
  const [editNom, setEditNom] = useState('');
  const [editCat, setEditCat] = useState<DocumentCategorie>('Fichiers clients');
  const [editClient, setEditClient] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Inline preview modal (PDF / image)
  const [previewDoc, setPreviewDoc] = useState<DocumentRecord | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  const stats = useMemo(() => {
    const totalBytes = documents.reduce((acc, d) => acc + Number(d.tailleOctets || 0), 0);
    const contratsCount = documents.filter((d) => d.categorie === 'Contrats').length;
    const categoryCounts = new Map<string, number>();
    for (const c of CATEGORIES) categoryCounts.set(c, 0);
    for (const d of documents) {
      categoryCounts.set(d.categorie, (categoryCounts.get(d.categorie) ?? 0) + 1);
    }
    return {
      totalFiles: documents.length,
      contratsCount,
      autoCount: devisList.length + factures.length,
      totalBytes,
      categoryCounts,
    };
  }, [documents, devisList.length, factures.length]);

  const filteredDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return documents.filter((d) => {
      if (selectedCategory !== 'ALL' && d.categorie !== selectedCategory) return false;
      if (filterClient && String(d.clientId ?? '') !== filterClient) return false;
      if (q) {
        const hay = `${d.nom} ${d.nomFichier} ${d.categorie} ${d.clientNom ?? ''} ${d.clientCode ?? ''} ${d.description ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [documents, selectedCategory, filterClient, query]);

  const filteredDevis = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devisList.filter((d) => {
      if (filterClient && String(d.clientId ?? '') !== filterClient) return false;
      if (q) {
        const hay = `${d.numero} ${d.clientNom} ${d.clientEntreprise ?? ''} ${d.objet}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devisList, filterClient, query]);

  const filteredFactures = useMemo(() => {
    const q = query.trim().toLowerCase();
    return factures.filter((f) => {
      if (filterClient && String(f.clientId ?? '') !== filterClient) return false;
      if (q) {
        const hay = `${f.numero} ${f.clientNom} ${f.clientEntreprise ?? ''} ${f.objet}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [factures, filterClient, query]);

  const activeItemsCount =
    activeTab === 'stockage'
      ? filteredDocs.length
      : activeTab === 'devis_auto'
        ? filteredDevis.length
        : filteredFactures.length;

  const paginatedDocs = useMemo(
    () => filteredDocs.slice((page - 1) * pageSize, page * pageSize),
    [filteredDocs, page],
  );
  const paginatedDevis = useMemo(
    () => filteredDevis.slice((page - 1) * pageSize, page * pageSize),
    [filteredDevis, page],
  );
  const paginatedFactures = useMemo(
    () => filteredFactures.slice((page - 1) * pageSize, page * pageSize),
    [filteredFactures, page],
  );

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size === 0) {
      showToast('Ce fichier est vide.', 'error');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showToast('Fichier trop volumineux (maximum 3,5 Mo).', 'error');
      return;
    }
    const mime = inferMimeType(file);
    if (!mime) {
      showToast('Format non pris en charge (PDF, images, Word, Excel, CSV, TXT).', 'error');
      return;
    }
    setPendingFile(file);
    if (!uploadNom.trim()) {
      setUploadNom(file.name.replace(/\.[^.]+$/, ''));
    }
  };

  const resetUpload = () => {
    setPendingFile(null);
    setUploadNom('');
    setUploadDesc('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !pendingFile) {
      showToast('Veuillez sélectionner un fichier à téléverser.', 'error');
      return;
    }
    const mimeType = inferMimeType(pendingFile);
    setUploading(true);
    try {
      const contenuBase64 = await readFileAsBase64(pendingFile);
      await api.post('/documents', {
        nom: uploadNom.trim() || pendingFile.name,
        nomFichier: pendingFile.name,
        categorie: uploadCat,
        mimeType,
        tailleOctets: pendingFile.size,
        contenuBase64,
        clientId: uploadClient ? Number(uploadClient) : null,
        description: uploadDesc.trim() || null,
      });
      showToast(`Document ajouté dans « ${uploadCat} ».`, 'success');
      resetUpload();
      setActiveTab('stockage');
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Erreur lors du téléversement du fichier.'), 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (doc: DocumentRecord) => {
    try {
      const res = await api.get(`/documents/${doc.id}/download`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.nomFichier;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de télécharger ce fichier.'), 'error');
    }
  };

  const handlePreview = async (doc: DocumentRecord) => {
    const canInline = doc.mimeType === 'application/pdf' || doc.mimeType.startsWith('image/');
    if (!canInline) {
      await handleDownload(doc);
      return;
    }
    setPreviewDoc(doc);
    setLoadingPreview(true);
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    try {
      const res = await api.get(`/documents/${doc.id}/download`, {
        params: { inline: '1' },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data as Blob);
      setPreviewBlobUrl(url);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible d’afficher l’aperçu.'), 'error');
      setPreviewDoc(null);
    } finally {
      setLoadingPreview(false);
    }
  };

  const closePreview = () => {
    if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    setPreviewBlobUrl(null);
    setPreviewDoc(null);
  };

  const openEditModal = (doc: DocumentRecord) => {
    setEditTarget(doc);
    setEditNom(doc.nom);
    setEditCat(doc.categorie);
    setEditClient(doc.clientId ? String(doc.clientId) : '');
    setEditDesc(doc.description ?? '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    try {
      await api.put(`/documents/${editTarget.id}`, {
        nom: editNom.trim(),
        categorie: editCat,
        clientId: editClient ? Number(editClient) : null,
        description: editDesc.trim() || null,
      });
      showToast('Informations du document mises à jour.', 'success');
      setEditTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de modifier ce document.'), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/documents/${deleteTarget.id}`);
      showToast('Document supprimé définitivement.', 'success');
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer ce document.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Fichiers stockés</p>
            <FolderOpen className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.totalFiles}
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Contrats archivés</p>
            <FileSignature className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.contratsCount}
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Devis & factures PDF</p>
            <Receipt className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#2563EB] tabular-nums">
            {stats.autoCount}
          </p>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Espace utilisé</p>
            <HardDrive className="w-4 h-4 text-slate-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {formatBytes(stats.totalBytes)}
          </p>
        </div>
      </div>

      {/* Upload Form */}
      {canManage ? (
        <form
          onSubmit={handleUpload}
          className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center gap-2.5 pb-4 border-b border-slate-200 dark:border-slate-800">
            <Upload className="w-5 h-5 text-[#2563EB]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                Ajouter un document
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Stockez vos contrats signés, devis, factures scannées et fichiers clients en toute sécurité (max 3,5 Mo par fichier).
              </p>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              pickFile(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${
              dragActive
                ? 'border-[#2563EB] bg-blue-50/50 dark:bg-blue-950/20'
                : 'border-slate-200 dark:border-slate-700 hover:border-[#2563EB]/60 hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_EXT}
              className="hidden"
              onChange={(e) => pickFile(e.target.files?.[0])}
            />
            {pendingFile ? (
              <div className="flex flex-col items-center gap-1.5">
                <FileText className="w-7 h-7 text-[#2563EB]" />
                <p className="text-sm font-semibold text-[#111827] dark:text-white">
                  {pendingFile.name}
                </p>
                <p className="text-xs text-slate-500 tabular-nums">
                  {formatBytes(pendingFile.size)} · Cliquer pour remplacer
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1.5">
                <Upload className="w-7 h-7 text-slate-400" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  Glissez-déposez un fichier ici ou <span className="text-[#2563EB]">parcourez</span>
                </p>
                <p className="text-xs text-slate-400">
                  PDF, PNG, JPG, WEBP, Word, Excel, CSV, TXT — 3,5 Mo max
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Nom du document *</label>
              <input
                type="text"
                required
                value={uploadNom}
                onChange={(e) => setUploadNom(e.target.value)}
                placeholder="Ex. Contrat annuel — Société Teranga"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Dossier / Catégorie</label>
              <select
                value={uploadCat}
                onChange={(e) => setUploadCat(e.target.value as DocumentCategorie)}
                className={inputClass}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Client associé (optionnel)</label>
              <select
                value={uploadClient}
                onChange={(e) => setUploadClient(e.target.value)}
                className={inputClass}
              >
                <option value="">Document interne / Général</option>
                {clients.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.codeClient} – {c.nomComplet}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className={labelClass}>Description / Notes</label>
              <input
                type="text"
                value={uploadDesc}
                onChange={(e) => setUploadDesc(e.target.value)}
                placeholder="Version, date de signature, remarques..."
                className={inputClass}
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2.5">
            {pendingFile && (
              <button
                type="button"
                onClick={resetUpload}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Retirer
              </button>
            )}
            <button
              type="submit"
              disabled={uploading || !pendingFile}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              {uploading ? 'Téléversement...' : 'Enregistrer le fichier'}
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-5 py-4 text-sm text-slate-600 dark:text-slate-400">
          Consultation en lecture seule : seul un{' '}
          <strong className="text-slate-900 dark:text-white">Administrateur</strong> ou{' '}
          <strong className="text-slate-900 dark:text-white">Gestionnaire</strong> peut téléverser ou supprimer des documents.
        </div>
      )}

      {/* Main Document Browser */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Top tabs */}
        <div className="px-5 pt-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6">
            {(
              [
                { id: 'stockage', label: `Fichiers archivés (${documents.length})` },
                { id: 'devis_auto', label: `Devis générés (${devisList.length})` },
                { id: 'factures_auto', label: `Factures générées (${factures.length})` },
              ] as { id: ViewTab; label: string }[]
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  setPage(1);
                }}
                className={`pb-3 text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === t.id
                    ? 'border-[#2563EB] text-[#2563EB]'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Category folder strip (only on archived files tab) */}
        {activeTab === 'stockage' && (
          <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 bg-slate-50/50 dark:bg-slate-800/20">
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('ALL');
                setPage(1);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                selectedCategory === 'ALL'
                  ? 'bg-[#111827] dark:bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50'
              }`}
            >
              Tous ({documents.length})
            </button>
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setSelectedCategory(cat);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  selectedCategory === cat
                    ? 'bg-[#111827] dark:bg-[#2563EB] text-white'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50'
                }`}
              >
                {cat} ({stats.categoryCounts.get(cat) ?? 0})
              </button>
            ))}
          </div>
        )}

        {/* Search + Client filter */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Rechercher un document, client, numéro..."
              className={`${inputClass} pl-9`}
            />
          </div>
          <select
            value={filterClient}
            onChange={(e) => {
              setFilterClient(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} w-auto`}
            aria-label="Filtrer par client"
          >
            <option value="">Tous les clients</option>
            {clients.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.codeClient} – {c.nomComplet}
              </option>
            ))}
          </select>
        </div>

        {/* Table 1: Uploaded files */}
        {activeTab === 'stockage' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">Document</th>
                  <th className="px-4 py-3 whitespace-nowrap">Dossier</th>
                  <th className="px-4 py-3 whitespace-nowrap">Client</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Taille</th>
                  <th className="px-4 py-3 whitespace-nowrap">Ajouté le</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedDocs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-500">
                      {documents.length === 0
                        ? 'Aucun fichier archivé pour le moment. Téléversez vos contrats, devis signés ou fichiers clients ci-dessus.'
                        : 'Aucun document ne correspond à votre recherche.'}
                    </td>
                  </tr>
                ) : (
                  paginatedDocs.map((doc) => {
                    const Icon = getFileIcon(doc.mimeType);
                    const canInline =
                      doc.mimeType === 'application/pdf' || doc.mimeType.startsWith('image/');
                    return (
                      <tr
                        key={doc.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3 max-w-[300px]">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                              <Icon className="w-4 h-4 text-[#2563EB]" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-[#111827] dark:text-white truncate">
                                {doc.nom}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {doc.nomFichier}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {doc.categorie}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {doc.clientNom ? (
                            <span>
                              {doc.clientNom}{' '}
                              {doc.clientCode && (
                                <span className="font-mono text-[10px] text-slate-400">
                                  ({doc.clientCode})
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-400">Interne</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {formatBytes(doc.tailleOctets)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {formatDate(doc.createdAt, dateFormat)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {canInline && (
                              <button
                                type="button"
                                onClick={() => void handlePreview(doc)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                title="Aperçu"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDownload(doc)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#10B981] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                              title="Télécharger"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(doc)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                  title="Modifier / Déplacer"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(doc)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                  title="Supprimer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Table 2: Auto-synced Devis PDFs */}
        {activeTab === 'devis_auto' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">Numéro</th>
                  <th className="px-4 py-3 whitespace-nowrap">Client</th>
                  <th className="px-4 py-3 whitespace-nowrap">Objet</th>
                  <th className="px-4 py-3 whitespace-nowrap">Émission</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Total TTC</th>
                  <th className="px-4 py-3 whitespace-nowrap">Statut</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedDevis.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                      Aucun devis généré pour le moment.
                    </td>
                  </tr>
                ) : (
                  paginatedDevis.map((d) => (
                    <tr
                      key={d.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[#2563EB] whitespace-nowrap">
                        {d.numero}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#111827] dark:text-white whitespace-nowrap">
                        {d.clientEntreprise || d.clientNom}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-[260px] truncate">
                        {d.objet}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatDate(d.dateEmission, dateFormat)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                        {formatCurrency(d.totalTtc, devise)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusLabel status={d.statut} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => exportDevisPDF(d, parametres, dateFormat)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          PDF
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Table 3: Auto-synced Factures PDFs */}
        {activeTab === 'factures_auto' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">Numéro</th>
                  <th className="px-4 py-3 whitespace-nowrap">Client</th>
                  <th className="px-4 py-3 whitespace-nowrap">Objet</th>
                  <th className="px-4 py-3 whitespace-nowrap">Émission</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Total TTC</th>
                  <th className="px-4 py-3 whitespace-nowrap">Statut</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedFactures.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                      Aucune facture générée pour le moment.
                    </td>
                  </tr>
                ) : (
                  paginatedFactures.map((f) => (
                    <tr
                      key={f.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[#2563EB] whitespace-nowrap">
                        {f.numero}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#111827] dark:text-white whitespace-nowrap">
                        {f.clientEntreprise || f.clientNom}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-[260px] truncate">
                        {f.objet}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatDate(f.dateEmission, dateFormat)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                        {formatCurrency(f.totalTtc, devise)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusLabel status={f.statut} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => exportFacturePDF(f, parametres, dateFormat)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          PDF
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="px-5 pb-4">
          <Pagination
            page={page}
            totalItems={activeItemsCount}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      </div>

      {/* Inline Preview Modal */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-4xl h-[85vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 bg-[#111827] text-white flex items-center justify-between shrink-0">
              <div className="min-w-0 pr-4">
                <p className="text-xs text-blue-300">{previewDoc.categorie}</p>
                <h3 className="font-display text-sm font-bold truncate">{previewDoc.nom}</h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownload(previewDoc)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Télécharger
                </button>
                <button
                  type="button"
                  onClick={closePreview}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-auto">
              {loadingPreview || !previewBlobUrl ? (
                <div className="flex flex-col items-center gap-2 text-slate-500 text-sm">
                  <div className="w-7 h-7 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
                  <span>Chargement de l’aperçu...</span>
                </div>
              ) : previewDoc.mimeType === 'application/pdf' ? (
                <iframe
                  src={previewBlobUrl}
                  title={previewDoc.nom}
                  className="w-full h-full border-0"
                />
              ) : (
                <img
                  src={previewBlobUrl}
                  alt={previewDoc.nom}
                  className="max-w-full max-h-full object-contain p-4"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editTarget && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveEdit}
            className="animate-modal-in w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#111827] dark:text-white">
                Modifier le document
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className={labelClass}>Nom du document *</label>
                <input
                  type="text"
                  required
                  value={editNom}
                  onChange={(e) => setEditNom(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Dossier / Catégorie</label>
                <select
                  value={editCat}
                  onChange={(e) => setEditCat(e.target.value as DocumentCategorie)}
                  className={inputClass}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>Client associé</label>
                <select
                  value={editClient}
                  onChange={(e) => setEditClient(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Document interne / Général</option>
                  {clients.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.codeClient} – {c.nomComplet}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>Description</label>
                <textarea
                  rows={2}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/40 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white disabled:opacity-60 cursor-pointer"
              >
                {savingEdit ? 'Sauvegarde...' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Supprimer ce document ?"
        description={
          deleteTarget
            ? `Cette action supprimera définitivement « ${deleteTarget.nom} » (${deleteTarget.nomFichier}).`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
