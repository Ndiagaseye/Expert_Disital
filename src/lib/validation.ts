import { z } from 'zod';

const imageValueSchema = z
  .string()
  .max(4_000_000, 'Image trop volumineuse (max ~3 Mo).')
  .refine(
    (val) => {
      if (!val) return true;
      return (
        val.startsWith('https://') ||
        val.startsWith('http://') ||
        val.startsWith('/') ||
        /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(val)
      );
    },
    { message: 'Format d’image non valide.' },
  )
  .nullable()
  .optional();

export const personnelSchema = z.object({
  photoUrl: imageValueSchema,
  nom: z.string().trim().min(1, 'Le nom est requis.').max(120),
  prenom: z.string().trim().min(1, 'Le prénom est requis.').max(120),
  sexe: z.enum(['Homme', 'Femme', 'Autre']).default('Homme'),
  dateNaissance: z.string().trim().max(20).nullable().optional(),
  telephone: z.string().trim().min(5, 'Le téléphone est requis.').max(40),
  email: z.string().trim().email('Adresse e-mail invalide.').max(160),
  adresse: z.string().trim().max(255).nullable().optional(),
  poste: z.string().trim().min(2, 'Le poste est requis.').max(120),
  departement: z.string().trim().min(2, 'Le département est requis.').max(120),
  dateRecrutement: z.string().trim().min(8, 'La date de recrutement est requise.').max(20),
  typeContrat: z.enum(['CDI', 'CDD', 'Freelance', 'Stage', 'Consultant']).default('CDI'),
  salaireMensuel: z.coerce.number().finite().min(0, 'Le salaire doit être positif.').max(100_000_000_000),
  statut: z.enum(['Actif', 'En congé', 'Suspendu']).default('Actif'),
  description: z.string().trim().max(2000).nullable().optional(),
});

export const packSchema = z.object({
  numero: z.string().trim().min(1, 'Le numéro du pack est requis.').max(40),
  nom: z.string().trim().min(2, 'Le nom du pack est requis.').max(160),
  icone: z.string().trim().min(1).max(40).default('Briefcase'),
  description: z.string().trim().min(4, 'La description est requise.').max(1500),
  prestations: z.array(z.string().trim().min(1).max(200)).min(1, 'Ajoutez au moins une prestation.'),
  prix: z.coerce.number().finite().min(0, 'Le prix doit être positif.').max(100_000_000_000),
  duree: z.string().trim().min(1, 'La durée est requise.').max(80),
  statut: z.enum(['Disponible', 'Indisponible']).default('Disponible'),
});

export const clientSchema = z.object({
  photoUrl: imageValueSchema,
  nomComplet: z.string().trim().min(2, 'Le nom complet ou raison sociale est requis.').max(180),
  typeClient: z.enum(['Particulier', 'Entreprise']).default('Entreprise'),
  telephone: z.string().trim().min(5, 'Le téléphone est requis.').max(40),
  email: z.string().trim().email('Adresse e-mail invalide.').max(160),
  adresse: z.string().trim().max(255).nullable().optional(),
  secteurActivite: z.string().trim().max(120).nullable().optional(),
  nomEntreprise: z.string().trim().max(160).nullable().optional(),
  packId: z.coerce.number().int().positive().nullable().optional(),
  dateSouscription: z.string().trim().min(8, 'La date de souscription est requise.').max(20),
  dateDebut: z.string().trim().max(20).nullable().optional(),
  dateFin: z.string().trim().max(20).nullable().optional(),
  montantContrat: z.coerce.number().finite().min(0, 'Le montant doit être positif.').max(100_000_000_000),
  modePaiement: z.string().trim().min(2).max(80).default('Virement bancaire'),
  statutPaiement: z.enum(['Payé', 'Partiellement payé', 'Impayé']).default('Impayé'),
  statutClient: z.enum(['Actif', 'En attente', 'Inactif']).default('Actif'),
  description: z.string().trim().max(2500).nullable().optional(),
});

export const paiementSchema = z.object({
  factureId: z.coerce.number().int().positive().nullable().optional(),
  montant: z.coerce.number().finite().positive('Le montant doit être supérieur à 0.').max(100_000_000_000),
  datePaiement: z.string().trim().min(8, 'La date de paiement est requise.').max(20),
  modePaiement: z.string().trim().min(2).max(80).default('Virement bancaire'),
  reference: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const paiementGlobalSchema = paiementSchema.extend({
  clientId: z.coerce.number().int().positive('Veuillez sélectionner un client.'),
});

export const prestationSchema = z.object({
  packId: z.coerce.number().int().positive().nullable().optional(),
  titre: z.string().trim().min(2, 'Le titre de la prestation est requis.').max(180),
  statut: z.enum(['Planifiée', 'En cours', 'En pause', 'Terminée']).default('En cours'),
  dateDebut: z.string().trim().min(8).max(20),
  dateFin: z.string().trim().max(20).nullable().optional(),
  notes: z.string().trim().max(1500).nullable().optional(),
});

export const parametresSchema = z.object({
  nomEntreprise: z.string().trim().min(2).max(120),
  logoUrl: imageValueSchema,
  adresse: z.string().trim().min(2).max(255),
  telephone: z.string().trim().min(4).max(40),
  email: z.string().trim().email('Adresse e-mail professionnelle invalide.').max(160),
  siteWeb: z.string().trim().max(255).refine(
    (v) => !v || v.startsWith('https://') || v.startsWith('http://'),
    { message: 'L’URL doit commencer par https:// ou http://' },
  ),
  description: z.string().trim().max(1500),
  devise: z.string().trim().min(1).max(16).default('FCFA'),
  formatDate: z.enum(['DD/MM/YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY']).default('DD/MM/YYYY'),
  notificationsActives: z.boolean().default(true),
  themeDefaut: z.enum(['light', 'dark']).default('light'),
});

export const userProfileUpdateSchema = z.object({
  displayName: z.string().trim().min(2, 'Le nom est requis.').max(120),
  photoUrl: imageValueSchema,
});

export const userRoleUpdateSchema = z.object({
  role: z.enum(['admin', 'gestionnaire', 'collaborateur']),
});

export const userCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(160),
  displayName: z.string().trim().min(2, 'Le nom complet est requis.').max(120),
  role: z.enum(['admin', 'gestionnaire', 'collaborateur']).default('collaborateur'),
  telephone: z.string().trim().max(40).nullable().optional(),
  poste: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().default(true),
});

export const userUpdateSchema = z.object({
  displayName: z.string().trim().min(2, 'Le nom complet est requis.').max(120),
  role: z.enum(['admin', 'gestionnaire', 'collaborateur']),
  telephone: z.string().trim().max(40).nullable().optional(),
  poste: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().default(true),
});

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const evenementSchema = z
  .object({
    titre: z.string().trim().min(2, 'Le titre est requis.').max(180),
    type: z.enum(['Rendez-vous', 'Réunion', 'Échéance']).default('Rendez-vous'),
    dateEvenement: z.string().trim().regex(dateRegex, 'Date invalide (AAAA-MM-JJ).'),
    heureDebut: z
      .string()
      .trim()
      .refine((v) => !v || timeRegex.test(v), { message: 'Heure de début invalide (HH:MM).' })
      .nullable()
      .optional(),
    heureFin: z
      .string()
      .trim()
      .refine((v) => !v || timeRegex.test(v), { message: 'Heure de fin invalide (HH:MM).' })
      .nullable()
      .optional(),
    journeeEntiere: z.boolean().default(false),
    lieu: z.string().trim().max(255).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    clientId: z.coerce.number().int().positive().nullable().optional(),
    personnelId: z.coerce.number().int().positive().nullable().optional(),
    priorite: z.enum(['Basse', 'Normale', 'Haute']).default('Normale'),
    statut: z.enum(['Planifié', 'Confirmé', 'Terminé', 'Annulé']).default('Planifié'),
  })
  .refine(
    (data) => {
      if (data.journeeEntiere || !data.heureDebut || !data.heureFin) return true;
      return data.heureFin >= data.heureDebut;
    },
    { message: 'L’heure de fin doit être postérieure ou égale à l’heure de début.' },
  );

export const devisLigneSchema = z.object({
  packId: z.coerce.number().int().positive().nullable().optional(),
  designation: z.string().trim().min(1, 'La désignation est requise.').max(200),
  description: z.string().trim().max(1000).nullable().optional(),
  quantite: z.coerce.number().finite().positive('La quantité doit être supérieure à 0.').max(100000),
  prixUnitaire: z.coerce.number().finite().min(0, 'Le prix unitaire doit être positif.').max(100_000_000_000),
});

export const devisSchema = z.object({
  clientId: z.coerce.number().int().positive().nullable().optional(),
  clientNom: z.string().trim().min(2, 'Le nom du client est requis.').max(180),
  clientEmail: z.string().trim().email('E-mail client invalide.').or(z.literal('')).nullable().optional(),
  clientTelephone: z.string().trim().max(40).nullable().optional(),
  clientEntreprise: z.string().trim().max(160).nullable().optional(),
  clientAdresse: z.string().trim().max(255).nullable().optional(),
  objet: z.string().trim().min(2, 'L’objet du devis est requis.').max(220),
  dateEmission: z.string().trim().regex(dateRegex, 'Date d’émission invalide.'),
  dateValidite: z.string().trim().regex(dateRegex, 'Date de validité invalide.'),
  remisePourcent: z.coerce.number().finite().min(0, 'Remise invalide.').max(100, 'Remise max 100%.').default(0),
  tvaPourcent: z.coerce.number().finite().min(0, 'TVA invalide.').max(100, 'TVA max 100%.').default(18),
  conditions: z.string().trim().max(1500).nullable().optional(),
  notes: z.string().trim().max(1500).nullable().optional(),
  statut: z.enum(['Brouillon', 'Envoyé', 'Accepté', 'Refusé', 'Expiré']).default('Brouillon'),
  lignes: z.array(devisLigneSchema).min(1, 'Ajoutez au moins une ligne au devis.').max(100),
});

export const devisStatutSchema = z.object({
  statut: z.enum(['Brouillon', 'Envoyé', 'Accepté', 'Refusé', 'Expiré']),
});

export const factureStatutValues = [
  'Brouillon',
  'Émise',
  'Payée',
  'Partiellement payée',
  'En retard',
  'Annulée',
] as const;

export const factureSchema = z.object({
  devisId: z.coerce.number().int().positive().nullable().optional(),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  clientNom: z.string().trim().min(2, 'Le nom du client est requis.').max(180),
  clientEmail: z.string().trim().email('E-mail client invalide.').or(z.literal('')).nullable().optional(),
  clientTelephone: z.string().trim().max(40).nullable().optional(),
  clientEntreprise: z.string().trim().max(160).nullable().optional(),
  clientAdresse: z.string().trim().max(255).nullable().optional(),
  objet: z.string().trim().min(2, 'L’objet de la facture est requis.').max(220),
  dateEmission: z.string().trim().regex(dateRegex, 'Date d’émission invalide.'),
  dateEcheance: z.string().trim().regex(dateRegex, 'Date d’échéance invalide.'),
  modePaiement: z.string().trim().min(2).max(80).default('Virement bancaire'),
  remisePourcent: z.coerce.number().finite().min(0, 'Remise invalide.').max(100, 'Remise max 100%.').default(0),
  tvaPourcent: z.coerce.number().finite().min(0, 'TVA invalide.').max(100, 'TVA max 100%.').default(18),
  montantPaye: z.coerce.number().finite().min(0, 'Montant payé invalide.').max(100_000_000_000).optional(),
  datePaiement: z.string().trim().max(20).nullable().optional(),
  conditions: z.string().trim().max(1500).nullable().optional(),
  notes: z.string().trim().max(1500).nullable().optional(),
  statut: z.enum(factureStatutValues).default('Brouillon'),
  lignes: z.array(devisLigneSchema).min(1, 'Ajoutez au moins une ligne à la facture.').max(100),
});

export const factureStatutSchema = z.object({
  statut: z.enum(factureStatutValues),
});

export const facturePaiementSchema = z.object({
  montant: z.coerce.number().finite().positive('Le montant doit être supérieur à 0.').max(100_000_000_000),
  datePaiement: z.string().trim().regex(dateRegex, 'Date de paiement invalide.'),
  modePaiement: z.string().trim().min(2).max(80).default('Virement bancaire'),
});

export const financeTransactionSchema = z.object({
  type: z.enum(['Revenu', 'Dépense']),
  categorie: z.string().trim().min(2, 'La catégorie est requise.').max(80),
  libelle: z.string().trim().min(2, 'Le libellé est requis.').max(200),
  montant: z.coerce.number().finite().positive('Le montant doit être supérieur à 0.').max(100_000_000_000),
  dateTransaction: z.string().trim().regex(dateRegex, 'Date invalide (AAAA-MM-JJ).'),
  modePaiement: z.string().trim().min(2).max(80).default('Virement bancaire'),
  reference: z.string().trim().max(120).nullable().optional(),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const documentCategorieValues = [
  'Contrats',
  'Devis',
  'Factures',
  'Fichiers clients',
  'Autres',
] as const;

export const ALLOWED_DOCUMENT_MIMES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain',
] as const;

export const MAX_DOCUMENT_BYTES = 3_500_000;

export const documentUploadSchema = z.object({
  nom: z.string().trim().min(2, 'Le nom du document est requis.').max(180),
  nomFichier: z.string().trim().min(1, 'Nom de fichier invalide.').max(220),
  categorie: z.enum(documentCategorieValues).default('Fichiers clients'),
  mimeType: z.enum(ALLOWED_DOCUMENT_MIMES, {
    message: 'Format de fichier non autorisé (PDF, images, Word, Excel, CSV ou TXT uniquement).',
  }),
  tailleOctets: z.coerce
    .number()
    .int()
    .positive('Le fichier est vide.')
    .max(MAX_DOCUMENT_BYTES, 'Fichier trop volumineux (maximum 3,5 Mo).'),
  contenuBase64: z
    .string()
    .min(1, 'Le contenu du fichier est manquant.')
    .max(5_200_000, 'Fichier trop volumineux (maximum 3,5 Mo).')
    .refine((val) => /^[A-Za-z0-9+/=\s]+$/.test(val), {
      message: 'Encodage du fichier invalide.',
    }),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  devisId: z.coerce.number().int().positive().nullable().optional(),
  factureId: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
});

export const documentUpdateSchema = z.object({
  nom: z.string().trim().min(2, 'Le nom du document est requis.').max(180),
  categorie: z.enum(documentCategorieValues),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
});




export const aiChatSchema = z.object({
  conversationId: z.coerce.number().int().positive().nullable().optional(),
  message: z
    .string()
    .trim()
    .min(1, 'Veuillez saisir votre question.')
    .max(4000, 'La question ne peut pas dépasser 4 000 caractères.'),
  mode: z.enum(['rapide', 'approfondie']).default('rapide'),
});

export const marketingGenerateSchema = z.object({
  type: z.enum(['publication', 'seo', 'campagne']),
  sujet: z
    .string()
    .trim()
    .min(5, 'Décrivez brièvement le sujet ou l’objectif (au moins 5 caractères).')
    .max(2500),
  plateforme: z.string().trim().max(80).nullable().optional(),
  objectif: z.string().trim().max(180).nullable().optional(),
  cible: z.string().trim().max(240).nullable().optional(),
  ton: z.string().trim().min(2).max(60).default('Professionnel'),
  motsCles: z.string().trim().max(400).nullable().optional(),
  budgetEstime: z.coerce.number().finite().min(0).max(100_000_000_000).nullable().optional(),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  packId: z.coerce.number().int().positive().nullable().optional(),
});

export const marketingUpdateSchema = z.object({
  titre: z.string().trim().min(2, 'Le titre est requis.').max(220),
  contenu: z.string().trim().min(10, 'Le contenu est trop court.').max(50000),
  statut: z.enum(['Brouillon', 'Validé', 'Publié']),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  packId: z.coerce.number().int().positive().nullable().optional(),
});

export const projetSchema = z
  .object({
    nom: z.string().trim().min(2, 'Le nom du projet est requis.').max(180),
    description: z.string().trim().max(2500).nullable().optional(),
    clientId: z.coerce.number().int().positive().nullable().optional(),
    packId: z.coerce.number().int().positive().nullable().optional(),
    responsableId: z.coerce.number().int().positive().nullable().optional(),
    budget: z.coerce.number().finite().min(0, 'Le budget doit être positif.').max(100_000_000_000).default(0),
    depense: z.coerce.number().finite().min(0, 'La dépense doit être positive.').max(100_000_000_000).default(0),
    dateDebut: z.string().trim().regex(dateRegex, 'Date de début invalide (AAAA-MM-JJ).'),
    dateFinPrevue: z.string().trim().regex(dateRegex, 'Date de fin prévue invalide (AAAA-MM-JJ).'),
    dateFinReelle: z
      .string()
      .trim()
      .refine((v) => !v || dateRegex.test(v), { message: 'Date de fin réelle invalide.' })
      .nullable()
      .optional(),
    avancement: z.coerce.number().int().min(0).max(100).default(0),
    priorite: z.enum(['Basse', 'Normale', 'Haute', 'Critique']).default('Normale'),
    statut: z.enum(['Planifié', 'En cours', 'En pause', 'Terminé', 'Annulé']).default('Planifié'),
  })
  .refine((data) => data.dateFinPrevue >= data.dateDebut, {
    message: 'La date de fin prévue doit être postérieure ou égale à la date de début.',
  });

export const tacheStatutValues = ['À faire', 'En cours', 'En revue', 'Terminée'] as const;
export const tachePrioriteValues = ['Basse', 'Normale', 'Haute', 'Urgente'] as const;

export const projetTacheSchema = z.object({
  titre: z.string().trim().min(2, 'Le titre de la tâche est requis.').max(200),
  description: z.string().trim().max(2500).nullable().optional(),
  projetId: z.coerce.number().int().positive().nullable().optional(),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  assigneeId: z.coerce.number().int().positive().nullable().optional(),
  echeance: z
    .string()
    .trim()
    .refine((v) => !v || dateRegex.test(v), { message: 'Date d’échéance invalide.' })
    .nullable()
    .optional(),
  priorite: z.enum(tachePrioriteValues).default('Normale'),
  statut: z.enum(tacheStatutValues).default('À faire'),
  ordre: z.coerce.number().int().min(0).max(100000).optional(),
});

export const projetTacheUpdateSchema = z.object({
  titre: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(2500).nullable().optional(),
  projetId: z.coerce.number().int().positive().nullable().optional(),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  assigneeId: z.coerce.number().int().positive().nullable().optional(),
  echeance: z
    .string()
    .trim()
    .refine((v) => !v || dateRegex.test(v), { message: 'Date d’échéance invalide.' })
    .nullable()
    .optional(),
  priorite: z.enum(tachePrioriteValues).optional(),
  statut: z.enum(tacheStatutValues).optional(),
  ordre: z.coerce.number().int().min(0).max(100000).optional(),
});

export const tacheMoveSchema = z.object({
  statut: z.enum(tacheStatutValues),
  ordre: z.coerce.number().int().min(0).max(100000).optional(),
});

export const securiteConfigSchema = z.object({
  backupAutoActif: z.boolean(),
  backupFrequence: z.enum(['hourly', 'daily', 'weekly']),
  backupRetention: z.coerce.number().int().min(3, 'Rétention minimum : 3 sauvegardes.').max(60, 'Rétention maximum : 60 sauvegardes.'),
});

export const backupCreateSchema = z.object({
  nom: z.string().trim().min(2).max(160).optional(),
});

export function parseIdParam(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}
