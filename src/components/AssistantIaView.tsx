import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Plus,
  Send,
  Trash2,
  RefreshCw,
  Copy,
  Check,
  FileDown,
  MessageSquare,
  TrendingUp,
  AlertTriangle,
  Package,
  Wallet,
  Target,
  FileText,
  History,
  X,
} from 'lucide-react';
import jsPDF from 'jspdf';
import { api, extractApiError } from '../lib/api.ts';
import type {
  AiConversationRecord,
  AiMessageRecord,
  AiSnapshotMetrics,
  ParametresRecord,
} from '../shared/types.ts';
import { formatCurrency, formatDateTime } from '../lib/format.ts';
import { AssistantMarkdown } from './ui/AssistantMarkdown.tsx';
import { ConfirmDialog } from './ui/ConfirmDialog.tsx';
import { useToast } from './ui/Toast.tsx';

interface AssistantIaViewProps {
  parametres: ParametresRecord | null;
  refreshTick: number;
}

interface QuickPrompt {
  title: string;
  description: string;
  prompt: string;
  icon: React.ComponentType<{ className?: string }>;
}

const QUICK_PROMPTS: QuickPrompt[] = [
  {
    title: 'Diagnostic global',
    description: 'Bilan complet CA, trésorerie, clients et équipe.',
    prompt:
      'Fais un diagnostic global complet des performances actuelles de mon entreprise (chiffre d’affaires, trésorerie, clients, équipe, devis et facturation) avec les 3 priorités immédiates.',
    icon: TrendingUp,
  },
  {
    title: 'Risques & impayés',
    description: 'Identifier les factures en retard et soldes dus.',
    prompt:
      'Analyse les risques liés aux impayés et factures en retard. Présente les clients prioritaires à relancer dans un tableau et propose une stratégie de recouvrement concrète.',
    icon: AlertTriangle,
  },
  {
    title: 'Performance des packs',
    description: 'Comparer la rentabilité de nos offres.',
    prompt:
      'Analyse la performance de nos différents packs (nombre de clients, chiffre d’affaires généré, positionnement tarifaire) et recommande des optimisations commerciales.',
    icon: Package,
  },
  {
    title: 'Rentabilité & dépenses',
    description: 'Étudier la marge nette et les postes de charges.',
    prompt:
      'Évalue la rentabilité nette de l’agence, l’évolution mensuelle des revenus et dépenses sur les 6 derniers mois, ainsi que le poids de la masse salariale.',
    icon: Wallet,
  },
  {
    title: 'Devis & conversion',
    description: 'Optimiser le pipeline commercial.',
    prompt:
      'Analyse notre pipeline de devis (statuts, montants et taux de conversion) et propose des actions concrètes pour augmenter les signatures.',
    icon: FileText,
  },
  {
    title: 'Plan d’action 30 jours',
    description: 'Feuille de route chiffrée pour le mois à venir.',
    prompt:
      'Propose un plan d’action structuré sur 30 jours pour augmenter notre chiffre d’affaires encaissé, améliorer la marge et sécuriser la charge de l’équipe.',
    icon: Target,
  },
];

function asciiPdfText(text: string): string {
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

export function AssistantIaView({ parametres, refreshTick }: AssistantIaViewProps) {
  const { showToast } = useToast();

  const [metrics, setMetrics] = useState<AiSnapshotMetrics | null>(null);
  const [conversations, setConversations] = useState<AiConversationRecord[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AiMessageRecord[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingConv, setLoadingConv] = useState(false);

  const [input, setInput] = useState('');
  const [mode, setMode] = useState<'rapide' | 'approfondie'>('rapide');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AiConversationRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const devise = metrics?.devise ?? parametres?.devise ?? 'FCFA';
  const companyName = parametres?.nomEntreprise ?? 'EXPERT DIGITAL';

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await api.get<{
        metrics: AiSnapshotMetrics;
        conversations: AiConversationRecord[];
      }>('/ai/overview');
      setMetrics(res.data.metrics);
      setConversations(res.data.conversations);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de charger l’assistant IA.'), 'error');
    } finally {
      setLoadingOverview(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, refreshTick]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleSelectConversation = async (conv: AiConversationRecord) => {
    setActiveConvId(conv.id);
    setHistoryDrawerOpen(false);
    setErrorMsg(null);
    setLastFailedPrompt(null);
    setLoadingConv(true);
    try {
      const res = await api.get<{
        conversation: AiConversationRecord;
        messages: AiMessageRecord[];
      }>(`/ai/conversations/${conv.id}`);
      setMessages(res.data.messages);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible d’ouvrir cette analyse.'), 'error');
    } finally {
      setLoadingConv(false);
    }
  };

  const handleNewConversation = () => {
    setActiveConvId(null);
    setMessages([]);
    setErrorMsg(null);
    setLastFailedPrompt(null);
    setHistoryDrawerOpen(false);
    inputRef.current?.focus();
  };

  const handleSend = async (overridePrompt?: string) => {
    const prompt = (overridePrompt ?? input).trim();
    if (!prompt || sending) return;

    setSending(true);
    setErrorMsg(null);
    setLastFailedPrompt(null);
    if (!overridePrompt) setInput('');

    // Optimistic preview message
    const tempId = -Date.now();
    const optimisticUserMsg: AiMessageRecord = {
      id: tempId,
      conversationId: activeConvId ?? 0,
      role: 'user',
      content: prompt,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await api.post<{
        conversation: AiConversationRecord;
        userMessage: AiMessageRecord;
        assistantMessage: AiMessageRecord;
        metrics: AiSnapshotMetrics;
      }>('/ai/chat', {
        conversationId: activeConvId,
        message: prompt,
        mode,
      });

      setMetrics(res.data.metrics);
      setActiveConvId(res.data.conversation.id);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        res.data.userMessage,
        res.data.assistantMessage,
      ]);

      setConversations((prev) => {
        const without = prev.filter((c) => c.id !== res.data.conversation.id);
        return [res.data.conversation, ...without];
      });
    } catch (err) {
      // Remove optimistic message on failure and show clear real error
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      const msg = extractApiError(err, 'Erreur lors de la génération de l’analyse.');
      setErrorMsg(msg);
      setLastFailedPrompt(prompt);
      showToast(msg, 'error');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/ai/conversations/${pendingDelete.id}`);
      setConversations((prev) => prev.filter((c) => c.id !== pendingDelete.id));
      if (activeConvId === pendingDelete.id) {
        setActiveConvId(null);
        setMessages([]);
      }
      showToast('Analyse supprimée.', 'success');
      setPendingDelete(null);
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer cette analyse.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleCopy = async (m: AiMessageRecord) => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopiedId(m.id);
      showToast('Analyse copiée dans le presse-papiers.', 'success');
      setTimeout(() => setCopiedId((curr) => (curr === m.id ? null : curr)), 2000);
    } catch {
      showToast('Impossible de copier automatiquement.', 'error');
    }
  };

  const handleExportPdf = (m: AiMessageRecord) => {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 44;
    const maxWidth = pageWidth - margin * 2;

    // Header band
    doc.setFillColor(17, 24, 39);
    doc.rect(0, 0, pageWidth, 68, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(asciiPdfText(companyName), margin, 32);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(203, 213, 225);
    doc.text(
      asciiPdfText(`Analyse Strategique IA - Generee le ${formatDateTime(m.createdAt)}`),
      margin,
      49,
    );

    let y = 98;
    doc.setTextColor(17, 24, 39);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);

    const paragraphs = asciiPdfText(m.content).split('\n');
    for (const rawLine of paragraphs) {
      const line = rawLine.trim();
      if (!line) {
        y += 8;
        continue;
      }
      const isBullet = line.startsWith('- ');
      const wrapped = doc.splitTextToSize(line, isBullet ? maxWidth - 10 : maxWidth) as string[];
      if (y + wrapped.length * 14 > pageHeight - 50) {
        doc.addPage();
        y = 50;
      }
      doc.text(wrapped, isBullet ? margin + 10 : margin, y);
      y += wrapped.length * 14 + 2;
    }

    doc.save(`analyse-ia-${new Date().toISOString().slice(0, 10)}.pdf`);
    showToast('Analyse exportée en PDF.', 'success');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between lg:hidden">
          <span className="text-sm font-semibold text-[#111827] dark:text-white">Historique</span>
          <button
            type="button"
            onClick={() => setHistoryDrawerOpen(false)}
            className="p-1 text-slate-400 hover:text-slate-600"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={handleNewConversation}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Nouvelle analyse
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-1">
        <p className="px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Analyses récentes
        </p>
        {loadingOverview ? (
          <p className="px-2 py-4 text-xs text-slate-500">Chargement...</p>
        ) : conversations.length === 0 ? (
          <p className="px-2 py-6 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Aucune analyse enregistrée. Lancez votre première question pour démarrer.
          </p>
        ) : (
          conversations.map((conv) => {
            const isActive = activeConvId === conv.id;
            return (
              <div
                key={conv.id}
                className={`group flex items-center gap-2 px-2.5 py-2 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/40 text-[#2563EB] dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleSelectConversation(conv)}
                  className="flex-1 min-w-0 flex items-start gap-2 text-left cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-70" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium truncate">{conv.titre}</p>
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {formatDateTime(conv.updatedAt)}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingDelete(conv)}
                  title="Supprimer"
                  aria-label={`Supprimer ${conv.titre}`}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded text-slate-400 hover:text-[#EF4444] transition-opacity cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Live DB context summary inside sidebar */}
      {metrics && (
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-2 text-xs">
          <p className="font-semibold text-[#111827] dark:text-white flex items-center justify-between">
            <span>Données connectées</span>
            <span className="text-[#10B981] font-medium">Direct</span>
          </p>
          <div className="space-y-1 text-slate-600 dark:text-slate-400 tabular-nums">
            <div className="flex justify-between">
              <span>Clients actifs</span>
              <span className="font-medium text-[#111827] dark:text-white">
                {metrics.clientsActifs} / {metrics.clientsTotal}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Factures en retard</span>
              <span
                className={`font-medium ${
                  metrics.facturesEnRetard > 0
                    ? 'text-[#EF4444]'
                    : 'text-[#111827] dark:text-white'
                }`}
              >
                {metrics.facturesEnRetard}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Conversion devis</span>
              <span className="font-medium text-[#111827] dark:text-white">
                {metrics.tauxConversionDevis}%
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Live KPI strip */}
      {metrics && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">CA facturé / contrats</p>
            <p className="mt-1 font-display text-base sm:text-lg font-bold text-[#111827] dark:text-white tabular-nums truncate">
              {formatCurrency(metrics.caFactureTotal, devise)}
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total encaissé</p>
            <p className="mt-1 font-display text-base sm:text-lg font-bold text-[#10B981] tabular-nums truncate">
              {formatCurrency(metrics.caEncaisseTotal, devise)}
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Reste à encaisser</p>
            <p className="mt-1 font-display text-base sm:text-lg font-bold text-[#EF4444] tabular-nums truncate">
              {formatCurrency(metrics.resteAEncaisser, devise)}
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Bénéfice net ({metrics.margeNette}%)
            </p>
            <p
              className={`mt-1 font-display text-base sm:text-lg font-bold tabular-nums truncate ${
                metrics.beneficeNet >= 0 ? 'text-[#2563EB]' : 'text-[#EF4444]'
              }`}
            >
              {formatCurrency(metrics.beneficeNet, devise)}
            </p>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex h-[calc(100vh-248px)] min-h-[540px] relative">
        {/* Desktop History Sidebar */}
        <aside className="hidden lg:flex w-72 border-r border-slate-200 dark:border-slate-800 flex-col shrink-0">
          {sidebarContent}
        </aside>

        {/* Mobile History Drawer */}
        {historyDrawerOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-950/50"
              onClick={() => setHistoryDrawerOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full shadow-2xl flex flex-col">
              {sidebarContent}
            </aside>
          </div>
        )}

        {/* Chat Area */}
        <section className="flex-1 flex flex-col min-w-0">
          {/* Sub-header */}
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setHistoryDrawerOpen(true)}
                className="lg:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                aria-label="Ouvrir l’historique"
              >
                <History className="w-4 h-4" />
              </button>
              <div className="w-8 h-8 rounded-lg bg-[#2563EB]/10 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-[#2563EB]" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-[#111827] dark:text-white truncate">
                  Analyste stratégique {companyName}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  Connecté en temps réel aux données de l’entreprise
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden sm:inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70">
                <button
                  type="button"
                  onClick={() => setMode('rapide')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    mode === 'rapide'
                      ? 'bg-white dark:bg-slate-900 text-[#111827] dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Rapide
                </button>
                <button
                  type="button"
                  onClick={() => setMode('approfondie')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    mode === 'approfondie'
                      ? 'bg-white dark:bg-slate-900 text-[#111827] dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Approfondie
                </button>
              </div>

              <button
                type="button"
                onClick={() => void loadOverview()}
                disabled={loadingOverview}
                title="Actualiser les données de la base"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Actualiser les données"
              >
                <RefreshCw className={`w-4 h-4 ${loadingOverview ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Messages / Empty Welcome */}
          <div className="flex-1 overflow-y-auto px-5 py-6 space-y-5">
            {loadingConv ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                Chargement de l’analyse...
              </div>
            ) : messages.length === 0 ? (
              <div className="max-w-3xl mx-auto py-4 space-y-6">
                <div className="text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-[#2563EB]/10 flex items-center justify-center mx-auto">
                    <Sparkles className="w-6 h-6 text-[#2563EB]" />
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#111827] dark:text-white">
                    Que souhaitez-vous analyser aujourd’hui ?
                  </h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
                    Posez une question libre sur vos clients, revenus, dépenses, devis, factures ou équipe, ou sélectionnez une analyse rapide ci-dessous.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {QUICK_PROMPTS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.title}
                        type="button"
                        onClick={() => void handleSend(item.prompt)}
                        disabled={sending}
                        className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 hover:bg-white dark:hover:bg-slate-800 hover:border-[#2563EB]/40 transition-all cursor-pointer disabled:opacity-60 group"
                      >
                        <Icon className="w-4 h-4 text-[#2563EB] mb-2" />
                        <p className="text-sm font-semibold text-[#111827] dark:text-white group-hover:text-[#2563EB] transition-colors">
                          {item.title}
                        </p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          {item.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto space-y-5">
                {messages.map((m) =>
                  m.role === 'user' ? (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#2563EB] text-white px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap">
                        {m.content}
                      </div>
                    </div>
                  ) : (
                    <div key={m.id} className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-[#111827] dark:bg-slate-800 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0 rounded-2xl rounded-tl-sm border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 px-5 py-4">
                        <AssistantMarkdown content={m.content} />
                        <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="tabular-nums">{formatDateTime(m.createdAt)}</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCopy(m)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                            >
                              {copiedId === m.id ? (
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
                              onClick={() => handleExportPdf(m)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                            >
                              <FileDown className="w-3.5 h-3.5" />
                              Export PDF
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ),
                )}

                {sending && (
                  <div className="flex items-start gap-3">
                    <div className="w-8 h-8 rounded-lg bg-[#111827] dark:bg-slate-800 text-white flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4 animate-pulse" />
                    </div>
                    <div className="rounded-2xl rounded-tl-sm border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 px-4 py-3 text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-bounce" />
                      <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-bounce [animation-delay:120ms]" />
                      <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-bounce [animation-delay:240ms]" />
                      <span className="ml-1 text-xs">Analyse des données en cours...</span>
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-sm text-[#EF4444]">
                      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                      <span>{errorMsg}</span>
                    </div>
                    {lastFailedPrompt && (
                      <button
                        type="button"
                        onClick={() => void handleSend(lastFailedPrompt)}
                        className="text-xs font-semibold text-[#2563EB] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        Réessayer
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Composer */}
          <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="max-w-3xl mx-auto flex items-end gap-2.5"
            >
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ex : Quels sont mes clients les plus rentables ce trimestre ?"
                disabled={sending}
                className="flex-1 resize-none max-h-36 min-h-[44px] px-4 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 text-[#111827] dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] transition-colors disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="Envoyer la question"
                className="h-[44px] px-4 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Analyser</span>
              </button>
            </form>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Supprimer cette analyse ?"
        description={
          pendingDelete
            ? `La conversation « ${pendingDelete.titre} » et tous ses messages seront définitivement supprimés.`
            : ''
        }
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => !deleting && setPendingDelete(null)}
      />
    </div>
  );
}
