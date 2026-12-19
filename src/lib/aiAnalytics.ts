import { db } from '../db/index.ts';
import {
  clients,
  devis,
  documents,
  evenements,
  factures,
  packs,
  paiements,
  parametres,
  personnels,
  prestations,
  transactionsFinancieres,
} from '../db/schema.ts';
import type { AiSnapshotMetrics } from '../shared/types.ts';

function fmtAmount(value: number, devise: string): string {
  const num = Math.round(Number.isFinite(value) ? value : 0);
  const formatted = num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${formatted} ${devise}`;
}

function monthKey(dateStr: string | Date | null | undefined): string | null {
  if (!dateStr) return null;
  if (typeof dateStr === 'string') {
    if (dateStr.length >= 7 && /^\d{4}-\d{2}/.test(dateStr)) {
      return dateStr.slice(0, 7);
    }
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return `${dateStr.getFullYear()}-${String(dateStr.getMonth() + 1).padStart(2, '0')}`;
}

function buildLastMonths(count: number): { key: string; label: string }[] {
  const months: { key: string; label: string }[] = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
    months.push({ key, label });
  }
  return months;
}

export interface CompanyAnalyticsSnapshot {
  metrics: AiSnapshotMetrics;
  systemInstruction: string;
}

export async function buildCompanyAnalyticsSnapshot(): Promise<CompanyAnalyticsSnapshot> {
  const [
    paramRows,
    personnelRows,
    packRows,
    clientRows,
    prestationRows,
    devisRows,
    factureRows,
    paiementRows,
    transactionRows,
    evenementRows,
    documentRows,
  ] = await Promise.all([
    db.select().from(parametres).limit(1),
    db.select().from(personnels),
    db.select().from(packs),
    db.select().from(clients),
    db.select().from(prestations),
    db.select().from(devis),
    db.select().from(factures),
    db.select().from(paiements),
    db.select().from(transactionsFinancieres),
    db.select().from(evenements),
    db
      .select({
        id: documents.id,
        categorie: documents.categorie,
        tailleOctets: documents.tailleOctets,
      })
      .from(documents),
  ]);

  const company = paramRows[0];
  const nomEntreprise = company?.nomEntreprise ?? 'EXPERT DIGITAL';
  const devise = company?.devise ?? 'FCFA';
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentMonth = todayStr.slice(0, 7);
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevMonth = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;

  // 1. Personnels
  const personnelsTotal = personnelRows.length;
  const personnelsActifs = personnelRows.filter((p) => p.statut === 'Actif').length;
  const personnelsConge = personnelRows.filter((p) => p.statut === 'En congé').length;
  const personnelsSuspendus = personnelRows.filter((p) => p.statut === 'Suspendu').length;
  const masseSalariale = personnelRows
    .filter((p) => p.statut !== 'Suspendu')
    .reduce((acc, p) => acc + Number(p.salaireMensuel || 0), 0);

  const deptCounts = new Map<string, number>();
  for (const p of personnelRows) {
    deptCounts.set(p.departement, (deptCounts.get(p.departement) ?? 0) + 1);
  }

  // 2. Packs
  const packMap = new Map(packRows.map((p) => [p.id, p]));
  const packClientCounts = new Map<number, number>();
  const packRevenue = new Map<number, number>();
  for (const c of clientRows) {
    if (c.packId) {
      packClientCounts.set(c.packId, (packClientCounts.get(c.packId) ?? 0) + 1);
      packRevenue.set(c.packId, (packRevenue.get(c.packId) ?? 0) + Number(c.montantContrat || 0));
    }
  }

  // 3. Paiements per client
  const paidByClient = new Map<number, number>();
  let caEncaisseTotal = 0;
  let encaisseMois = 0;
  let encaisseMoisPrec = 0;
  const paymentByMode = new Map<string, number>();

  for (const p of paiementRows) {
    const m = Number(p.montant || 0);
    caEncaisseTotal += m;
    paidByClient.set(p.clientId, (paidByClient.get(p.clientId) ?? 0) + m);
    paymentByMode.set(p.modePaiement, (paymentByMode.get(p.modePaiement) ?? 0) + m);
    const mk = monthKey(p.datePaiement);
    if (mk === currentMonth) encaisseMois += m;
    if (mk === prevMonth) encaisseMoisPrec += m;
  }

  // 4. Clients
  const clientsTotal = clientRows.length;
  const clientsActifs = clientRows.filter((c) => c.statutClient === 'Actif').length;
  const clientsEnAttente = clientRows.filter((c) => c.statutClient === 'En attente').length;
  const clientsInactifs = clientRows.filter((c) => c.statutClient === 'Inactif').length;
  const clientsEntreprises = clientRows.filter((c) => c.typeClient === 'Entreprise').length;
  const clientsParticuliers = clientRows.filter((c) => c.typeClient === 'Particulier').length;
  const caContractuelTotal = clientRows.reduce((acc, c) => acc + Number(c.montantContrat || 0), 0);

  const clientsAvecSolde = clientRows
    .map((c) => {
      const contrat = Number(c.montantContrat || 0);
      const paye = paidByClient.get(c.id) ?? 0;
      const reste = Math.max(0, contrat - paye);
      return {
        nom: c.nomComplet,
        entreprise: c.nomEntreprise,
        statut: c.statutClient,
        statutPaiement: c.statutPaiement,
        pack: c.packId ? packMap.get(c.packId)?.nom ?? '—' : 'Aucun',
        contrat,
        paye,
        reste,
      };
    });

  const topClientsByCa = [...clientsAvecSolde]
    .sort((a, b) => b.contrat - a.contrat)
    .slice(0, 6);

  const topUnpaidClients = [...clientsAvecSolde]
    .filter((c) => c.reste > 0)
    .sort((a, b) => b.reste - a.reste)
    .slice(0, 6);

  // 5. Prestations
  const prestEnCours = prestationRows.filter((p) => p.statut === 'En cours').length;
  const prestTerminees = prestationRows.filter((p) => p.statut === 'Terminée').length;
  const prestPlanifiees = prestationRows.filter((p) => p.statut === 'Planifiée').length;
  const prestPause = prestationRows.filter((p) => p.statut === 'En pause').length;

  // 6. Devis
  const devisByStatus = new Map<string, number>();
  let devisTotalTtc = 0;
  let devisAcceptesCount = 0;
  let devisAcceptesTtc = 0;
  let devisEnCours = 0;

  for (const d of devisRows) {
    devisByStatus.set(d.statut, (devisByStatus.get(d.statut) ?? 0) + 1);
    const ttc = Number(d.totalTtc || 0);
    devisTotalTtc += ttc;
    if (d.statut === 'Accepté') {
      devisAcceptesCount++;
      devisAcceptesTtc += ttc;
    }
    if (d.statut === 'Brouillon' || d.statut === 'Envoyé') {
      devisEnCours++;
    }
  }
  const tauxConversionDevis =
    devisRows.length > 0 ? Math.round((devisAcceptesCount / devisRows.length) * 100) : 0;

  // 7. Facturation
  const factureByStatus = new Map<string, number>();
  let caFactureTotal = 0;
  let facturesPayeesTotal = 0;
  let resteFacturesTotal = 0;
  const facturesEnRetardList: {
    numero: string;
    clientNom: string;
    echeance: string;
    reste: number;
  }[] = [];

  for (const f of factureRows) {
    factureByStatus.set(f.statut, (factureByStatus.get(f.statut) ?? 0) + 1);
    if (f.statut === 'Annulée') continue;
    const ttc = Number(f.totalTtc || 0);
    const paye = Number(f.montantPaye || 0);
    const reste = Math.max(0, ttc - paye);
    caFactureTotal += ttc;
    facturesPayeesTotal += paye;
    resteFacturesTotal += reste;
    const isOverdue = f.statut === 'En retard' || (reste > 0 && f.dateEcheance < todayStr && f.statut !== 'Brouillon');
    if (isOverdue) {
      facturesEnRetardList.push({
        numero: f.numero,
        clientNom: f.clientNom,
        echeance: f.dateEcheance,
        reste,
      });
    }
  }
  facturesEnRetardList.sort((a, b) => b.reste - a.reste);

  // Use client contract balance or invoice balance cleanly for overall pending metric
  const resteAEncaisser = Math.max(resteFacturesTotal, Math.max(0, caContractuelTotal - caEncaisseTotal));

  // 8. Finances (revenus = paiements clients + transactions 'Revenu', dépenses = transactions 'Dépense')
  const revenusManuels = transactionRows
    .filter((t) => t.type === 'Revenu')
    .reduce((acc, t) => acc + Number(t.montant || 0), 0);
  const depensesTotal = transactionRows
    .filter((t) => t.type === 'Dépense')
    .reduce((acc, t) => acc + Number(t.montant || 0), 0);
  const revenusTotal = caEncaisseTotal + revenusManuels;
  const beneficeNet = revenusTotal - depensesTotal;
  const margeNette = revenusTotal > 0 ? Math.round((beneficeNet / revenusTotal) * 1000) / 10 : 0;

  const depensesByCat = new Map<string, number>();
  for (const t of transactionRows) {
    if (t.type === 'Dépense') {
      depensesByCat.set(t.categorie, (depensesByCat.get(t.categorie) ?? 0) + Number(t.montant || 0));
    }
  }

  // Monthly 6-month trend
  const last6 = buildLastMonths(6);
  const monthlySeries = last6.map(({ key, label }) => {
    const revPay = paiementRows
      .filter((p) => monthKey(p.datePaiement) === key)
      .reduce((acc, p) => acc + Number(p.montant || 0), 0);
    const revMan = transactionRows
      .filter((t) => t.type === 'Revenu' && monthKey(t.dateTransaction) === key)
      .reduce((acc, t) => acc + Number(t.montant || 0), 0);
    const dep = transactionRows
      .filter((t) => t.type === 'Dépense' && monthKey(t.dateTransaction) === key)
      .reduce((acc, t) => acc + Number(t.montant || 0), 0);
    const rev = revPay + revMan;
    return { label, revenus: rev, depenses: dep, benefice: rev - dep };
  });

  // 9. Upcoming events (next 14 days)
  const in14 = new Date(now.getTime() + 14 * 86400_000);
  const in14Str = `${in14.getFullYear()}-${String(in14.getMonth() + 1).padStart(2, '0')}-${String(in14.getDate()).padStart(2, '0')}`;
  const upcomingEvents = evenementRows
    .filter((e) => e.statut !== 'Annulé' && e.statut !== 'Terminé' && e.dateEvenement >= todayStr && e.dateEvenement <= in14Str)
    .sort((a, b) => a.dateEvenement.localeCompare(b.dateEvenement))
    .slice(0, 8);

  // 10. Documents summary
  const docByCat = new Map<string, number>();
  for (const d of documentRows) {
    docByCat.set(d.categorie, (docByCat.get(d.categorie) ?? 0) + 1);
  }

  const metrics: AiSnapshotMetrics = {
    devise,
    clientsTotal,
    clientsActifs,
    personnelsTotal,
    personnelsActifs,
    masseSalariale,
    caFactureTotal: caFactureTotal > 0 ? caFactureTotal : caContractuelTotal,
    caEncaisseTotal,
    resteAEncaisser,
    revenusTotal,
    depensesTotal,
    beneficeNet,
    margeNette,
    facturesEnRetard: facturesEnRetardList.length,
    devisEnCours,
    tauxConversionDevis,
    updatedAt: now.toISOString(),
  };

  // Build crisp, factual French context prompt for Gemini
  const lines: string[] = [
    `Tu es l'assistant IA stratégique et analyste financier intégré à la plateforme de gestion **${nomEntreprise}** (agence digitale et marketing numérique).`,
    `Date d'analyse : ${todayStr}. Devise de référence : ${devise}.`,
    ``,
    `Règles strictes :`,
    `- Réponds exclusivement en français professionnel, clair, concis et actionnable.`,
    `- Base-toi UNIQUEMENT sur les données réelles ci-dessous issues de la base PostgreSQL de l'entreprise. N'invente jamais de chiffres absents.`,
    `- Utilise un format Markdown propre : titres courts (##, ###), listes à puces, chiffres en gras, et tableaux Markdown lorsque c'est pertinent.`,
    `- Mets systématiquement en avant les points forts, les risques concrets (impayés, baisse de marge, échéances) et des recommandations chiffrées et priorisées.`,
    `- Si une donnée n'est pas disponible (ex: 0 transaction ou aucun historique pour un mois), précise-le honnêtement sans extrapoler.`,
    ``,
    `=== INSTANTANÉ TEMPS RÉEL DE L'ENTREPRISE ===`,
    ``,
    `## 1. Synthèse Financière & Trésorerie`,
    `- CA contractuel total (portefeuille clients) : ${fmtAmount(caContractuelTotal, devise)}`,
    `- CA facturé TTC (hors factures annulées) : ${fmtAmount(caFactureTotal, devise)} (encaissé sur factures : ${fmtAmount(facturesPayeesTotal, devise)}, reste sur factures : ${fmtAmount(resteFacturesTotal, devise)})`,
    `- Total paiements clients encaissés : ${fmtAmount(caEncaisseTotal, devise)} (${paiementRows.length} paiements)`,
    `- Encaissements mois en cours (${currentMonth}) : ${fmtAmount(encaisseMois, devise)} | Mois précédent (${prevMonth}) : ${fmtAmount(encaisseMoisPrec, devise)}`,
    `- Revenus totaux consolidés (paiements clients + revenus manuels ${fmtAmount(revenusManuels, devise)}) : ${fmtAmount(revenusTotal, devise)}`,
    `- Dépenses totales enregistrées : ${fmtAmount(depensesTotal, devise)}`,
    `- Bénéfice net consolidé : ${fmtAmount(beneficeNet, devise)} | Marge nette : ${margeNette}%`,
    `- Reste global à encaisser estimé : ${fmtAmount(resteAEncaisser, devise)}`,
    `- Répartition encaissements par mode : ${Array.from(paymentByMode.entries()).map(([k, v]) => `${k}: ${fmtAmount(v, devise)}`).join(' | ') || 'Aucun'}`,
    `- Dépenses par catégorie : ${Array.from(depensesByCat.entries()).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${fmtAmount(v, devise)}`).join(' | ') || 'Aucune dépense enregistrée'}`,
    ``,
    `## 2. Évolution Mensuelle (6 derniers mois)`,
    ...monthlySeries.map(
      (m) => `- ${m.label} : Revenus ${fmtAmount(m.revenus, devise)} | Dépenses ${fmtAmount(m.depenses, devise)} | Bénéfice ${fmtAmount(m.benefice, devise)}`,
    ),
    ``,
    `## 3. Clients (${clientsTotal} au total)`,
    `- Statuts : ${clientsActifs} actifs, ${clientsEnAttente} en attente, ${clientsInactifs} inactifs`,
    `- Typologie : ${clientsEntreprises} entreprises, ${clientsParticuliers} particuliers`,
    `- Top clients par contrat : ${topClientsByCa.map((c) => `${c.nom}${c.entreprise ? ` (${c.entreprise})` : ''} — ${fmtAmount(c.contrat, devise)} [payé: ${fmtAmount(c.paye, devise)}, pack: ${c.pack}]`).join(' ; ') || 'Aucun'}`,
    `- Principaux soldes impayés : ${topUnpaidClients.map((c) => `${c.nom} : reste ${fmtAmount(c.reste, devise)} (${c.statutPaiement})`).join(' ; ') || 'Aucun solde impayé'}`,
    ``,
    `## 4. Nos Packs (${packRows.length})`,
    ...packRows.map(
      (p) => `- ${p.numero} ${p.nom} : ${fmtAmount(Number(p.prix || 0), devise)} / ${p.duree} | Statut : ${p.statut} | ${packClientCounts.get(p.id) ?? 0} client(s) | CA contrats : ${fmtAmount(packRevenue.get(p.id) ?? 0, devise)}`,
    ),
    ``,
    `## 5. Prestations (${prestationRows.length})`,
    `- En cours : ${prestEnCours} | Planifiées : ${prestPlanifiees} | En pause : ${prestPause} | Terminées : ${prestTerminees}`,
    ``,
    `## 6. Devis (${devisRows.length})`,
    `- Répartition : ${Array.from(devisByStatus.entries()).map(([k, v]) => `${k}: ${v}`).join(' | ') || 'Aucun'}`,
    `- Montant total TTC : ${fmtAmount(devisTotalTtc, devise)} | Acceptés : ${devisAcceptesCount} (${fmtAmount(devisAcceptesTtc, devise)}) | Taux de conversion : ${tauxConversionDevis}%`,
    ``,
    `## 7. Facturation (${factureRows.length})`,
    `- Répartition : ${Array.from(factureByStatus.entries()).map(([k, v]) => `${k}: ${v}`).join(' | ') || 'Aucune'}`,
    `- Factures en retard (${facturesEnRetardList.length}) : ${facturesEnRetardList.slice(0, 8).map((f) => `${f.numero} (${f.clientNom}) : reste ${fmtAmount(f.reste, devise)}, échéance ${f.echeance}`).join(' ; ') || 'Aucune facture en retard'}`,
    ``,
    `## 8. Équipe & Masse salariale (${personnelsTotal} membres)`,
    `- Actifs : ${personnelsActifs} | En congé : ${personnelsConge} | Suspendus : ${personnelsSuspendus}`,
    `- Masse salariale mensuelle (hors suspendus) : ${fmtAmount(masseSalariale, devise)}`,
    `- Départements : ${Array.from(deptCounts.entries()).map(([k, v]) => `${k}: ${v}`).join(' | ') || 'Aucun'}`,
    ``,
    `## 9. Agenda (14 prochains jours : ${upcomingEvents.length} événement(s))`,
    ...(upcomingEvents.length > 0
      ? upcomingEvents.map((e) => `- ${e.dateEvenement} (${e.type}, priorité ${e.priorite}) : ${e.titre}`)
      : ['- Aucun événement à venir dans les 14 prochains jours']),
    ``,
    `## 10. Documents stockés (${documentRows.length})`,
    `- Catégories : ${Array.from(docByCat.entries()).map(([k, v]) => `${k}: ${v}`).join(' | ') || 'Aucun'}`,
  ];

  return {
    metrics,
    systemInstruction: lines.join('\n'),
  };
}
