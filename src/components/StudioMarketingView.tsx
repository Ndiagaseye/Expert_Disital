import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  Megaphone,
  Search as SearchIcon,
  Share2,
  FolderKanban,
  Copy,
  Check,
  FileDown,
  Pencil,
  Trash2,
  X,
  AlertTriangle,
  Globe,
  Clock,
  Lightbulb,
  Target,
  Lock,
} from 'lucide-react';
import jsPDF from 'jspdf';
import { api, extractApiError } from '../lib/api.ts';
import type {
  ClientRecord,
  MarketingContentRecord,
  MarketingContentStatut,
  MarketingContentType,
  PackRecord,
  ParametresRecord,
} from '../shared/types.ts';
import { formatCurrency, formatDateTime } from '../lib/format.ts';
import { AssistantMarkdown } from './ui/AssistantMarkdown.tsx';
import { Pagination } from './ui/Pagination.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface StudioMarketingViewProps {
  clients: ClientRecord[];
  packs: PackRecord[];
  parametres: ParametresRecord | null;
  canManage: boolean;
  devise: string;
  onRefreshGlobal?: () => void;
}

type ActiveTab = MarketingContentType | 'bibliotheque';

const PAGE_SIZE = 10;

const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors';

const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

const PLATFORMS_BY_TYPE: Record<MarketingContentType, string[]> = {
  publication: ['LinkedIn', 'Instagram', 'Facebook', 'X (Twitter)', 'TikTok'],
  seo: ['Article de blog', 'Page de service', 'Landing page', 'Guide complet'],
  campagne: ['Meta Ads (Facebook/Instagram)', 'Google Ads (Search)', 'LinkedIn Ads', 'TikTok Ads', 'Multi-canal'],
};

const TONES = ['Professionnel', 'Inspirant', 'Commercial', 'Pédagogique', 'Audacieux', 'Chaleureux'];

const OBJECTIVES_BY_TYPE: Record<MarketingContentType, string[]> = {
  publication: ['Notoriété & visibilité', 'Engagement & communauté', 'Génération de leads', 'Promotion d’une offre'],
  seo: ['Trafic organique qualifié', 'Conversion / prise de contact', 'Autorité & expertise', 'Positionnement local'],
  campagne: ['Génération de leads', 'Ventes & conversions', 'Notoriété locale', 'Trafic vers le site web'],
};

function typeDisplayLabel(type: MarketingContentType): string {
  if (type === 'publication') return 'Publication';
  if (type === 'seo') return 'Contenu SEO';
  return 'Campagne pub';
}

function statusDotColor(statut: MarketingContentStatut): string {
  if (statut === 'Publié') return 'bg-[#10B981]';
  if (statut === 'Validé') return 'bg-[#2563EB]';
  return 'bg-amber-500';
}

function statusTextColor(statut: MarketingContentStatut): string {
  if (statut === 'Publié') return 'text-[#10B981]';
  if (statut === 'Validé') return 'text-[#2563EB]';
  return 'text-amber-600 dark:text-amber-400';
}

function asciiPdf(text: string): string {
  return text
    .replace(/\u202f|\u00a0/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/[«»]/g, '"')
    .replace(/—|–/g, '-')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/•/g, '-');
}

function asStrArray(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
}

export function StudioMarketingView({
  clients,
  packs,
  parametres,
  canManage,
  devise,
  onRefreshGlobal,
}: StudioMarketingViewProps) {
  const { showToast } = useToast();
  const companyName = parametres?.nomEntreprise ?? 'EXPERT DIGITAL';

  const [activeTab, setActiveTab] = useState<ActiveTab>(canManage ? 'publication' : 'bibliotheque');
  const [items, setItems] = useState<MarketingContentRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Selected / active preview item per generator tab or modal
  const [selectedItem, setSelectedItem] = useState<MarketingContentRecord | null>(null);

  // Brief form state
  const [plateforme, setPlateforme] = useState(PLATFORMS_BY_TYPE.publication[0]);
  const [objectif, setObjectif] = useState(OBJECTIVES_BY_TYPE.publication[0]);
  const [ton, setTon] = useState(TONES[0]);
  const [cible, setCible] = useState('');
  const [motsCles, setMotsCles] = useState('');
  const [budgetEstime, setBudgetEstime] = useState('');
  const [clientId, setClientId] = useState('');
  const [packId, setPackId] = useState('');
  const [sujet, setSujet] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  // Library filters
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | MarketingContentType>('all');
  const [statutFilter, setStatutFilter] = useState<'all' | MarketingContentStatut>('all');
  const [page, setPage] = useState(1);

  // Edit modal
  const [editingItem, setEditingItem] = useState<MarketingContentRecord | null>(null);
  const [editForm, setEditForm] = useState({
    titre: '',
    contenu: '',
    statut: 'Brouillon' as MarketingContentStatut,
    clientId: '',
    packId: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirmation
  const [pendingDelete, setPendingDelete] = useState<MarketingContentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ items: MarketingContentRecord[] }>('/marketing');
      setItems(res.data.items);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger les contenus marketing.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  // Switch defaults cleanly when tab changes between generator types
  const handleTabChange = (next: ActiveTab) => {
    setActiveTab(next);
    setGenError(null);
    if (next !== 'bibliotheque') {
      setPlateforme(PLATFORMS_BY_TYPE[next][0]);
      setObjectif(OBJECTIVES_BY_TYPE[next][0]);
      const latestOfType = items.find((i) => i.type === next) ?? null;
      setSelectedItem(latestOfType);
    }
  };

  const stats = useMemo(() => {
    return {
      total: items.length,
      publications: items.filter((i) => i.type === 'publication').length,
      seo: items.filter((i) => i.type === 'seo').length,
      campagnes: items.filter((i) => i.type === 'campagne').length,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (typeFilter !== 'all' && i.type !== typeFilter) return false;
      if (statutFilter !== 'all' && i.statut !== statutFilter) return false;
      if (q) {
        const hay = `${i.titre} ${i.plateforme ?? ''} ${i.clientNom ?? ''} ${i.packNom ?? ''} ${i.motsCles ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, search, typeFilter, statutFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, typeFilter, statutFilter]);

  const paginatedItems = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredItems.slice(start, start + PAGE_SIZE);
  }, [filteredItems, page]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activeTab === 'bibliotheque' || !canManage) return;
    setGenerating(true);
    setGenError(null);
    try {
      const res = await api.post<{ item: MarketingContentRecord }>('/marketing/generate', {
        type: activeTab,
        sujet: sujet.trim(),
        plateforme,
        objectif,
        cible: cible.trim() || null,
        ton,
        motsCles: motsCles.trim() || null,
        budgetEstime: activeTab === 'campagne' && budgetEstime ? Number(budgetEstime) : null,
        clientId: clientId ? Number(clientId) : null,
        packId: packId ? Number(packId) : null,
      });
      setItems((prev) => [res.data.item, ...prev]);
      setSelectedItem(res.data.item);
      showToast(`${typeDisplayLabel(activeTab)} généré et enregistré avec succès.`, 'success');
      onRefreshGlobal?.();
    } catch (err) {
      const msg = extractApiError(err, 'Erreur lors de la génération marketing.');
      setGenError(msg);
      showToast(msg, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleQuickStatusChange = async (item: MarketingContentRecord, nextStatus: MarketingContentStatut) => {
    if (!canManage || item.statut === nextStatus) return;
    try {
      const res = await api.put<{ item: MarketingContentRecord }>(`/marketing/${item.id}`, {
        titre: item.titre,
        contenu: item.contenu,
        statut: nextStatus,
        clientId: item.clientId,
        packId: item.packId,
      });
      setItems((prev) => prev.map((x) => (x.id === item.id ? res.data.item : x)));
      if (selectedItem?.id === item.id) setSelectedItem(res.data.item);
      showToast(`Statut mis à jour : ${nextStatus}.`, 'success');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de modifier le statut.'), 'error');
    }
  };

  const openEditModal = (item: MarketingContentRecord) => {
    setEditingItem(item);
    setEditForm({
      titre: item.titre,
      contenu: item.contenu,
      statut: item.statut,
      clientId: item.clientId ? String(item.clientId) : '',
      packId: item.packId ? String(item.packId) : '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setSavingEdit(true);
    try {
      const res = await api.put<{ item: MarketingContentRecord }>(`/marketing/${editingItem.id}`, {
        titre: editForm.titre.trim(),
        contenu: editForm.contenu.trim(),
        statut: editForm.statut,
        clientId: editForm.clientId ? Number(editForm.clientId) : null,
        packId: editForm.packId ? Number(editForm.packId) : null,
      });
      setItems((prev) => prev.map((x) => (x.id === editingItem.id ? res.data.item : x)));
      if (selectedItem?.id === editingItem.id) setSelectedItem(res.data.item);
      setEditingItem(null);
      showToast('Contenu mis à jour.', 'success');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de sauvegarder les modifications.'), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/marketing/${pendingDelete.id}`);
      setItems((prev) => prev.filter((x) => x.id !== pendingDelete.id));
      if (selectedItem?.id === pendingDelete.id) setSelectedItem(null);
      showToast('Contenu supprimé.', 'success');
      setPendingDelete(null);
      onRefreshGlobal?.();
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer ce contenu.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleCopy = async (item: MarketingContentRecord) => {
    try {
      await navigator.clipboard.writeText(item.contenu);
      setCopiedId(item.id);
      showToast('Contenu copié dans le presse-papiers.', 'success');
      setTimeout(() => setCopiedId((curr) => (curr === item.id ? null : curr)), 2000);
    } catch {
      showToast('Impossible de copier automatiquement.', 'error');
    }
  };

  const handleExportPdf = (item: MarketingContentRecord) => {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 44;
    const maxWidth = pageWidth - margin * 2;

    doc.setFillColor(17, 24, 39);
    doc.rect(0, 0, pageWidth, 72, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(asciiPdf(companyName), margin, 30);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(203, 213, 225);
    doc.text(
      asciiPdf(
        `${typeDisplayLabel(item.type)}${item.plateforme ? ` - ${item.plateforme}` : ''} | Statut : ${item.statut}`,
      ),
      margin,
      48,
    );
    if (item.clientNom) {
      doc.text(asciiPdf(`Client : ${item.clientNom}`), margin, 61);
    }

    let y = 100;
    doc.setTextColor(17, 24, 39);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    const titleLines = doc.splitTextToSize(asciiPdf(item.titre), maxWidth) as string[];
    doc.text(titleLines, margin, y);
    y += titleLines.length * 18 + 12;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    for (const rawLine of asciiPdf(item.contenu).split('\n')) {
      const line = rawLine.trim();
      if (!line) {
        y += 8;
        continue;
      }
      const wrapped = doc.splitTextToSize(line, maxWidth) as string[];
      if (y + wrapped.length * 14 > pageHeight - 48) {
        doc.addPage();
        y = 48;
      }
      doc.text(wrapped, margin, y);
      y += wrapped.length * 14 + 2;
    }

    doc.save(`${item.type}-${item.id}.pdf`);
    showToast('Document PDF généré.', 'success');
  };

  const renderStructuredPreview = (item: MarketingContentRecord) => {
    const meta = item.metaJson ?? {};

    if (item.type === 'publication') {
      const hashtags = asStrArray(meta.hashtags);
      const meilleurMoment = typeof meta.meilleurMoment === 'string' ? meta.meilleurMoment : '';
      const ideeVisuel = typeof meta.ideeVisuel === 'string' ? meta.ideeVisuel : '';
      const variantes = asStrArray(meta.variantes);

      return (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-5 whitespace-pre-wrap text-sm text-[#111827] dark:text-slate-100 leading-relaxed">
            {item.contenu}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {meilleurMoment && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                <p className="text-xs font-semibold text-[#111827] dark:text-white flex items-center gap-1.5 mb-1">
                  <Clock className="w-3.5 h-3.5 text-[#2563EB]" />
                  Meilleur créneau
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">{meilleurMoment}</p>
              </div>
            )}
            {ideeVisuel && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                <p className="text-xs font-semibold text-[#111827] dark:text-white flex items-center gap-1.5 mb-1">
                  <Lightbulb className="w-3.5 h-3.5 text-[#2563EB]" />
                  Idée de visuel
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">{ideeVisuel}</p>
              </div>
            )}
          </div>

          {hashtags.length > 0 && (
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Hashtags</p>
              <p className="text-xs text-[#2563EB] dark:text-blue-400 leading-relaxed">
                {hashtags.join(' ')}
              </p>
            </div>
          )}

          {variantes.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#111827] dark:text-white">
                Variantes d’accroches alternatives
              </p>
              {variantes.map((v, idx) => (
                <div
                  key={idx}
                  className="text-xs text-slate-600 dark:text-slate-300 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                >
                  {v}
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (item.type === 'seo') {
      const metaTitle = typeof meta.metaTitle === 'string' ? meta.metaTitle : item.titre;
      const metaDescription = typeof meta.metaDescription === 'string' ? meta.metaDescription : '';
      const slug = typeof meta.slug === 'string' ? meta.slug : '';
      const motClePrincipal = typeof meta.motClePrincipal === 'string' ? meta.motClePrincipal : '';
      const motsClesSecondaires = asStrArray(meta.motsClesSecondaires);
      const intentionRecherche = typeof meta.intentionRecherche === 'string' ? meta.intentionRecherche : '';

      return (
        <div className="space-y-4">
          {/* Google SERP Preview */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950/60 p-4 space-y-1">
            <p className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5 mb-2">
              <Globe className="w-3.5 h-3.5" />
              Aperçu résultat de recherche
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {(parametres?.siteWeb || 'https://expertdigital.sn').replace(/\/$/, '')}/{slug}
            </p>
            <p className="text-base font-medium text-[#2563EB] dark:text-blue-400 leading-snug">
              {metaTitle}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {metaDescription}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <span className="text-slate-500 dark:text-slate-400">Mot-clé principal : </span>
              <span className="font-semibold text-[#111827] dark:text-white">{motClePrincipal || '—'}</span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <span className="text-slate-500 dark:text-slate-400">Intention : </span>
              <span className="font-semibold text-[#111827] dark:text-white">{intentionRecherche || '—'}</span>
            </div>
          </div>

          {motsClesSecondaires.length > 0 && (
            <div className="text-xs text-slate-600 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-300">Mots-clés secondaires : </span>
              {motsClesSecondaires.join(', ')}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/30 p-5">
            <AssistantMarkdown content={item.contenu} />
          </div>
        </div>
      );
    }

    // campagne
    const repartitionBudget = Array.isArray(meta.repartitionBudget)
      ? (meta.repartitionBudget as { canal: string; pourcentage: number; justification: string }[])
      : [];
    const annonces = Array.isArray(meta.annonces)
      ? (meta.annonces as { titre: string; textePrincipal: string; cta: string; format: string }[])
      : [];

    return (
      <div className="space-y-4">
        {repartitionBudget.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <p className="text-xs font-semibold text-[#111827] dark:text-white flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-[#2563EB]" />
              Répartition budgétaire recommandée
              {item.budgetEstime ? ` (${formatCurrency(item.budgetEstime, devise)})` : ''}
            </p>
            <div className="space-y-2.5">
              {repartitionBudget.map((b, idx) => {
                const amount =
                  item.budgetEstime && item.budgetEstime > 0
                    ? Math.round((item.budgetEstime * b.pourcentage) / 100)
                    : null;
                return (
                  <div key={idx} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-[#111827] dark:text-white">{b.canal}</span>
                      <span className="font-semibold text-[#2563EB] tabular-nums">
                        {b.pourcentage}%{amount !== null ? ` — ${formatCurrency(amount, devise)}` : ''}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-[#2563EB] rounded-full"
                        style={{ width: `${Math.min(100, Math.max(0, b.pourcentage))}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{b.justification}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {annonces.length > 0 && (
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-[#111827] dark:text-white">
              Variantes d’annonces prêtes à publier
            </p>
            <div className="grid grid-cols-1 gap-2.5">
              {annonces.map((a, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 p-4 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-[#111827] dark:text-white">{a.titre}</p>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {a.format}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {a.textePrincipal}
                  </p>
                  <p className="text-xs font-medium text-[#2563EB]">CTA : {a.cta}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/30 p-5">
          <AssistantMarkdown content={item.contenu} />
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Contenus créés</p>
            <Sparkles className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.total}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Publications sociales</p>
            <Share2 className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.publications}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Contenus SEO</p>
            <Globe className="w-4 h-4 text-[#10B981]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.seo}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Campagnes pub</p>
            <Megaphone className="w-4 h-4 text-[#2563EB]" />
          </div>
          <p className="mt-2 font-display text-2xl font-bold text-[#111827] dark:text-white tabular-nums">
            {stats.campagnes}
          </p>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {(
          [
            { id: 'publication', label: 'Publications', icon: Share2 },
            { id: 'seo', label: 'Contenus SEO', icon: Globe },
            { id: 'campagne', label: 'Campagnes publicitaires', icon: Megaphone },
            { id: 'bibliotheque', label: `Bibliothèque (${items.length})`, icon: FolderKanban },
          ] as { id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabChange(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Generator View */}
      {activeTab !== 'bibliotheque' && (
        <>
          {!canManage ? (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex items-start gap-4">
              <Lock className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                  Génération réservée aux Administrateurs et Managers
                </h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Vous pouvez consulter, copier et exporter tous les contenus générés dans l’onglet Bibliothèque.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Left Brief Form */}
              <form
                onSubmit={handleGenerate}
                className="xl:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
              >
                <div>
                  <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                    {activeTab === 'publication'
                      ? 'Brief de publication sociale'
                      : activeTab === 'seo'
                      ? 'Brief de contenu SEO'
                      : 'Brief de campagne publicitaire'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Liez éventuellement un client ou un pack pour personnaliser automatiquement le contenu.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass} htmlFor="mkt-client">
                      Client (optionnel)
                    </label>
                    <select
                      id="mkt-client"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">Pour l’agence</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nomComplet}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelClass} htmlFor="mkt-pack">
                      Pack lié (optionnel)
                    </label>
                    <select
                      id="mkt-pack"
                      value={packId}
                      onChange={(e) => setPackId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">Aucun pack</option>
                      {packs.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nom}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass} htmlFor="mkt-plateforme">
                      {activeTab === 'seo' ? 'Format de page' : 'Plateforme / Canal'}
                    </label>
                    <select
                      id="mkt-plateforme"
                      value={plateforme}
                      onChange={(e) => setPlateforme(e.target.value)}
                      className={inputClass}
                    >
                      {PLATFORMS_BY_TYPE[activeTab].map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelClass} htmlFor="mkt-ton">
                      Ton éditorial
                    </label>
                    <select
                      id="mkt-ton"
                      value={ton}
                      onChange={(e) => setTon(e.target.value)}
                      className={inputClass}
                    >
                      {TONES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className={labelClass} htmlFor="mkt-objectif">
                    Objectif principal
                  </label>
                  <select
                    id="mkt-objectif"
                    value={objectif}
                    onChange={(e) => setObjectif(e.target.value)}
                    className={inputClass}
                  >
                    {OBJECTIVES_BY_TYPE[activeTab].map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelClass} htmlFor="mkt-cible">
                    Audience cible
                  </label>
                  <input
                    id="mkt-cible"
                    type="text"
                    value={cible}
                    onChange={(e) => setCible(e.target.value)}
                    placeholder="Ex : PME, dirigeants e-commerce à Dakar..."
                    className={inputClass}
                  />
                </div>

                <div className={activeTab === 'campagne' ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
                  <div>
                    <label className={labelClass} htmlFor="mkt-kw">
                      Mots-clés {activeTab === 'seo' ? '(recommandé)' : '(optionnel)'}
                    </label>
                    <input
                      id="mkt-kw"
                      type="text"
                      value={motsCles}
                      onChange={(e) => setMotsCles(e.target.value)}
                      placeholder="Ex : agence digitale, SEO, site web"
                      className={inputClass}
                    />
                  </div>

                  {activeTab === 'campagne' && (
                    <div>
                      <label className={labelClass} htmlFor="mkt-budget">
                        Budget estimé ({devise})
                      </label>
                      <input
                        id="mkt-budget"
                        type="number"
                        min="0"
                        value={budgetEstime}
                        onChange={(e) => setBudgetEstime(e.target.value)}
                        placeholder="Ex : 250000"
                        className={`${inputClass} tabular-nums`}
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className={labelClass} htmlFor="mkt-sujet">
                    Sujet / Message clé *
                  </label>
                  <textarea
                    id="mkt-sujet"
                    rows={4}
                    required
                    value={sujet}
                    onChange={(e) => setSujet(e.target.value)}
                    placeholder={
                      activeTab === 'publication'
                        ? 'Ex : Annoncer le lancement de notre nouveau service de refonte web rapide pour les PME...'
                        : activeTab === 'seo'
                        ? 'Ex : Guide pratique pour choisir la meilleure agence digitale au Sénégal et booster ses ventes...'
                        : 'Ex : Campagne de lancement d’une offre d’audit SEO gratuit pour générer 30 leads qualifiés...'
                    }
                    className={inputClass}
                  />
                </div>

                {genError && (
                  <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 flex items-start gap-2 text-xs text-[#EF4444]">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{genError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={generating || sujet.trim().length < 5}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Sparkles className={`w-4 h-4 ${generating ? 'animate-pulse' : ''}`} />
                  {generating ? 'Génération en cours...' : 'Générer avec l’IA'}
                </button>
              </form>

              {/* Right Preview Panel */}
              <div className="xl:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden min-h-[460px] flex flex-col">
                {selectedItem && selectedItem.type === activeTab ? (
                  <>
                    <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                          {selectedItem.titre}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {selectedItem.plateforme || typeDisplayLabel(selectedItem.type)}
                          {selectedItem.clientNom ? ` · ${selectedItem.clientNom}` : ''}
                          {selectedItem.packNom ? ` · ${selectedItem.packNom}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selectedItem.statut}
                          onChange={(e) =>
                            void handleQuickStatusChange(
                              selectedItem,
                              e.target.value as MarketingContentStatut,
                            )
                          }
                          className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#111827] dark:text-slate-100"
                          aria-label="Statut du contenu"
                        >
                          <option value="Brouillon">Brouillon</option>
                          <option value="Validé">Validé</option>
                          <option value="Publié">Publié</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => void handleCopy(selectedItem)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {copiedId === selectedItem.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#10B981]" />
                              Copié
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copier
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleExportPdf(selectedItem)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          PDF
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditModal(selectedItem)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title="Modifier"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setPendingDelete(selectedItem)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          title="Supprimer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="p-6 flex-1 overflow-y-auto">
                      {renderStructuredPreview(selectedItem)}
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-[#2563EB]/10 flex items-center justify-center mb-3">
                      <Sparkles className="w-6 h-6 text-[#2563EB]" />
                    </div>
                    <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                      Prêt à générer votre contenu
                    </h3>
                    <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-md">
                      Complétez le brief à gauche et lancez la génération. Le résultat structuré sera automatiquement sauvegardé dans votre base de données.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Library Tab */}
      {activeTab === 'bibliotheque' && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <SearchIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un titre, client, canal..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | MarketingContentType)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100"
              aria-label="Filtrer par type"
            >
              <option value="all">Tous les types</option>
              <option value="publication">Publications</option>
              <option value="seo">Contenus SEO</option>
              <option value="campagne">Campagnes pub</option>
            </select>

            <select
              value={statutFilter}
              onChange={(e) => setStatutFilter(e.target.value as 'all' | MarketingContentStatut)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-[#111827] dark:text-slate-100"
              aria-label="Filtrer par statut"
            >
              <option value="all">Tous les statuts</option>
              <option value="Brouillon">Brouillon</option>
              <option value="Validé">Validé</option>
              <option value="Publié">Publié</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3">Titre</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Canal</th>
                  <th className="px-5 py-3">Client / Pack</th>
                  <th className="px-5 py-3">Statut</th>
                  <th className="px-5 py-3">Créé le</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                      Chargement de la bibliothèque...
                    </td>
                  </tr>
                ) : paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                      Aucun contenu marketing enregistré pour le moment.
                    </td>
                  </tr>
                ) : (
                  paginatedItems.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="px-5 py-3.5 max-w-[280px]">
                        <button
                          type="button"
                          onClick={() => setSelectedItem(item)}
                          className="font-medium text-[#111827] dark:text-white hover:text-[#2563EB] text-left truncate block w-full cursor-pointer"
                        >
                          {item.titre}
                        </button>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                        {typeDisplayLabel(item.type)}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                        {item.plateforme || '—'}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                        {item.clientNom || item.packNom || 'Agence'}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium ${statusTextColor(item.statut)}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${statusDotColor(item.statut)}`} />
                          {item.statut}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatDateTime(item.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleCopy(item)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="Copier"
                          >
                            {copiedId === item.id ? (
                              <Check className="w-4 h-4 text-[#10B981]" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportPdf(item)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="Export PDF"
                          >
                            <FileDown className="w-4 h-4" />
                          </button>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(item)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#2563EB] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Modifier"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDelete(item)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                                title="Supprimer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="px-5 pb-4">
            <Pagination
              page={page}
              totalItems={filteredItems.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </div>
        </div>
      )}

      {/* Preview Modal when opened from Library */}
      {activeTab === 'bibliotheque' && selectedItem && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-3xl max-h-[90vh] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white truncate">
                  {selectedItem.titre}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {typeDisplayLabel(selectedItem.type)}
                  {selectedItem.plateforme ? ` · ${selectedItem.plateforme}` : ''}
                  {selectedItem.clientNom ? ` · ${selectedItem.clientNom}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopy(selectedItem)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copier
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPdf(selectedItem)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Fermer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              {renderStructuredPreview(selectedItem)}
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingItem && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="animate-modal-in w-full max-w-2xl max-h-[90vh] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                Modifier le contenu
              </h3>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className={labelClass} htmlFor="edit-mkt-title">
                  Titre *
                </label>
                <input
                  id="edit-mkt-title"
                  type="text"
                  required
                  value={editForm.titre}
                  onChange={(e) => setEditForm((f) => ({ ...f, titre: e.target.value }))}
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelClass} htmlFor="edit-mkt-status">
                    Statut
                  </label>
                  <select
                    id="edit-mkt-status"
                    value={editForm.statut}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        statut: e.target.value as MarketingContentStatut,
                      }))
                    }
                    className={inputClass}
                  >
                    <option value="Brouillon">Brouillon</option>
                    <option value="Validé">Validé</option>
                    <option value="Publié">Publié</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="edit-mkt-client">
                    Client
                  </label>
                  <select
                    id="edit-mkt-client"
                    value={editForm.clientId}
                    onChange={(e) => setEditForm((f) => ({ ...f, clientId: e.target.value }))}
                    className={inputClass}
                  >
                    <option value="">Agence</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nomComplet}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="edit-mkt-pack">
                    Pack
                  </label>
                  <select
                    id="edit-mkt-pack"
                    value={editForm.packId}
                    onChange={(e) => setEditForm((f) => ({ ...f, packId: e.target.value }))}
                    className={inputClass}
                  >
                    <option value="">Aucun</option>
                    {packs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nom}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className={labelClass} htmlFor="edit-mkt-content">
                  Contenu *
                </label>
                <textarea
                  id="edit-mkt-content"
                  rows={12}
                  required
                  value={editForm.contenu}
                  onChange={(e) => setEditForm((f) => ({ ...f, contenu: e.target.value }))}
                  className={`${inputClass} font-mono text-xs leading-relaxed`}
                />
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  disabled={savingEdit}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white disabled:opacity-60 cursor-pointer"
                >
                  {savingEdit ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Supprimer ce contenu ?"
        description={
          pendingDelete
            ? `Le contenu « ${pendingDelete.titre} » sera définitivement supprimé de la bibliothèque.`
            : ''
        }
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => !deleting && setPendingDelete(null)}
      />
    </div>
  );
}
