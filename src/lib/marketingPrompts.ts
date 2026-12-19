import type { MarketingContentType } from '../shared/types.ts';

export interface MarketingPromptContext {
  type: MarketingContentType;
  sujet: string;
  plateforme: string | null;
  objectif: string | null;
  cible: string | null;
  ton: string;
  motsCles: string | null;
  budgetEstime: number | null;
  companyName: string;
  companyDescription: string;
  devise: string;
  clientInfo?: {
    nom: string;
    entreprise: string | null;
    secteur: string | null;
    description: string | null;
  } | null;
  packInfo?: {
    nom: string;
    description: string;
    prestations: string[];
    prix: number;
    duree: string;
  } | null;
}

export interface BuiltMarketingSpec {
  systemInstruction: string;
  prompt: string;
  schema: Record<string, unknown>;
  formatResult: (data: Record<string, unknown>) => {
    titre: string;
    contenu: string;
    metaJson: Record<string, unknown>;
  };
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function asStrArray(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    : [];
}

export function buildMarketingPromptSpec(ctx: MarketingPromptContext): BuiltMarketingSpec {
  const contextLines: string[] = [
    `Agence : ${ctx.companyName} — ${ctx.companyDescription}`,
    `Devise : ${ctx.devise}`,
  ];
  if (ctx.clientInfo) {
    contextLines.push(
      `Client ciblé : ${ctx.clientInfo.nom}${ctx.clientInfo.entreprise ? ` (${ctx.clientInfo.entreprise})` : ''}${ctx.clientInfo.secteur ? ` | Secteur : ${ctx.clientInfo.secteur}` : ''}${ctx.clientInfo.description ? ` | Contexte : ${ctx.clientInfo.description}` : ''}`,
    );
  }
  if (ctx.packInfo) {
    contextLines.push(
      `Offre / Pack mis en avant : ${ctx.packInfo.nom} (${ctx.packInfo.prix.toLocaleString('fr-FR')} ${ctx.devise} / ${ctx.packInfo.duree}) — ${ctx.packInfo.description}. Inclus : ${ctx.packInfo.prestations.join(', ')}.`,
    );
  }

  const sharedBrief = [
    `Sujet / Brief : ${ctx.sujet}`,
    ctx.plateforme ? `Canal / Plateforme : ${ctx.plateforme}` : '',
    ctx.objectif ? `Objectif marketing : ${ctx.objectif}` : '',
    ctx.cible ? `Audience cible : ${ctx.cible}` : '',
    `Ton éditorial : ${ctx.ton}`,
    ctx.motsCles ? `Mots-clés à intégrer : ${ctx.motsCles}` : '',
    ctx.budgetEstime && ctx.budgetEstime > 0
      ? `Budget estimé : ${Math.round(ctx.budgetEstime).toLocaleString('fr-FR')} ${ctx.devise}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const systemInstruction = [
    `Tu es le Directeur de Création & Stratège Marketing Digital senior de **${ctx.companyName}**.`,
    `Tu produis des contenus marketing en français naturel, percutant, sans clichés ni fautes, immédiatement exploitables pour une agence digitale et ses clients.`,
    `Respecte strictement le schéma JSON demandé.`,
    '',
    'Contexte entreprise / projet :',
    ...contextLines,
  ].join('\n');

  if (ctx.type === 'publication') {
    return {
      systemInstruction,
      prompt: `Crée une publication professionnelle optimisée pour les réseaux sociaux à partir du brief suivant :\n\n${sharedBrief}\n\nInclus une accroche forte, un corps structuré et lisible, un appel à l'action clair, 6 à 10 hashtags pertinents, le meilleur créneau de publication recommandé, une idée de visuel/créa concrète, et 2 variantes d'accroches alternatives.`,
      schema: {
        type: 'object',
        properties: {
          titre: { type: 'string', description: 'Titre court interne de la publication.' },
          accroche: { type: 'string', description: 'Première phrase captivante pour stopper le défilement.' },
          corps: { type: 'string', description: 'Texte complet de la publication, aéré avec sauts de ligne.' },
          appelAction: { type: 'string', description: 'CTA clair et engageant.' },
          hashtags: { type: 'array', items: { type: 'string' }, description: '6 à 10 hashtags pertinents avec #.' },
          meilleurMoment: { type: 'string', description: 'Jour et plage horaire recommandés pour publier.' },
          ideeVisuel: { type: 'string', description: 'Direction artistique concrète du visuel ou de la vidéo.' },
          variantes: { type: 'array', items: { type: 'string' }, description: '2 accroches alternatives courtes.' },
        },
        required: ['titre', 'accroche', 'corps', 'appelAction', 'hashtags', 'meilleurMoment', 'ideeVisuel', 'variantes'],
      },
      formatResult: (d) => {
        const titre = asStr(d.titre, 'Publication sociale');
        const accroche = asStr(d.accroche);
        const corps = asStr(d.corps);
        const appelAction = asStr(d.appelAction);
        const hashtags = asStrArray(d.hashtags).map((h) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`));
        const meilleurMoment = asStr(d.meilleurMoment);
        const ideeVisuel = asStr(d.ideeVisuel);
        const variantes = asStrArray(d.variantes);

        const contenu = [
          accroche,
          '',
          corps,
          '',
          appelAction,
          '',
          hashtags.join(' '),
        ]
          .filter((l, i, arr) => !(l === '' && arr[i - 1] === ''))
          .join('\n')
          .trim();

        return {
          titre,
          contenu,
          metaJson: { accroche, corps, appelAction, hashtags, meilleurMoment, ideeVisuel, variantes },
        };
      },
    };
  }

  if (ctx.type === 'seo') {
    return {
      systemInstruction,
      prompt: `Rédige un contenu SEO complet et optimisé pour le référencement naturel à partir du brief suivant :\n\n${sharedBrief}\n\nFournis un Meta Title (<= 60 caractères), une Meta Description (<= 155 caractères), un slug URL propre, le mot-clé principal, 5 à 8 mots-clés secondaires / LSI, le plan structuré H2/H3, un article complet de qualité en Markdown, et 3 questions-réponses FAQ optimisées.`,
      schema: {
        type: 'object',
        properties: {
          titre: { type: 'string', description: 'Titre H1 principal de l’article SEO.' },
          metaTitle: { type: 'string', description: 'Balise title SEO (max 60 caractères).' },
          metaDescription: { type: 'string', description: 'Meta description persuasive (max 155 caractères).' },
          slug: { type: 'string', description: 'Slug URL en minuscules séparé par des tirets.' },
          motClePrincipal: { type: 'string', description: 'Mot-clé cible principal.' },
          motsClesSecondaires: { type: 'array', items: { type: 'string' }, description: 'Mots-clés secondaires et sémantiques.' },
          planArticle: { type: 'array', items: { type: 'string' }, description: 'Liste ordonnée des sections H2/H3.' },
          articleComplet: { type: 'string', description: 'Contenu complet rédigé en Markdown (## H2, ### H3, listes, conclusion avec CTA).' },
          faq: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string' },
                reponse: { type: 'string' },
              },
              required: ['question', 'reponse'],
            },
          },
          intentionRecherche: { type: 'string', description: 'Ex: Informationnelle, Commerciale, Transactionnelle.' },
        },
        required: [
          'titre',
          'metaTitle',
          'metaDescription',
          'slug',
          'motClePrincipal',
          'motsClesSecondaires',
          'planArticle',
          'articleComplet',
          'faq',
          'intentionRecherche',
        ],
      },
      formatResult: (d) => {
        const titre = asStr(d.titre, 'Article SEO');
        const metaTitle = asStr(d.metaTitle, titre);
        const metaDescription = asStr(d.metaDescription);
        const slug = asStr(d.slug);
        const motClePrincipal = asStr(d.motClePrincipal);
        const motsClesSecondaires = asStrArray(d.motsClesSecondaires);
        const planArticle = asStrArray(d.planArticle);
        const articleComplet = asStr(d.articleComplet);
        const intentionRecherche = asStr(d.intentionRecherche, 'Informationnelle');
        const faq = Array.isArray(d.faq)
          ? d.faq
              .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
              .map((item) => ({
                question: asStr(item.question),
                reponse: asStr(item.reponse),
              }))
              .filter((x) => x.question && x.reponse)
          : [];

        const faqMd =
          faq.length > 0
            ? `\n\n## Questions fréquentes (FAQ)\n\n${faq
                .map((f) => `### ${f.question}\n${f.reponse}`)
                .join('\n\n')}`
            : '';

        const contenu = `# ${titre}\n\n${articleComplet}${faqMd}`.trim();

        return {
          titre,
          contenu,
          metaJson: {
            metaTitle,
            metaDescription,
            slug,
            motClePrincipal,
            motsClesSecondaires,
            planArticle,
            faq,
            intentionRecherche,
          },
        };
      },
    };
  }

  // type === 'campagne'
  return {
    systemInstruction,
    prompt: `Conçois une stratégie de campagne publicitaire digitale complète et prête à lancer à partir du brief suivant :\n\n${sharedBrief}\n\nInclus un nom de campagne fort, la stratégie globale, la description précise de l'audience cible, les canaux recommandés, une répartition budgétaire cohérente totalisant 100%, 3 variantes d'annonces prêtes à publier (titre, texte principal, CTA, format), les KPIs à suivre et un plan de lancement étape par étape.`,
    schema: {
      type: 'object',
      properties: {
        titre: { type: 'string', description: 'Nom accrocheur de la campagne.' },
        strategie: { type: 'string', description: 'Angle créatif et stratégie de conversion.' },
        audienceCible: { type: 'string', description: 'Segments, critères démographiques, intérêts et zones.' },
        canauxRecommandes: { type: 'array', items: { type: 'string' }, description: 'Canaux publicitaires prioritaires.' },
        repartitionBudget: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              canal: { type: 'string' },
              pourcentage: { type: 'number' },
              justification: { type: 'string' },
            },
            required: ['canal', 'pourcentage', 'justification'],
          },
        },
        annonces: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              titre: { type: 'string' },
              textePrincipal: { type: 'string' },
              cta: { type: 'string' },
              format: { type: 'string' },
            },
            required: ['titre', 'textePrincipal', 'cta', 'format'],
          },
        },
        kpisCibles: { type: 'array', items: { type: 'string' }, description: 'Indicateurs clés à suivre (CPC, CTR, CPA, ROAS...).' },
        calendrierLancement: { type: 'array', items: { type: 'string' }, description: 'Phases chronologiques de lancement et optimisation.' },
      },
      required: [
        'titre',
        'strategie',
        'audienceCible',
        'canauxRecommandes',
        'repartitionBudget',
        'annonces',
        'kpisCibles',
        'calendrierLancement',
      ],
    },
    formatResult: (d) => {
      const titre = asStr(d.titre, 'Campagne publicitaire');
      const strategie = asStr(d.strategie);
      const audienceCible = asStr(d.audienceCible);
      const canauxRecommandes = asStrArray(d.canauxRecommandes);
      const kpisCibles = asStrArray(d.kpisCibles);
      const calendrierLancement = asStrArray(d.calendrierLancement);

      const repartitionBudget = Array.isArray(d.repartitionBudget)
        ? d.repartitionBudget
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
            .map((item) => ({
              canal: asStr(item.canal),
              pourcentage: Math.round(Number(item.pourcentage) || 0),
              justification: asStr(item.justification),
            }))
            .filter((x) => x.canal)
        : [];

      const annonces = Array.isArray(d.annonces)
        ? d.annonces
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
            .map((item) => ({
              titre: asStr(item.titre),
              textePrincipal: asStr(item.textePrincipal),
              cta: asStr(item.cta),
              format: asStr(item.format),
            }))
            .filter((x) => x.titre || x.textePrincipal)
        : [];

      const contenu = [
        `## Stratégie\n${strategie}`,
        `## Audience cible\n${audienceCible}`,
        `## Canaux recommandés\n${canauxRecommandes.map((c) => `- ${c}`).join('\n')}`,
        repartitionBudget.length > 0
          ? `## Répartition budgétaire\n${repartitionBudget
              .map((b) => `- **${b.canal}** (${b.pourcentage}%) — ${b.justification}`)
              .join('\n')}`
          : '',
        annonces.length > 0
          ? `## Variantes d'annonces\n${annonces
              .map(
                (a, idx) =>
                  `### Annonce ${idx + 1} (${a.format})\n**${a.titre}**\n${a.textePrincipal}\n*CTA :* ${a.cta}`,
              )
              .join('\n\n')}`
          : '',
        kpisCibles.length > 0
          ? `## KPIs à suivre\n${kpisCibles.map((k) => `- ${k}`).join('\n')}`
          : '',
        calendrierLancement.length > 0
          ? `## Plan de lancement\n${calendrierLancement.map((s, idx) => `${idx + 1}. ${s}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      return {
        titre,
        contenu,
        metaJson: {
          strategie,
          audienceCible,
          canauxRecommandes,
          repartitionBudget,
          annonces,
          kpisCibles,
          calendrierLancement,
        },
      };
    },
  };
}
