export type AppRole = 'admin' | 'gestionnaire' | 'collaborateur';

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  role: AppRole;
  telephone?: string | null;
  poste?: string | null;
  isActive?: boolean;
  lastLoginAt?: string | null;
  isInvited?: boolean;
  createdAt?: string;
}

export interface PersonnelRecord {
  id: number;
  photoUrl: string | null;
  nom: string;
  prenom: string;
  sexe: 'Homme' | 'Femme' | 'Autre';
  dateNaissance: string | null;
  telephone: string;
  email: string;
  adresse: string | null;
  poste: string;
  departement: string;
  dateRecrutement: string;
  typeContrat: 'CDI' | 'CDD' | 'Freelance' | 'Stage' | 'Consultant';
  salaireMensuel: number;
  statut: 'Actif' | 'En congé' | 'Suspendu';
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PackRecord {
  id: number;
  numero: string;
  slug: string;
  nom: string;
  icone: string;
  description: string;
  prestations: string[];
  prix: number;
  duree: string;
  statut: 'Disponible' | 'Indisponible';
  isDefault: boolean;
  clientCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ClientRecord {
  id: number;
  codeClient: string;
  photoUrl: string | null;
  nomComplet: string;
  typeClient: 'Particulier' | 'Entreprise';
  telephone: string;
  email: string;
  adresse: string | null;
  secteurActivite: string | null;
  nomEntreprise: string | null;
  packId: number | null;
  packNom?: string | null;
  packNumero?: string | null;
  packPrix?: number | null;
  packDuree?: string | null;
  dateSouscription: string;
  dateDebut: string | null;
  dateFin: string | null;
  montantContrat: number;
  totalPaye?: number;
  modePaiement: string;
  statutPaiement: 'Payé' | 'Partiellement payé' | 'Impayé';
  statutClient: 'Actif' | 'En attente' | 'Inactif';
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PrestationRecord {
  id: number;
  clientId: number;
  packId: number | null;
  packNom?: string | null;
  titre: string;
  statut: 'Planifiée' | 'En cours' | 'En pause' | 'Terminée';
  dateDebut: string;
  dateFin: string | null;
  notes: string | null;
  createdAt: string;
}

export interface PaiementRecord {
  id: number;
  clientId: number;
  clientNom?: string | null;
  clientCode?: string | null;
  clientEntreprise?: string | null;
  factureId?: number | null;
  factureNumero?: string | null;
  montant: number;
  datePaiement: string;
  modePaiement: string;
  reference: string | null;
  notes: string | null;
  createdAt: string;
}

export interface ActiviteRecord {
  id: number;
  clientId: number | null;
  clientNom: string;
  action: string;
  typePrestation: string;
  statut: string;
  userId?: number | null;
  userNom?: string | null;
  userEmail?: string | null;
  userRole?: AppRole | null;
  userPhotoUrl?: string | null;
  dateActivite: string;
}

export type NotificationCategorie = 'client' | 'echeance' | 'tache' | 'facture' | 'systeme';
export type NotificationType = 'info' | 'success' | 'warning' | 'danger';

export interface NotificationRecord {
  id: number;
  titre: string;
  message: string;
  type: NotificationType;
  categorie?: NotificationCategorie;
  lienSection?: NavSection | null;
  dedupKey?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ParametresRecord {
  id: number;
  nomEntreprise: string;
  logoUrl: string | null;
  adresse: string;
  telephone: string;
  email: string;
  siteWeb: string;
  description: string;
  devise: string;
  formatDate: string;
  notificationsActives: boolean;
  themeDefaut: 'light' | 'dark';
  updatedAt: string;
}

export interface ClientDetailResponse {
  client: ClientRecord;
  prestations: PrestationRecord[];
  paiements: PaiementRecord[];
  activites: ActiviteRecord[];
}

export type DashboardPeriod = 'today' | 'week' | 'month' | 'year' | 'custom';

export interface DashboardResponse {
  kpis: {
    totalPersonnels: { value: number; change: number };
    totalClients: { value: number; change: number };
    totalPacks: { value: number; change: number };
    clientsActifs: { value: number; change: number };
    nouveauxClients: { value: number; change: number };
    chiffreAffairesTotal: { value: number; change: number };
    chiffreAffairesMois: { value: number; change: number };
    prestationsEnCours: { value: number; change: number };
  };
  charts: {
    revenueByMonth: { month: string; ca: number; encaisse: number }[];
    clientsByPack: { name: string; numero: string; count: number; percentage: number }[];
    newClientsByMonth: { month: string; count: number; prevCount: number }[];
    packPerformance: { name: string; clients: number; ca: number }[];
  };
  recentActivities: ActiviteRecord[];
}

export interface ReportSummaryResponse {
  type: string;
  periodLabel: string;
  generatedAt: string;
  metrics: { label: string; value: string }[];
  columns: string[];
  rows: (string | number)[][];
  chartData: { name: string; value: number; secondary?: number }[];
}

export type EvenementType = 'Rendez-vous' | 'Réunion' | 'Échéance';
export type EvenementStatut = 'Planifié' | 'Confirmé' | 'Terminé' | 'Annulé';
export type EvenementPriorite = 'Basse' | 'Normale' | 'Haute';

export interface EvenementRecord {
  id: number;
  titre: string;
  type: EvenementType;
  dateEvenement: string;
  heureDebut: string | null;
  heureFin: string | null;
  journeeEntiere: boolean;
  lieu: string | null;
  description: string | null;
  clientId: number | null;
  clientNom?: string | null;
  personnelId: number | null;
  personnelNom?: string | null;
  priorite: EvenementPriorite;
  statut: EvenementStatut;
  source?: 'evenement' | 'contrat' | 'prestation';
  createdAt?: string;
  updatedAt?: string;
}

export type DevisStatut = 'Brouillon' | 'Envoyé' | 'Accepté' | 'Refusé' | 'Expiré';

export interface DevisLigneRecord {
  id?: number;
  packId: number | null;
  designation: string;
  description: string | null;
  quantite: number;
  prixUnitaire: number;
  totalLigne: number;
  ordre?: number;
}

export interface DevisRecord {
  id: number;
  numero: string;
  clientId: number | null;
  clientNom: string;
  clientEmail: string | null;
  clientTelephone: string | null;
  clientEntreprise: string | null;
  clientAdresse: string | null;
  objet: string;
  dateEmission: string;
  dateValidite: string;
  remisePourcent: number;
  tvaPourcent: number;
  sousTotalHt: number;
  montantRemise: number;
  totalHtApresRemise: number;
  montantTva: number;
  totalTtc: number;
  conditions: string | null;
  notes: string | null;
  statut: DevisStatut;
  lignes: DevisLigneRecord[];
  createdAt?: string;
  updatedAt?: string;
}

export type FactureStatut =
  | 'Brouillon'
  | 'Émise'
  | 'Payée'
  | 'Partiellement payée'
  | 'En retard'
  | 'Annulée';

export interface FactureLigneRecord {
  id?: number;
  packId: number | null;
  designation: string;
  description: string | null;
  quantite: number;
  prixUnitaire: number;
  totalLigne: number;
  ordre?: number;
}

export interface FactureRecord {
  id: number;
  numero: string;
  devisId: number | null;
  devisNumero: string | null;
  clientId: number | null;
  clientNom: string;
  clientEmail: string | null;
  clientTelephone: string | null;
  clientEntreprise: string | null;
  clientAdresse: string | null;
  objet: string;
  dateEmission: string;
  dateEcheance: string;
  modePaiement: string;
  remisePourcent: number;
  tvaPourcent: number;
  sousTotalHt: number;
  montantRemise: number;
  totalHtApresRemise: number;
  montantTva: number;
  totalTtc: number;
  montantPaye: number;
  datePaiement: string | null;
  conditions: string | null;
  notes: string | null;
  statut: FactureStatut;
  lignes: FactureLigneRecord[];
  createdAt?: string;
  updatedAt?: string;
}

export type FinanceType = 'Revenu' | 'Dépense';

export interface FinanceTransactionRecord {
  id: number;
  type: FinanceType;
  categorie: string;
  libelle: string;
  montant: number;
  dateTransaction: string;
  modePaiement: string;
  reference: string | null;
  clientId: number | null;
  clientNom?: string | null;
  notes: string | null;
  source?: 'manuel' | 'paiement_client';
  createdAt?: string;
}

export interface FinanceSummaryResponse {
  periodLabel: string;
  kpis: {
    revenusTotal: number;
    revenusPaiementsClients: number;
    revenusManuels: number;
    depensesTotal: number;
    beneficeNet: number;
    margeNette: number;
    nombreTransactions: number;
  };
  charts: {
    monthlySeries: { month: string; revenus: number; depenses: number; benefice: number }[];
    depensesParCategorie: { name: string; value: number; percentage: number }[];
    revenusParCategorie: { name: string; value: number }[];
  };
  transactions: FinanceTransactionRecord[];
}

export type DocumentCategorie =
  | 'Contrats'
  | 'Devis'
  | 'Factures'
  | 'Fichiers clients'
  | 'Autres';

export interface DocumentRecord {
  id: number;
  nom: string;
  nomFichier: string;
  categorie: DocumentCategorie;
  mimeType: string;
  tailleOctets: number;
  clientId: number | null;
  clientNom?: string | null;
  clientCode?: string | null;
  devisId: number | null;
  factureId: number | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiConversationRecord {
  id: number;
  titre: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessageRecord {
  id: number;
  conversationId: number;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface AiSnapshotMetrics {
  devise: string;
  clientsTotal: number;
  clientsActifs: number;
  personnelsTotal: number;
  personnelsActifs: number;
  masseSalariale: number;
  caFactureTotal: number;
  caEncaisseTotal: number;
  resteAEncaisser: number;
  revenusTotal: number;
  depensesTotal: number;
  beneficeNet: number;
  margeNette: number;
  facturesEnRetard: number;
  devisEnCours: number;
  tauxConversionDevis: number;
  updatedAt: string;
}

export type MarketingContentType = 'publication' | 'seo' | 'campagne';
export type MarketingContentStatut = 'Brouillon' | 'Validé' | 'Publié';

export interface MarketingContentRecord {
  id: number;
  type: MarketingContentType;
  plateforme: string | null;
  titre: string;
  objectif: string | null;
  cible: string | null;
  ton: string;
  motsCles: string | null;
  budgetEstime: number | null;
  contenu: string;
  metaJson: Record<string, unknown> | null;
  clientId: number | null;
  clientNom?: string | null;
  packId: number | null;
  packNom?: string | null;
  statut: MarketingContentStatut;
  createdAt: string;
  updatedAt: string;
}

export type ProjetStatut = 'Planifié' | 'En cours' | 'En pause' | 'Terminé' | 'Annulé';
export type ProjetPriorite = 'Basse' | 'Normale' | 'Haute' | 'Critique';
export type ProjetTacheStatut = 'À faire' | 'En cours' | 'En revue' | 'Terminée';
export type ProjetTachePriorite = 'Basse' | 'Normale' | 'Haute' | 'Urgente';

export interface ProjetTacheRecord {
  id: number;
  projetId: number | null;
  projetNom?: string | null;
  projetCode?: string | null;
  clientId?: number | null;
  clientNom?: string | null;
  titre: string;
  description?: string | null;
  assigneeId: number | null;
  assigneeNom?: string | null;
  assigneeEmail?: string | null;
  assigneePoste?: string | null;
  assigneePhotoUrl?: string | null;
  echeance: string | null;
  priorite: ProjetTachePriorite;
  statut: ProjetTacheStatut;
  ordre?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface ProjetRecord {
  id: number;
  codeProjet: string;
  nom: string;
  description: string | null;
  clientId: number | null;
  clientNom?: string | null;
  clientEntreprise?: string | null;
  packId: number | null;
  packNom?: string | null;
  responsableId: number | null;
  responsableNom?: string | null;
  budget: number;
  depense: number;
  dateDebut: string;
  dateFinPrevue: string;
  dateFinReelle: string | null;
  avancement: number;
  priorite: ProjetPriorite;
  statut: ProjetStatut;
  tachesTotal?: number;
  tachesTerminees?: number;
  createdAt: string;
  updatedAt: string;
}

export type BackupFrequence = 'hourly' | 'daily' | 'weekly';

export interface SecuriteConfigRecord {
  id: number;
  backupAutoActif: boolean;
  backupFrequence: BackupFrequence;
  backupRetention: number;
  derniereSauvegardeAt: string | null;
  updatedAt: string;
}

export interface SauvegardeRecord {
  id: number;
  nom: string;
  type: 'automatique' | 'manuelle';
  statut: 'Réussie' | 'Échec';
  tailleOctets: number;
  checksumSha256: string;
  nbEnregistrements: number;
  tablesStats: Record<string, number>;
  createdByNom?: string | null;
  createdAt: string;
}

export interface SecurityOverviewResponse {
  config: SecuriteConfigRecord;
  backups: SauvegardeRecord[];
  stats: {
    totalUsers: number;
    activeUsers: number;
    inactiveUsers: number;
    adminsCount: number;
    managersCount: number;
    employeesCount: number;
    totalRoutes: number;
    protectedRoutes: number;
    totalBackups: number;
    autoBackups: number;
    totalBackupBytes: number;
    lastBackupAt: string | null;
    nextScheduledAt: string | null;
  };
  checks: {
    id: string;
    label: string;
    description: string;
    status: 'active' | 'warning';
  }[];
}

export type NavSection =
  | 'dashboard'
  | 'personnels'
  | 'clients'
  | 'packs'
  | 'projets'
  | 'taches'
  | 'calendrier'
  | 'devis'
  | 'facturation'
  | 'paiements'
  | 'finances'
  | 'documents'
  | 'rapports'
  | 'donnees'
  | 'assistant'
  | 'studio-ia'
  | 'utilisateurs'
  | 'notifications'
  | 'journal'
  | 'securite'
  | 'parametres';
