import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Utilisateur'),
  photoUrl: text('photo_url'),
  role: text('role').notNull().default('collaborateur'), // 'admin' | 'gestionnaire' (Manager) | 'collaborateur' (Employé)
  telephone: text('telephone'),
  poste: text('poste'),
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const personnels = pgTable('personnels', {
  id: serial('id').primaryKey(),
  photoUrl: text('photo_url'),
  nom: text('nom').notNull(),
  prenom: text('prenom').notNull(),
  sexe: text('sexe').notNull().default('Homme'),
  dateNaissance: text('date_naissance'),
  telephone: text('telephone').notNull(),
  email: text('email').notNull(),
  adresse: text('adresse'),
  poste: text('poste').notNull(),
  departement: text('departement').notNull(),
  dateRecrutement: text('date_recrutement').notNull(),
  typeContrat: text('type_contrat').notNull().default('CDI'),
  salaireMensuel: bigint('salaire_mensuel', { mode: 'number' }).notNull().default(0),
  statut: text('statut').notNull().default('Actif'), // 'Actif' | 'En congé' | 'Suspendu'
  description: text('description'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const packs = pgTable('packs', {
  id: serial('id').primaryKey(),
  numero: text('numero').notNull(),
  slug: text('slug').notNull().unique(),
  nom: text('nom').notNull(),
  icone: text('icone').notNull().default('Briefcase'),
  description: text('description').notNull(),
  prestations: jsonb('prestations').$type<string[]>().notNull().default([]),
  prix: bigint('prix', { mode: 'number' }).notNull().default(0),
  duree: text('duree').notNull().default('Mensuel'),
  statut: text('statut').notNull().default('Disponible'), // 'Disponible' | 'Indisponible'
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const clients = pgTable('clients', {
  id: serial('id').primaryKey(),
  codeClient: text('code_client').notNull().unique(),
  photoUrl: text('photo_url'),
  nomComplet: text('nom_complet').notNull(),
  typeClient: text('type_client').notNull().default('Entreprise'), // 'Particulier' | 'Entreprise'
  telephone: text('telephone').notNull(),
  email: text('email').notNull(),
  adresse: text('adresse'),
  secteurActivite: text('secteur_activite'),
  nomEntreprise: text('nom_entreprise'),
  packId: integer('pack_id').references(() => packs.id, { onDelete: 'set null' }),
  dateSouscription: text('date_souscription').notNull(),
  dateDebut: text('date_debut'),
  dateFin: text('date_fin'),
  montantContrat: bigint('montant_contrat', { mode: 'number' }).notNull().default(0),
  modePaiement: text('mode_paiement').notNull().default('Virement bancaire'),
  statutPaiement: text('statut_paiement').notNull().default('Impayé'), // 'Payé' | 'Partiellement payé' | 'Impayé'
  statutClient: text('statut_client').notNull().default('Actif'), // 'Actif' | 'En attente' | 'Inactif'
  description: text('description'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const prestations = pgTable('prestations', {
  id: serial('id').primaryKey(),
  clientId: integer('client_id')
    .notNull()
    .references(() => clients.id, { onDelete: 'cascade' }),
  packId: integer('pack_id').references(() => packs.id, { onDelete: 'set null' }),
  titre: text('titre').notNull(),
  statut: text('statut').notNull().default('En cours'), // 'Planifiée' | 'En cours' | 'En pause' | 'Terminée'
  dateDebut: text('date_debut').notNull(),
  dateFin: text('date_fin'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const paiements = pgTable('paiements', {
  id: serial('id').primaryKey(),
  clientId: integer('client_id')
    .notNull()
    .references(() => clients.id, { onDelete: 'cascade' }),
  factureId: integer('facture_id').references(() => factures.id, { onDelete: 'set null' }),
  montant: bigint('montant', { mode: 'number' }).notNull(),
  datePaiement: text('date_paiement').notNull(),
  modePaiement: text('mode_paiement').notNull().default('Virement bancaire'),
  reference: text('reference'),
  notes: text('notes'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const activites = pgTable('activites', {
  id: serial('id').primaryKey(),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  clientNom: text('client_nom').notNull(),
  action: text('action').notNull(),
  typePrestation: text('type_prestation').notNull().default('Général'),
  statut: text('statut').notNull().default('Complété'),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  dateActivite: timestamp('date_activite').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  titre: text('titre').notNull(),
  message: text('message').notNull(),
  type: text('type').notNull().default('info'), // 'info' | 'success' | 'warning' | 'danger'
  categorie: text('categorie').notNull().default('systeme'), // 'client' | 'echeance' | 'tache' | 'facture' | 'systeme'
  lienSection: text('lien_section'), // NavSection target
  dedupKey: text('dedup_key').unique(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const parametres = pgTable('parametres', {
  id: serial('id').primaryKey(),
  nomEntreprise: text('nom_entreprise').notNull().default('EXPERT DIGITAL'),
  logoUrl: text('logo_url'),
  adresse: text('adresse').notNull().default('Dakar, Sénégal'),
  telephone: text('telephone').notNull().default('+221 33 800 00 00'),
  email: text('email').notNull().default('contact@expertdigital.sn'),
  siteWeb: text('site_web').notNull().default('https://expertdigital.sn'),
  description: text('description')
    .notNull()
    .default('Agence spécialisée dans les services digitaux, le développement web et le marketing numérique.'),
  devise: text('devise').notNull().default('FCFA'),
  formatDate: text('format_date').notNull().default('DD/MM/YYYY'),
  notificationsActives: boolean('notifications_actives').notNull().default(true),
  themeDefaut: text('theme_defaut').notNull().default('light'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const evenements = pgTable('evenements', {
  id: serial('id').primaryKey(),
  titre: text('titre').notNull(),
  type: text('type').notNull().default('Rendez-vous'), // 'Rendez-vous' | 'Réunion' | 'Échéance'
  dateEvenement: text('date_evenement').notNull(), // YYYY-MM-DD
  heureDebut: text('heure_debut'), // HH:MM
  heureFin: text('heure_fin'), // HH:MM
  journeeEntiere: boolean('journee_entiere').notNull().default(false),
  lieu: text('lieu'),
  description: text('description'),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  personnelId: integer('personnel_id').references(() => personnels.id, { onDelete: 'set null' }),
  priorite: text('priorite').notNull().default('Normale'), // 'Basse' | 'Normale' | 'Haute'
  statut: text('statut').notNull().default('Planifié'), // 'Planifié' | 'Confirmé' | 'Terminé' | 'Annulé'
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Relations
export const packsRelations = relations(packs, ({ many }) => ({
  clients: many(clients),
  prestations: many(prestations),
}));

export const clientsRelations = relations(clients, ({ one, many }) => ({
  pack: one(packs, {
    fields: [clients.packId],
    references: [packs.id],
  }),
  prestations: many(prestations),
  paiements: many(paiements),
  activites: many(activites),
  evenements: many(evenements),
}));

export const prestationsRelations = relations(prestations, ({ one }) => ({
  client: one(clients, {
    fields: [prestations.clientId],
    references: [clients.id],
  }),
  pack: one(packs, {
    fields: [prestations.packId],
    references: [packs.id],
  }),
}));

export const paiementsRelations = relations(paiements, ({ one }) => ({
  client: one(clients, {
    fields: [paiements.clientId],
    references: [clients.id],
  }),
  facture: one(factures, {
    fields: [paiements.factureId],
    references: [factures.id],
  }),
}));

export const devis = pgTable('devis', {
  id: serial('id').primaryKey(),
  numero: text('numero').notNull().unique(),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  clientNom: text('client_nom').notNull(),
  clientEmail: text('client_email'),
  clientTelephone: text('client_telephone'),
  clientEntreprise: text('client_entreprise'),
  clientAdresse: text('client_adresse'),
  objet: text('objet').notNull(),
  dateEmission: text('date_emission').notNull(), // YYYY-MM-DD
  dateValidite: text('date_validite').notNull(), // YYYY-MM-DD
  remisePourcent: doublePrecision('remise_pourcent').notNull().default(0),
  tvaPourcent: doublePrecision('tva_pourcent').notNull().default(18),
  sousTotalHt: bigint('sous_total_ht', { mode: 'number' }).notNull().default(0),
  montantRemise: bigint('montant_remise', { mode: 'number' }).notNull().default(0),
  totalHtApresRemise: bigint('total_ht_apres_remise', { mode: 'number' }).notNull().default(0),
  montantTva: bigint('montant_tva', { mode: 'number' }).notNull().default(0),
  totalTtc: bigint('total_ttc', { mode: 'number' }).notNull().default(0),
  conditions: text('conditions'),
  notes: text('notes'),
  statut: text('statut').notNull().default('Brouillon'), // 'Brouillon' | 'Envoyé' | 'Accepté' | 'Refusé' | 'Expiré'
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const devisLignes = pgTable('devis_lignes', {
  id: serial('id').primaryKey(),
  devisId: integer('devis_id')
    .notNull()
    .references(() => devis.id, { onDelete: 'cascade' }),
  packId: integer('pack_id').references(() => packs.id, { onDelete: 'set null' }),
  designation: text('designation').notNull(),
  description: text('description'),
  quantite: doublePrecision('quantite').notNull().default(1),
  prixUnitaire: bigint('prix_unitaire', { mode: 'number' }).notNull().default(0),
  totalLigne: bigint('total_ligne', { mode: 'number' }).notNull().default(0),
  ordre: integer('ordre').notNull().default(0),
});

export const devisRelations = relations(devis, ({ one, many }) => ({
  client: one(clients, {
    fields: [devis.clientId],
    references: [clients.id],
  }),
  lignes: many(devisLignes),
}));

export const devisLignesRelations = relations(devisLignes, ({ one }) => ({
  devis: one(devis, {
    fields: [devisLignes.devisId],
    references: [devis.id],
  }),
  pack: one(packs, {
    fields: [devisLignes.packId],
    references: [packs.id],
  }),
}));

export const evenementsRelations = relations(evenements, ({ one }) => ({
  client: one(clients, {
    fields: [evenements.clientId],
    references: [clients.id],
  }),
  personnel: one(personnels, {
    fields: [evenements.personnelId],
    references: [personnels.id],
  }),
}));

export const factures = pgTable('factures', {
  id: serial('id').primaryKey(),
  numero: text('numero').notNull().unique(),
  devisId: integer('devis_id').references(() => devis.id, { onDelete: 'set null' }),
  devisNumero: text('devis_numero'),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  clientNom: text('client_nom').notNull(),
  clientEmail: text('client_email'),
  clientTelephone: text('client_telephone'),
  clientEntreprise: text('client_entreprise'),
  clientAdresse: text('client_adresse'),
  objet: text('objet').notNull(),
  dateEmission: text('date_emission').notNull(), // YYYY-MM-DD
  dateEcheance: text('date_echeance').notNull(), // YYYY-MM-DD
  modePaiement: text('mode_paiement').notNull().default('Virement bancaire'),
  remisePourcent: doublePrecision('remise_pourcent').notNull().default(0),
  tvaPourcent: doublePrecision('tva_pourcent').notNull().default(18),
  sousTotalHt: bigint('sous_total_ht', { mode: 'number' }).notNull().default(0),
  montantRemise: bigint('montant_remise', { mode: 'number' }).notNull().default(0),
  totalHtApresRemise: bigint('total_ht_apres_remise', { mode: 'number' }).notNull().default(0),
  montantTva: bigint('montant_tva', { mode: 'number' }).notNull().default(0),
  totalTtc: bigint('total_ttc', { mode: 'number' }).notNull().default(0),
  montantPaye: bigint('montant_paye', { mode: 'number' }).notNull().default(0),
  datePaiement: text('date_paiement'),
  conditions: text('conditions'),
  notes: text('notes'),
  statut: text('statut').notNull().default('Brouillon'), // 'Brouillon' | 'Émise' | 'Payée' | 'Partiellement payée' | 'En retard' | 'Annulée'
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const factureLignes = pgTable('facture_lignes', {
  id: serial('id').primaryKey(),
  factureId: integer('facture_id')
    .notNull()
    .references(() => factures.id, { onDelete: 'cascade' }),
  packId: integer('pack_id').references(() => packs.id, { onDelete: 'set null' }),
  designation: text('designation').notNull(),
  description: text('description'),
  quantite: doublePrecision('quantite').notNull().default(1),
  prixUnitaire: bigint('prix_unitaire', { mode: 'number' }).notNull().default(0),
  totalLigne: bigint('total_ligne', { mode: 'number' }).notNull().default(0),
  ordre: integer('ordre').notNull().default(0),
});

export const facturesRelations = relations(factures, ({ one, many }) => ({
  client: one(clients, {
    fields: [factures.clientId],
    references: [clients.id],
  }),
  devis: one(devis, {
    fields: [factures.devisId],
    references: [devis.id],
  }),
  lignes: many(factureLignes),
}));

export const factureLignesRelations = relations(factureLignes, ({ one }) => ({
  facture: one(factures, {
    fields: [factureLignes.factureId],
    references: [factures.id],
  }),
  pack: one(packs, {
    fields: [factureLignes.packId],
    references: [packs.id],
  }),
}));

export const transactionsFinancieres = pgTable('transactions_financieres', {
  id: serial('id').primaryKey(),
  type: text('type').notNull(), // 'Revenu' | 'Dépense'
  categorie: text('categorie').notNull(),
  libelle: text('libelle').notNull(),
  montant: bigint('montant', { mode: 'number' }).notNull(),
  dateTransaction: text('date_transaction').notNull(), // YYYY-MM-DD
  modePaiement: text('mode_paiement').notNull().default('Virement bancaire'),
  reference: text('reference'),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  notes: text('notes'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const transactionsFinancieresRelations = relations(transactionsFinancieres, ({ one }) => ({
  client: one(clients, {
    fields: [transactionsFinancieres.clientId],
    references: [clients.id],
  }),
}));

export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  nom: text('nom').notNull(),
  nomFichier: text('nom_fichier').notNull(),
  categorie: text('categorie').notNull().default('Fichiers clients'), // 'Contrats' | 'Devis' | 'Factures' | 'Fichiers clients' | 'Autres'
  mimeType: text('mime_type').notNull(),
  tailleOctets: bigint('taille_octets', { mode: 'number' }).notNull().default(0),
  contenuBase64: text('contenu_base64').notNull(),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  devisId: integer('devis_id').references(() => devis.id, { onDelete: 'set null' }),
  factureId: integer('facture_id').references(() => factures.id, { onDelete: 'set null' }),
  description: text('description'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const documentsRelations = relations(documents, ({ one }) => ({
  client: one(clients, {
    fields: [documents.clientId],
    references: [clients.id],
  }),
  devis: one(devis, {
    fields: [documents.devisId],
    references: [devis.id],
  }),
  facture: one(factures, {
    fields: [documents.factureId],
    references: [factures.id],
  }),
}));

export const aiConversations = pgTable('ai_conversations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  titre: text('titre').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aiMessages = pgTable('ai_messages', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id')
    .notNull()
    .references(() => aiConversations.id, { onDelete: 'cascade' }),
  role: text('role').notNull(), // 'user' | 'assistant'
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const aiConversationsRelations = relations(aiConversations, ({ one, many }) => ({
  user: one(users, {
    fields: [aiConversations.userId],
    references: [users.id],
  }),
  messages: many(aiMessages),
}));

export const aiMessagesRelations = relations(aiMessages, ({ one }) => ({
  conversation: one(aiConversations, {
    fields: [aiMessages.conversationId],
    references: [aiConversations.id],
  }),
}));

export const contenusMarketing = pgTable('contenus_marketing', {
  id: serial('id').primaryKey(),
  type: text('type').notNull(), // 'publication' | 'seo' | 'campagne'
  plateforme: text('plateforme'),
  titre: text('titre').notNull(),
  objectif: text('objectif'),
  cible: text('cible'),
  ton: text('ton').notNull().default('Professionnel'),
  motsCles: text('mots_cles'),
  budgetEstime: bigint('budget_estime', { mode: 'number' }),
  contenu: text('contenu').notNull(),
  metaJson: jsonb('meta_json').$type<Record<string, unknown>>(),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  packId: integer('pack_id').references(() => packs.id, { onDelete: 'set null' }),
  statut: text('statut').notNull().default('Brouillon'), // 'Brouillon' | 'Validé' | 'Publié'
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const contenusMarketingRelations = relations(contenusMarketing, ({ one }) => ({
  client: one(clients, {
    fields: [contenusMarketing.clientId],
    references: [clients.id],
  }),
  pack: one(packs, {
    fields: [contenusMarketing.packId],
    references: [packs.id],
  }),
}));

export const projets = pgTable('projets', {
  id: serial('id').primaryKey(),
  codeProjet: text('code_projet').notNull().unique(),
  nom: text('nom').notNull(),
  description: text('description'),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  packId: integer('pack_id').references(() => packs.id, { onDelete: 'set null' }),
  responsableId: integer('responsable_id').references(() => personnels.id, { onDelete: 'set null' }),
  budget: bigint('budget', { mode: 'number' }).notNull().default(0),
  depense: bigint('depense', { mode: 'number' }).notNull().default(0),
  dateDebut: text('date_debut').notNull(),
  dateFinPrevue: text('date_fin_prevue').notNull(),
  dateFinReelle: text('date_fin_reelle'),
  avancement: integer('avancement').notNull().default(0),
  priorite: text('priorite').notNull().default('Normale'), // 'Basse' | 'Normale' | 'Haute' | 'Critique'
  statut: text('statut').notNull().default('Planifié'), // 'Planifié' | 'En cours' | 'En pause' | 'Terminé' | 'Annulé'
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const projetTaches = pgTable('projet_taches', {
  id: serial('id').primaryKey(),
  projetId: integer('projet_id').references(() => projets.id, { onDelete: 'set null' }),
  clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
  titre: text('titre').notNull(),
  description: text('description'),
  assigneeId: integer('assignee_id').references(() => personnels.id, { onDelete: 'set null' }),
  echeance: text('echeance'),
  priorite: text('priorite').notNull().default('Normale'), // 'Basse' | 'Normale' | 'Haute' | 'Urgente'
  statut: text('statut').notNull().default('À faire'), // 'À faire' | 'En cours' | 'En revue' | 'Terminée'
  ordre: integer('ordre').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const projetsRelations = relations(projets, ({ one, many }) => ({
  client: one(clients, {
    fields: [projets.clientId],
    references: [clients.id],
  }),
  pack: one(packs, {
    fields: [projets.packId],
    references: [packs.id],
  }),
  responsable: one(personnels, {
    fields: [projets.responsableId],
    references: [personnels.id],
  }),
  taches: many(projetTaches),
}));

export const projetTachesRelations = relations(projetTaches, ({ one }) => ({
  projet: one(projets, {
    fields: [projetTaches.projetId],
    references: [projets.id],
  }),
  client: one(clients, {
    fields: [projetTaches.clientId],
    references: [clients.id],
  }),
  assignee: one(personnels, {
    fields: [projetTaches.assigneeId],
    references: [personnels.id],
  }),
}));

export const securiteConfig = pgTable('securite_config', {
  id: serial('id').primaryKey(),
  backupAutoActif: boolean('backup_auto_actif').notNull().default(true),
  backupFrequence: text('backup_frequence').notNull().default('daily'), // 'hourly' | 'daily' | 'weekly'
  backupRetention: integer('backup_retention').notNull().default(14),
  derniereSauvegardeAt: timestamp('derniere_sauvegarde_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const sauvegardes = pgTable('sauvegardes', {
  id: serial('id').primaryKey(),
  nom: text('nom').notNull(),
  type: text('type').notNull().default('manuelle'), // 'automatique' | 'manuelle'
  statut: text('statut').notNull().default('Réussie'), // 'Réussie' | 'Échec'
  tailleOctets: bigint('taille_octets', { mode: 'number' }).notNull().default(0),
  checksumSha256: text('checksum_sha256').notNull(),
  nbEnregistrements: integer('nb_enregistrements').notNull().default(0),
  tablesStats: jsonb('tables_stats').$type<Record<string, number>>().notNull(),
  contenuJson: text('contenu_json').notNull(),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
