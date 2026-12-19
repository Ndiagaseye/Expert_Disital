import { db } from './index.ts';
import { packs, parametres } from './schema.ts';

export const DEFAULT_PACKS = [
  {
    numero: 'PACK 01',
    slug: 'gestion-reseaux-sociaux',
    nom: 'Gestion des Réseaux Sociaux',
    icone: 'Share2',
    description:
      'Gestion professionnelle de la présence numérique des entreprises sur les réseaux sociaux.',
    prestations: [
      'Gestion des pages Facebook et Instagram',
      'Création de contenus',
      'Création de visuels publicitaires',
      'Planification des publications',
      'Gestion des commentaires et messages',
      'Suivi des performances',
      'Rapports mensuels',
    ],
    prix: 250000,
    duree: 'Mensuel',
    statut: 'Disponible',
    isDefault: true,
  },
  {
    numero: 'PACK 02',
    slug: 'creation-sites-web',
    nom: 'Création de Sites Web',
    icone: 'Globe',
    description:
      'Conception et développement de sites internet professionnels adaptés aux besoins des entreprises.',
    prestations: [
      'Sites vitrines',
      'Sites e-commerce',
      'Design responsive',
      'Interface utilisateur moderne',
      'Intégration de formulaires',
      'Optimisation des performances',
      'Sécurisation du site',
      'Maintenance technique',
    ],
    prix: 850000,
    duree: 'Projet (4 à 8 semaines)',
    statut: 'Disponible',
    isDefault: true,
  },
  {
    numero: 'PACK 03',
    slug: 'referencement-naturel-seo',
    nom: 'Référencement Naturel (SEO)',
    icone: 'Search',
    description:
      'Amélioration de la visibilité des sites internet sur les moteurs de recherche.',
    prestations: [
      'Audit SEO',
      'Recherche de mots-clés',
      'Optimisation technique',
      'Optimisation des contenus',
      'SEO On-page',
      'SEO Off-page',
      'Suivi du positionnement',
      'Rapports de référencement',
    ],
    prix: 350000,
    duree: 'Trimestriel',
    statut: 'Disponible',
    isDefault: true,
  },
  {
    numero: 'PACK 04',
    slug: 'referencement-payant-sea',
    nom: 'Référencement Payant (SEA)',
    icone: 'Megaphone',
    description:
      'Création et gestion de campagnes publicitaires numériques pour attirer de nouveaux prospects et développer les ventes.',
    prestations: [
      'Création de campagnes Google Ads',
      'Recherche de mots-clés publicitaires',
      'Gestion du budget publicitaire',
      'Création des annonces',
      'Optimisation des campagnes',
      'Suivi des conversions',
      'Analyse du retour sur investissement',
      'Rapports de performance',
    ],
    prix: 300000,
    duree: 'Mensuel',
    statut: 'Disponible',
    isDefault: true,
  },
];

let seededOnce = false;

export async function ensureBaseSeeded(): Promise<void> {
  if (seededOnce) return;
  try {
    for (const pack of DEFAULT_PACKS) {
      await db.insert(packs).values(pack).onConflictDoNothing({ target: packs.slug });
    }
    const existingParams = await db.select({ id: parametres.id }).from(parametres).limit(1);
    if (existingParams.length === 0) {
      await db.insert(parametres).values({
        nomEntreprise: 'EXPERT DIGITAL',
        adresse: 'Dakar, Sénégal',
        telephone: '+221 33 800 00 00',
        email: 'contact@expertdigital.sn',
        siteWeb: 'https://expertdigital.sn',
        description:
          'Agence spécialisée dans les services digitaux, le développement web et le marketing numérique.',
        devise: 'FCFA',
        formatDate: 'DD/MM/YYYY',
        notificationsActives: true,
        themeDefaut: 'light',
      });
    }
    seededOnce = true;
  } catch (error) {
    console.error('Base seed check failed:', error);
  }
}
