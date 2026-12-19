import { readSheet } from 'read-excel-file/browser';

export type ImportEntityKey = 'clients' | 'personnels' | 'packs' | 'transactions' | 'evenements';

export interface ImportFieldDef {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
  example: string;
}

export interface ImportEntityConfig {
  key: ImportEntityKey;
  label: string;
  description: string;
  adminOnly?: boolean;
  fields: ImportFieldDef[];
}

export const IMPORT_ENTITY_CONFIGS: ImportEntityConfig[] = [
  {
    key: 'clients',
    label: 'Clients',
    description: 'Importez votre portefeuille clients (nom, contact, pack, contrat et statut).',
    fields: [
      { key: 'nomComplet', label: 'Nom complet', required: true, aliases: ['nom complet', 'nom', 'client', 'raison sociale'], example: 'Moussa Diop' },
      { key: 'typeClient', label: 'Type client', aliases: ['type', 'type client', 'categorie'], example: 'Entreprise' },
      { key: 'telephone', label: 'Téléphone', required: true, aliases: ['telephone', 'tel', 'phone', 'mobile'], example: '+221 77 123 45 67' },
      { key: 'email', label: 'E-mail', required: true, aliases: ['email', 'e-mail', 'mail', 'courriel'], example: 'moussa.diop@exemple.sn' },
      { key: 'nomEntreprise', label: 'Entreprise', aliases: ['entreprise', 'societe', 'nom entreprise', 'company'], example: 'Diop Consulting' },
      { key: 'secteurActivite', label: 'Secteur d’activité', aliases: ['secteur', 'secteur activite', 'activite'], example: 'E-commerce' },
      { key: 'adresse', label: 'Adresse', aliases: ['adresse', 'ville', 'address'], example: 'Plateau, Dakar' },
      { key: 'packNom', label: 'Pack souscrit', aliases: ['pack', 'pack nom', 'offre', 'service'], example: 'Pack Croissance' },
      { key: 'dateSouscription', label: 'Date de souscription', aliases: ['date souscription', 'date', 'inscription'], example: '2026-12-01' },
      { key: 'montantContrat', label: 'Montant du contrat', aliases: ['montant', 'montant contrat', 'contrat', 'prix', 'ca'], example: '350000' },
      { key: 'modePaiement', label: 'Mode de paiement', aliases: ['mode paiement', 'paiement', 'moyen paiement'], example: 'Virement bancaire' },
      { key: 'statutPaiement', label: 'Statut paiement', aliases: ['statut paiement', 'etat paiement'], example: 'Impayé' },
      { key: 'statutClient', label: 'Statut client', aliases: ['statut', 'statut client', 'etat'], example: 'Actif' },
      { key: 'description', label: 'Notes / Description', aliases: ['description', 'notes', 'commentaire'], example: 'Client issu de la prospection Q4' },
    ],
  },
  {
    key: 'personnels',
    label: 'Personnels Expert Digital',
    description: 'Importez les membres de votre équipe, postes, départements et salaires.',
    adminOnly: true,
    fields: [
      { key: 'nom', label: 'Nom', required: true, aliases: ['nom', 'nom famille', 'lastname'], example: 'Ndiaye' },
      { key: 'prenom', label: 'Prénom', required: true, aliases: ['prenom', 'firstname'], example: 'Fatou' },
      { key: 'sexe', label: 'Sexe', aliases: ['sexe', 'genre'], example: 'Femme' },
      { key: 'telephone', label: 'Téléphone', required: true, aliases: ['telephone', 'tel', 'phone', 'mobile'], example: '+221 78 456 78 90' },
      { key: 'email', label: 'E-mail', required: true, aliases: ['email', 'e-mail', 'mail', 'courriel'], example: 'fatou.ndiaye@expertdigital.sn' },
      { key: 'poste', label: 'Poste', required: true, aliases: ['poste', 'fonction', 'titre', 'job'], example: 'Designer UI/UX' },
      { key: 'departement', label: 'Département', required: true, aliases: ['departement', 'equipe', 'service'], example: 'Création' },
      { key: 'dateRecrutement', label: 'Date de recrutement', aliases: ['date recrutement', 'recrutement', 'date embauche', 'date'], example: '2026-01-15' },
      { key: 'typeContrat', label: 'Type de contrat', aliases: ['type contrat', 'contrat'], example: 'CDI' },
      { key: 'salaireMensuel', label: 'Salaire mensuel', aliases: ['salaire', 'salaire mensuel', 'remuneration'], example: '450000' },
      { key: 'statut', label: 'Statut', aliases: ['statut', 'etat'], example: 'Actif' },
      { key: 'adresse', label: 'Adresse', aliases: ['adresse', 'ville'], example: 'Mermoz, Dakar' },
      { key: 'description', label: 'Description', aliases: ['description', 'notes'], example: 'Spécialiste design systems' },
    ],
  },
  {
    key: 'packs',
    label: 'Nos Packs',
    description: 'Importez votre catalogue d’offres et prestations (séparez les prestations par |).',
    adminOnly: true,
    fields: [
      { key: 'numero', label: 'Numéro', required: true, aliases: ['numero', 'code', 'ref', 'num'], example: 'PACK-05' },
      { key: 'nom', label: 'Nom du pack', required: true, aliases: ['nom', 'pack', 'titre', 'offre'], example: 'Pack SEO Performance' },
      { key: 'description', label: 'Description', required: true, aliases: ['description', 'detail', 'resume'], example: 'Accompagnement SEO complet pour PME.' },
      { key: 'prestations', label: 'Prestations (séparées par |)', required: true, aliases: ['prestations', 'inclus', 'services', 'features'], example: 'Audit technique|Rédaction 4 articles|Suivi Analytics' },
      { key: 'prix', label: 'Prix', required: true, aliases: ['prix', 'tarif', 'montant'], example: '250000' },
      { key: 'duree', label: 'Durée', aliases: ['duree', 'frequence', 'periode'], example: 'Mensuel' },
      { key: 'statut', label: 'Statut', aliases: ['statut', 'etat', 'disponibilite'], example: 'Disponible' },
    ],
  },
  {
    key: 'transactions',
    label: 'Finances (Revenus & Dépenses)',
    description: 'Importez vos écritures comptables manuelles de revenus ou de dépenses.',
    fields: [
      { key: 'type', label: 'Type (Revenu / Dépense)', required: true, aliases: ['type', 'nature', 'sens'], example: 'Dépense' },
      { key: 'categorie', label: 'Catégorie', required: true, aliases: ['categorie', 'poste', 'compte'], example: 'Logiciels & Abonnements' },
      { key: 'libelle', label: 'Libellé', required: true, aliases: ['libelle', 'intitule', 'description', 'motif'], example: 'Abonnement suite créative' },
      { key: 'montant', label: 'Montant', required: true, aliases: ['montant', 'somme', 'prix', 'total'], example: '45000' },
      { key: 'dateTransaction', label: 'Date', required: true, aliases: ['date', 'date transaction'], example: '2026-12-10' },
      { key: 'modePaiement', label: 'Mode de paiement', aliases: ['mode paiement', 'paiement', 'moyen'], example: 'Carte bancaire' },
      { key: 'reference', label: 'Référence', aliases: ['reference', 'ref', 'numero'], example: 'REF-2026-101' },
      { key: 'notes', label: 'Notes', aliases: ['notes', 'commentaire'], example: 'Facture mensuelle' },
    ],
  },
  {
    key: 'evenements',
    label: 'Calendrier (Événements)',
    description: 'Importez vos rendez-vous, réunions et échéances dans l’agenda partagé.',
    fields: [
      { key: 'titre', label: 'Titre', required: true, aliases: ['titre', 'objet', 'evenement', 'nom'], example: 'Point mensuel client' },
      { key: 'type', label: 'Type', aliases: ['type', 'categorie'], example: 'Réunion' },
      { key: 'dateEvenement', label: 'Date', required: true, aliases: ['date', 'date evenement', 'jour'], example: '2026-12-22' },
      { key: 'heureDebut', label: 'Heure début (HH:MM)', aliases: ['heure debut', 'debut', 'heure'], example: '10:00' },
      { key: 'heureFin', label: 'Heure fin (HH:MM)', aliases: ['heure fin', 'fin'], example: '11:00' },
      { key: 'lieu', label: 'Lieu / Lien', aliases: ['lieu', 'salle', 'lien', 'location'], example: 'Google Meet' },
      { key: 'priorite', label: 'Priorité', aliases: ['priorite', 'urgence'], example: 'Normale' },
      { key: 'statut', label: 'Statut', aliases: ['statut', 'etat'], example: 'Planifié' },
      { key: 'description', label: 'Description', aliases: ['description', 'notes'], example: 'Revue des KPIs Q4' },
    ],
  },
];

export const MAX_IMPORT_ROWS = 500;

export function normalizeHeaderName(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function autoMapColumns(
  headers: string[],
  fields: ImportFieldDef[],
): Record<string, string> {
  const mapping: Record<string, string> = {};
  const usedHeaders = new Set<string>();

  for (const field of fields) {
    const candidates = [field.key, field.label, ...field.aliases].map(normalizeHeaderName);
    // Exact match first
    const exact = headers.find(
      (h) => !usedHeaders.has(h) && candidates.includes(normalizeHeaderName(h)),
    );
    if (exact) {
      mapping[field.key] = exact;
      usedHeaders.add(exact);
      continue;
    }
    // Partial contains match
    const partial = headers.find((h) => {
      if (usedHeaders.has(h)) return false;
      const norm = normalizeHeaderName(h);
      return candidates.some((c) => c.length >= 4 && (norm.includes(c) || c.includes(norm)));
    });
    if (partial) {
      mapping[field.key] = partial;
      usedHeaders.add(partial);
    }
  }

  return mapping;
}

function detectDelimiter(firstLine: string): string {
  const counts = [
    { d: ';', c: (firstLine.match(/;/g) ?? []).length },
    { d: ',', c: (firstLine.match(/,/g) ?? []).length },
    { d: '\t', c: (firstLine.match(/\t/g) ?? []).length },
  ];
  counts.sort((a, b) => b.c - a.c);
  return counts[0].c > 0 ? counts[0].d : ';';
}

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstBreak = clean.search(/\r?\n/);
  const firstLine = firstBreak >= 0 ? clean.slice(0, firstBreak) : clean;
  const delimiter = detectDelimiter(firstLine);

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);

  return rows;
}

function parseXmlSpreadsheetRows(xmlText: string): string[][] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Le fichier Excel XML (.xls) est invalide ou corrompu.');
  }
  const xmlRows = Array.from(doc.getElementsByTagName('Row'));
  const result: string[][] = [];
  for (const xmlRow of xmlRows) {
    const cells = Array.from(xmlRow.getElementsByTagName('Cell'));
    const values = cells.map((cell) => {
      const data = cell.getElementsByTagName('Data')[0];
      return (data?.textContent ?? '').trim();
    });
    if (values.some((v) => v !== '')) {
      result.push(values);
    }
  }
  return result;
}

function formatCellValue(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) {
    const y = cell.getFullYear();
    const m = String(cell.getMonth() + 1).padStart(2, '0');
    const d = String(cell.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(cell).trim();
}

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, string>[];
  totalRawRows: number;
  truncated: boolean;
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedSpreadsheet> {
  const lower = file.name.toLowerCase();
  let matrix: string[][];

  if (lower.endsWith('.xlsx')) {
    const raw = await readSheet(file);
    matrix = raw
      .map((r) => r.map(formatCellValue))
      .filter((r) => r.some((cell) => cell !== ''));
  } else if (lower.endsWith('.xls')) {
    const text = await file.text();
    if (text.trimStart().startsWith('<?xml') || text.includes('<Workbook')) {
      matrix = parseXmlSpreadsheetRows(text);
    } else {
      throw new Error(
        'Ce fichier .xls binaire ancien n’est pas supporté. Enregistrez-le au format .xlsx ou .csv.',
      );
    }
  } else if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    matrix = parseCsvRows(text);
  } else {
    throw new Error('Format non supporté. Utilisez un fichier .xlsx, .xls (XML) ou .csv.');
  }

  if (matrix.length < 2) {
    throw new Error('Le fichier doit contenir une ligne d’en-têtes et au moins une ligne de données.');
  }

  const headers = matrix[0].map((h, i) => (h.trim() ? h.trim() : `Colonne ${i + 1}`));
  const dataLines = matrix.slice(1);
  const truncated = dataLines.length > MAX_IMPORT_ROWS;
  const limited = dataLines.slice(0, MAX_IMPORT_ROWS);

  const rows = limited.map((line) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = (line[i] ?? '').trim();
    });
    return obj;
  });

  return {
    headers,
    rows,
    totalRawRows: dataLines.length,
    truncated,
  };
}
