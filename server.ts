import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { and, asc, desc, eq, like, ne, sql } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  activites,
  aiConversations,
  aiMessages,
  clients,
  contenusMarketing,
  devis,
  devisLignes,
  documents,
  evenements,
  factureLignes,
  factures,
  notifications,
  packs,
  paiements,
  parametres,
  personnels,
  prestations,
  projetTaches,
  projets,
  sauvegardes,
  securiteConfig,
  transactionsFinancieres,
  users,
} from './src/db/schema.ts';
import { ensureBaseSeeded } from './src/db/seed.ts';
import { requireAuth, requireRoles, type AuthRequest } from './src/middleware/auth.ts';
import { buildCompanyAnalyticsSnapshot } from './src/lib/aiAnalytics.ts';
import {
  generateBusinessAnalysis,
  generateStructuredMarketingJson,
  mapGeminiError,
} from './src/lib/gemini.ts';
import { buildMarketingPromptSpec } from './src/lib/marketingPrompts.ts';
import {
  ALLOWED_DOCUMENT_MIMES,
  MAX_DOCUMENT_BYTES,
  aiChatSchema,
  backupCreateSchema,
  clientSchema,
  devisSchema,
  devisStatutSchema,
  documentUpdateSchema,
  documentUploadSchema,
  evenementSchema,
  facturePaiementSchema,
  factureSchema,
  factureStatutSchema,
  financeTransactionSchema,
  marketingGenerateSchema,
  marketingUpdateSchema,
  packSchema,
  paiementGlobalSchema,
  paiementSchema,
  parametresSchema,
  parseIdParam,
  personnelSchema,
  prestationSchema,
  projetSchema,
  projetTacheSchema,
  projetTacheUpdateSchema,
  securiteConfigSchema,
  slugify,
  tacheMoveSchema,
  userCreateSchema,
  userProfileUpdateSchema,
  userRoleUpdateSchema,
  userUpdateSchema,
} from './src/lib/validation.ts';
import type { DashboardPeriod } from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security headers (no X-Frame-Options so AI Studio iframe preview works cleanly)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
});

// Lightweight in-memory sliding-window rate limiter (zero external dependencies)
const rateLimitStore = new Map<string, number[]>();
function createRateLimiter(maxRequests: number, windowMs: number, prefix: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${prefix}:${req.ip || 'unknown'}`;
    const now = Date.now();
    const hits = (rateLimitStore.get(key) ?? []).filter((t) => now - t < windowMs);
    if (hits.length >= maxRequests) {
      const retrySec = Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: 'Trop de requêtes effectuées. Veuillez patienter quelques instants.',
      });
      return;
    }
    hits.push(now);
    rateLimitStore.set(key, hits);
    // Periodic opportunistic cleanup
    if (rateLimitStore.size > 2000) {
      for (const [k, arr] of rateLimitStore.entries()) {
        if (arr.every((t) => now - t >= windowMs)) rateLimitStore.delete(k);
      }
    }
    next();
  };
}

app.use('/api', (req, res, next) => {
  if (req.path === '/health') {
    next();
    return;
  }
  return createRateLimiter(300, 60_000, 'global')(req, res, next);
});
app.use('/api/ai', createRateLimiter(20, 60_000, 'ai'));
app.use('/api/marketing/generate', createRateLimiter(20, 60_000, 'marketing'));
app.use('/api/import', createRateLimiter(15, 60_000, 'import'));
app.use('/api/backups', (req, res, next) => {
  if (req.method === 'POST') {
    return createRateLimiter(8, 60_000, 'backup-create')(req, res, next);
  }
  next();
});

app.use(express.json({ limit: '6mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Health endpoint (does not probe DB)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Helper: log activity & optional notification
async function logActivity(params: {
  clientId?: number | null;
  clientNom: string;
  action: string;
  typePrestation?: string;
  statut?: string;
  userId?: number | null;
  notifyTitle?: string;
  notifyMessage?: string;
  notifyType?: 'info' | 'success' | 'warning' | 'danger';
  notifyCategory?: 'client' | 'echeance' | 'tache' | 'facture' | 'systeme';
  notifyLink?: string | null;
  notifyDedupKey?: string | null;
}) {
  try {
    await db.insert(activites).values({
      clientId: params.clientId ?? null,
      clientNom: params.clientNom,
      action: params.action,
      typePrestation: params.typePrestation ?? 'Général',
      statut: params.statut ?? 'Complété',
      userId: params.userId ?? null,
    });
    if (params.notifyTitle && params.notifyMessage) {
      await db
        .insert(notifications)
        .values({
          titre: params.notifyTitle,
          message: params.notifyMessage,
          type: params.notifyType ?? 'info',
          categorie: params.notifyCategory ?? 'systeme',
          lienSection: params.notifyLink ?? null,
          dedupKey: params.notifyDedupKey ?? null,
        })
        .onConflictDoNothing({ target: notifications.dedupKey });
    }
  } catch (err) {
    console.error('Activity log failed:', err);
  }
}

// Helper: Zod formatting
function sendValidationError(res: Response, issues: { message: string }[]) {
  res.status(400).json({
    error: 'Données invalides.',
    details: issues.map((i) => i.message),
  });
}

// Helper: Recalculate client payment status from real payments table
async function recalcClientPaymentStatus(clientId: number): Promise<void> {
  const [clientRow] = await db
    .select({ id: clients.id, montantContrat: clients.montantContrat })
    .from(clients)
    .where(eq(clients.id, clientId))
    .limit(1);
  if (!clientRow) return;

  const paymentRows = await db
    .select({ montant: paiements.montant })
    .from(paiements)
    .where(eq(paiements.clientId, clientId));

  const totalPaid = paymentRows.reduce((acc, r) => acc + Number(r.montant ?? 0), 0);
  const contractAmount = Number(clientRow.montantContrat ?? 0);

  let nextStatus: 'Payé' | 'Partiellement payé' | 'Impayé' = 'Impayé';
  if (totalPaid > 0 && contractAmount > 0 && totalPaid >= contractAmount) {
    nextStatus = 'Payé';
  } else if (totalPaid > 0) {
    nextStatus = 'Partiellement payé';
  }

  await db
    .update(clients)
    .set({ statutPaiement: nextStatus, updatedAt: new Date() })
    .where(eq(clients.id, clientId));
}

// Helper: Recalculate invoice paid amount & status from linked paiements rows
async function recalcFacturePaymentStatus(factureId: number): Promise<void> {
  const [fac] = await db
    .select({
      id: factures.id,
      totalTtc: factures.totalTtc,
      statut: factures.statut,
    })
    .from(factures)
    .where(eq(factures.id, factureId))
    .limit(1);
  if (!fac) return;

  const linked = await db
    .select({ montant: paiements.montant, datePaiement: paiements.datePaiement })
    .from(paiements)
    .where(eq(paiements.factureId, factureId))
    .orderBy(desc(paiements.datePaiement), desc(paiements.id));

  const totalTtc = Number(fac.totalTtc ?? 0);
  const rawPaid = linked.reduce((acc, r) => acc + Number(r.montant ?? 0), 0);
  const nextPaye = Math.min(totalTtc, Math.max(0, rawPaid));
  const latestDate = linked[0]?.datePaiement ?? null;

  let nextStatut = fac.statut;
  if (fac.statut !== 'Annulée') {
    if (totalTtc > 0 && nextPaye >= totalTtc) {
      nextStatut = 'Payée';
    } else if (nextPaye > 0) {
      nextStatut = 'Partiellement payée';
    } else if (fac.statut === 'Payée' || fac.statut === 'Partiellement payée') {
      nextStatut = 'Émise';
    }
  }

  await db
    .update(factures)
    .set({
      montantPaye: nextPaye,
      datePaiement: nextPaye > 0 ? latestDate : null,
      statut: nextStatut,
      updatedAt: new Date(),
    })
    .where(eq(factures.id, factureId));
}

// Helper: compute date range from filter period
function resolvePeriodBounds(
  periodRaw: unknown,
  startRaw: unknown,
  endRaw: unknown,
): { start: Date; end: Date; prevStart: Date; prevEnd: Date; label: string; period: DashboardPeriod } {
  const now = new Date();
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

  const period = String(periodRaw ?? 'year') as DashboardPeriod;

  if (period === 'today') {
    const prevStart = new Date(startOfToday);
    prevStart.setDate(prevStart.getDate() - 1);
    const prevEnd = new Date(endOfToday);
    prevEnd.setDate(prevEnd.getDate() - 1);
    return { start: startOfToday, end: endOfToday, prevStart, prevEnd, label: "Aujourd'hui", period };
  }
  if (period === 'week') {
    const start = new Date(startOfToday);
    const day = start.getDay();
    const diff = day === 0 ? 6 : day - 1;
    start.setDate(start.getDate() - diff);
    const prevStart = new Date(start);
    prevStart.setDate(prevStart.getDate() - 7);
    const prevEnd = new Date(start);
    prevEnd.setMilliseconds(-1);
    return { start, end: endOfToday, prevStart, prevEnd, label: 'Cette semaine', period };
  }
  if (period === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const prevEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    return { start, end: endOfToday, prevStart, prevEnd, label: 'Ce mois', period };
  }
  if (period === 'custom' && typeof startRaw === 'string' && typeof endRaw === 'string' && startRaw && endRaw) {
    const s = new Date(`${startRaw}T00:00:00`);
    const e = new Date(`${endRaw}T23:59:59.999`);
    if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && s <= e) {
      const span = e.getTime() - s.getTime();
      const prevEnd = new Date(s.getTime() - 1);
      const prevStart = new Date(prevEnd.getTime() - span);
      return {
        start: s,
        end: e,
        prevStart,
        prevEnd,
        label: `Du ${startRaw} au ${endRaw}`,
        period,
      };
    }
  }
  // Default: year
  const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
  const prevStart = new Date(now.getFullYear() - 1, 0, 1, 0, 0, 0, 0);
  const prevEnd = new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999);
  return { start, end: endOfToday, prevStart, prevEnd, label: 'Cette année', period: 'year' };
}

function inRange(dateStr: string | Date | null | undefined, start: Date, end: Date): boolean {
  if (!dateStr) return false;
  const d =
    dateStr instanceof Date
      ? dateStr
      : new Date(dateStr.length === 10 ? `${dateStr}T12:00:00` : dateStr);
  if (Number.isNaN(d.getTime())) return false;
  return d >= start && d <= end;
}

function calcPercentChange(current: number, previous: number): number {
  if (previous <= 0) {
    return current > 0 ? 100 : 0;
  }
  return Math.round(((current - previous) / previous) * 100);
}

// ==========================================
// AUTH & USERS
// ==========================================

app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
  await ensureBaseSeeded();
  res.json({ user: req.appUser });
});

app.put('/api/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = userProfileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const [updated] = await db
      .update(users)
      .set({
        displayName: parsed.data.displayName,
        ...(parsed.data.photoUrl !== undefined ? { photoUrl: parsed.data.photoUrl } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.appUser!.id))
      .returning();

    res.json({
      user: {
        id: updated.id,
        uid: updated.uid,
        email: updated.email,
        displayName: updated.displayName,
        photoUrl: updated.photoUrl,
        role: updated.role,
        telephone: updated.telephone ?? null,
        poste: updated.poste ?? null,
        isActive: updated.isActive ?? true,
        lastLoginAt: updated.lastLoginAt ? updated.lastLoginAt.toISOString() : null,
      },
    });
  } catch (error) {
    console.error('Failed to update profile:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour le profil.' });
  }
});

function serializeUserRow(u: typeof users.$inferSelect) {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoUrl: u.photoUrl,
    role: u.role,
    telephone: u.telephone ?? null,
    poste: u.poste ?? null,
    isActive: u.isActive ?? true,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    isInvited: u.uid.startsWith('invited:'),
    createdAt: u.createdAt.toISOString(),
  };
}

function userRoleDisplayLabel(role: string): string {
  if (role === 'admin') return 'Administrateur';
  if (role === 'gestionnaire') return 'Manager';
  return 'Employé';
}

async function countOtherActiveAdmins(excludeId: number): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.isActive, true), ne(users.id, excludeId)));
  return Number(rows[0]?.count ?? 0);
}

app.get('/api/users', requireAuth, requireRoles('admin'), async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(users)
      .orderBy(desc(users.createdAt));
    res.json({ users: rows.map(serializeUserRow) });
  } catch (error) {
    console.error('Failed to list users:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des utilisateurs.' });
  }
});

app.post('/api/users', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const parsed = userCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }

  const email = parsed.data.email.toLowerCase();
  try {
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({ error: 'Un utilisateur avec cette adresse e-mail existe déjà.' });
      return;
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: `invited:${email}`,
        email,
        displayName: parsed.data.displayName,
        role: parsed.data.role,
        telephone: parsed.data.telephone || null,
        poste: parsed.data.poste || null,
        isActive: parsed.data.isActive,
      })
      .returning();

    await db.insert(activites).values({
      clientNom: created.displayName,
      action: `Invitation utilisateur (${userRoleDisplayLabel(created.role)})`,
      typePrestation: 'Administration',
      statut: created.isActive ? 'En attente' : 'Désactivé',
      userId: req.appUser!.id,
    });

    res.status(201).json({ user: serializeUserRow(created) });
  } catch (error) {
    console.error('Failed to create user:', error);
    res.status(500).json({ error: 'Impossible de créer l’utilisateur.' });
  }
});

app.put('/api/users/:id', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant utilisateur invalide.' });
    return;
  }
  const parsed = userUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }

  try {
    const existingRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const target = existingRows[0];

    if (id === req.appUser!.id) {
      if (parsed.data.role !== 'admin') {
        res.status(400).json({ error: 'Vous ne pouvez pas retirer vos propres droits administrateur.' });
        return;
      }
      if (!parsed.data.isActive) {
        res.status(400).json({ error: 'Vous ne pouvez pas désactiver votre propre compte.' });
        return;
      }
    }

    const wasActiveAdmin = target.role === 'admin' && target.isActive;
    const willBeActiveAdmin = parsed.data.role === 'admin' && parsed.data.isActive;
    if (wasActiveAdmin && !willBeActiveAdmin) {
      const otherAdmins = await countOtherActiveAdmins(id);
      if (otherAdmins === 0) {
        res.status(400).json({
          error: 'Impossible de modifier ce compte : il doit rester au moins un administrateur actif.',
        });
        return;
      }
    }

    const [updated] = await db
      .update(users)
      .set({
        displayName: parsed.data.displayName,
        role: parsed.data.role,
        telephone: parsed.data.telephone || null,
        poste: parsed.data.poste || null,
        isActive: parsed.data.isActive,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();

    await db.insert(activites).values({
      clientNom: updated.displayName,
      action: `Mise à jour utilisateur (${userRoleDisplayLabel(updated.role)})`,
      typePrestation: 'Administration',
      statut: updated.isActive ? 'Actif' : 'Désactivé',
      userId: req.appUser!.id,
    });

    res.json({ user: serializeUserRow(updated) });
  } catch (error) {
    console.error('Failed to update user:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour l’utilisateur.' });
  }
});

app.put('/api/users/:id/role', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant utilisateur invalide.' });
    return;
  }
  const parsed = userRoleUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  if (id === req.appUser!.id && parsed.data.role !== 'admin') {
    res.status(400).json({ error: 'Vous ne pouvez pas retirer vos propres droits administrateur.' });
    return;
  }
  try {
    const existingRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const target = existingRows[0];
    if (target.role === 'admin' && target.isActive && parsed.data.role !== 'admin') {
      const otherAdmins = await countOtherActiveAdmins(id);
      if (otherAdmins === 0) {
        res.status(400).json({
          error: 'Impossible de modifier ce rôle : il doit rester au moins un administrateur actif.',
        });
        return;
      }
    }

    const [updated] = await db
      .update(users)
      .set({ role: parsed.data.role, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();

    await db.insert(activites).values({
      clientNom: updated.displayName,
      action: `Changement de rôle → ${userRoleDisplayLabel(updated.role)}`,
      typePrestation: 'Administration',
      statut: 'Complété',
      userId: req.appUser!.id,
    });

    res.json({ user: serializeUserRow(updated) });
  } catch (error) {
    console.error('Failed to update user role:', error);
    res.status(500).json({ error: 'Impossible de modifier le rôle.' });
  }
});

app.delete('/api/users/:id', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant utilisateur invalide.' });
    return;
  }
  if (id === req.appUser!.id) {
    res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte.' });
    return;
  }

  try {
    const existingRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const target = existingRows[0];

    if (target.role === 'admin' && target.isActive) {
      const otherAdmins = await countOtherActiveAdmins(id);
      if (otherAdmins === 0) {
        res.status(400).json({
          error: 'Impossible de supprimer le dernier administrateur actif.',
        });
        return;
      }
    }

    await db.delete(users).where(eq(users.id, id));

    await db.insert(activites).values({
      clientNom: target.displayName,
      action: `Suppression utilisateur (${target.email})`,
      typePrestation: 'Administration',
      statut: 'Complété',
      userId: req.appUser!.id,
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Failed to delete user:', error);
    res.status(500).json({ error: 'Impossible de supprimer l’utilisateur.' });
  }
});

// ==========================================
// DASHBOARD
// ==========================================

app.get('/api/dashboard', requireAuth, async (req, res) => {
  await ensureBaseSeeded();
  try {
    const { start, end, prevStart, prevEnd } = resolvePeriodBounds(
      req.query.period,
      req.query.start,
      req.query.end,
    );

    const [allStaff, allClients, allPacks, allPrestations, allPayments, recentActs] =
      await Promise.all([
        db.select().from(personnels),
        db.select().from(clients),
        db.select().from(packs).orderBy(packs.id),
        db.select().from(prestations),
        db.select().from(paiements),
        db.select().from(activites).orderBy(desc(activites.dateActivite)).limit(10),
      ]);

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);

    const staffInPeriod = allStaff.filter((s) => inRange(s.dateRecrutement, start, end)).length;
    const staffPrevPeriod = allStaff.filter((s) => inRange(s.dateRecrutement, prevStart, prevEnd)).length;

    const clientsInPeriod = allClients.filter((c) => inRange(c.dateSouscription, start, end));
    const clientsPrevPeriod = allClients.filter((c) => inRange(c.dateSouscription, prevStart, prevEnd));

    const activeClients = allClients.filter((c) => c.statutClient === 'Actif');
    const activeClientsPrev = allClients.filter(
      (c) => c.statutClient === 'Actif' && inRange(c.dateSouscription, prevStart, prevEnd),
    );

    const caTotalAll = allClients.reduce((sum, c) => sum + Number(c.montantContrat ?? 0), 0);
    const caPeriod = clientsInPeriod.reduce((sum, c) => sum + Number(c.montantContrat ?? 0), 0);
    const caPrevPeriod = clientsPrevPeriod.reduce((sum, c) => sum + Number(c.montantContrat ?? 0), 0);

    const caMonth = allClients
      .filter((c) => inRange(c.dateSouscription, monthStart, monthEnd))
      .reduce((sum, c) => sum + Number(c.montantContrat ?? 0), 0);
    const caPrevMonth = allClients
      .filter((c) => inRange(c.dateSouscription, prevMonthStart, prevMonthEnd))
      .reduce((sum, c) => sum + Number(c.montantContrat ?? 0), 0);

    const encours = allPrestations.filter((p) => p.statut === 'En cours').length;
    const encoursPrev = allPrestations.filter(
      (p) => p.statut === 'En cours' && inRange(p.dateDebut, prevStart, prevEnd),
    ).length;

    // 6-month sliding window for line & bar charts
    const monthNames = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
    const revenueByMonth: { month: string; ca: number; encaisse: number }[] = [];
    const newClientsByMonth: { month: string; count: number; prevCount: number }[] = [];

    for (let i = 5; i >= 0; i--) {
      const ref = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const mStart = new Date(ref.getFullYear(), ref.getMonth(), 1, 0, 0, 0, 0);
      const mEnd = new Date(ref.getFullYear(), ref.getMonth() + 1, 0, 23, 59, 59, 999);
      const pRef = new Date(ref.getFullYear() - 1, ref.getMonth(), 1);
      const pStart = new Date(pRef.getFullYear(), pRef.getMonth(), 1, 0, 0, 0, 0);
      const pEnd = new Date(pRef.getFullYear(), pRef.getMonth() + 1, 0, 23, 59, 59, 999);

      const mClients = allClients.filter((c) => inRange(c.dateSouscription, mStart, mEnd));
      const pClients = allClients.filter((c) => inRange(c.dateSouscription, pStart, pEnd));
      const mPayments = allPayments.filter((p) => inRange(p.datePaiement, mStart, mEnd));

      const label = `${monthNames[ref.getMonth()]} ${String(ref.getFullYear()).slice(-2)}`;
      revenueByMonth.push({
        month: label,
        ca: mClients.reduce((acc, c) => acc + Number(c.montantContrat ?? 0), 0),
        encaisse: mPayments.reduce((acc, p) => acc + Number(p.montant ?? 0), 0),
      });
      newClientsByMonth.push({
        month: label,
        count: mClients.length,
        prevCount: pClients.length,
      });
    }

    const totalClientCount = allClients.length;
    const clientsByPack = allPacks.map((pack) => {
      const matched = clientsInPeriod.filter((c) => c.packId === pack.id);
      const allMatched = allClients.filter((c) => c.packId === pack.id);
      const count = allMatched.length;
      const percentage = totalClientCount > 0 ? Math.round((count / totalClientCount) * 100) : 0;
      return {
        name: pack.nom,
        numero: pack.numero,
        count,
        percentage,
        ca: matched.reduce((acc, c) => acc + Number(c.montantContrat ?? 0), 0),
      };
    });

    const packPerformance = allPacks.map((pack) => {
      const matchedAll = allClients.filter((c) => c.packId === pack.id);
      return {
        name: pack.nom.replace('Référencement Naturel (SEO)', 'SEO').replace('Référencement Payant (SEA)', 'SEA').replace('Gestion des Réseaux Sociaux', 'Réseaux Sociaux').replace('Création de Sites Web', 'Sites Web'),
        clients: matchedAll.length,
        ca: matchedAll.reduce((acc, c) => acc + Number(c.montantContrat ?? 0), 0),
      };
    });

    res.json({
      kpis: {
        totalPersonnels: {
          value: allStaff.length,
          change: calcPercentChange(staffInPeriod, staffPrevPeriod),
        },
        totalClients: {
          value: allClients.length,
          change: calcPercentChange(clientsInPeriod.length, clientsPrevPeriod.length),
        },
        totalPacks: {
          value: allPacks.length,
          change: 0,
        },
        clientsActifs: {
          value: activeClients.length,
          change: calcPercentChange(
            activeClients.filter((c) => inRange(c.dateSouscription, start, end)).length,
            activeClientsPrev.length,
          ),
        },
        nouveauxClients: {
          value: clientsInPeriod.length,
          change: calcPercentChange(clientsInPeriod.length, clientsPrevPeriod.length),
        },
        chiffreAffairesTotal: {
          value: caTotalAll,
          change: calcPercentChange(caPeriod, caPrevPeriod),
        },
        chiffreAffairesMois: {
          value: caMonth,
          change: calcPercentChange(caMonth, caPrevMonth),
        },
        prestationsEnCours: {
          value: encours,
          change: calcPercentChange(encours, encoursPrev),
        },
      },
      charts: {
        revenueByMonth,
        clientsByPack: clientsByPack.map(({ name, numero, count, percentage }) => ({
          name,
          numero,
          count,
          percentage,
        })),
        newClientsByMonth,
        packPerformance,
      },
      recentActivities: recentActs,
    });
  } catch (error) {
    console.error('Dashboard aggregation failed:', error);
    res.status(500).json({ error: 'Erreur lors du calcul du tableau de bord.' });
  }
});

// ==========================================
// PERSONNELS CRUD
// ==========================================

app.get('/api/personnels', requireAuth, async (_req, res) => {
  try {
    const rows = await db.select().from(personnels).orderBy(desc(personnels.createdAt));
    res.json({ personnels: rows });
  } catch (error) {
    console.error('Failed to fetch personnels:', error);
    res.status(500).json({ error: 'Erreur lors du chargement du personnel.' });
  }
});

app.post('/api/personnels', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const parsed = personnelSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const data = parsed.data;
    const [created] = await db
      .insert(personnels)
      .values({
        photoUrl: data.photoUrl ?? null,
        nom: data.nom,
        prenom: data.prenom,
        sexe: data.sexe,
        dateNaissance: data.dateNaissance || null,
        telephone: data.telephone,
        email: data.email,
        adresse: data.adresse || null,
        poste: data.poste,
        departement: data.departement,
        dateRecrutement: data.dateRecrutement,
        typeContrat: data.typeContrat,
        salaireMensuel: Math.round(data.salaireMensuel),
        statut: data.statut,
        description: data.description || null,
        createdByUserId: req.appUser?.id ?? null,
      })
      .returning();

    await logActivity({
      clientNom: `${created.prenom} ${created.nom}`,
      action: 'Ajout d’un membre du personnel',
      typePrestation: created.departement,
      statut: created.statut,
      userId: req.appUser?.id,
      notifyTitle: 'Nouveau membre',
      notifyMessage: `${created.prenom} ${created.nom} (${created.poste}) a été ajouté à l’équipe.`,
      notifyType: 'success',
    });

    res.status(201).json({ personnel: created });
  } catch (error) {
    console.error('Failed to create personnel:', error);
    res.status(500).json({ error: 'Impossible d’enregistrer le membre du personnel.' });
  }
});

app.put('/api/personnels/:id', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  const parsed = personnelSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const data = parsed.data;
    const [updated] = await db
      .update(personnels)
      .set({
        photoUrl: data.photoUrl ?? null,
        nom: data.nom,
        prenom: data.prenom,
        sexe: data.sexe,
        dateNaissance: data.dateNaissance || null,
        telephone: data.telephone,
        email: data.email,
        adresse: data.adresse || null,
        poste: data.poste,
        departement: data.departement,
        dateRecrutement: data.dateRecrutement,
        typeContrat: data.typeContrat,
        salaireMensuel: Math.round(data.salaireMensuel),
        statut: data.statut,
        description: data.description || null,
        updatedAt: new Date(),
      })
      .where(eq(personnels.id, id))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Membre du personnel introuvable.' });
      return;
    }

    await logActivity({
      clientNom: `${updated.prenom} ${updated.nom}`,
      action: 'Mise à jour du dossier personnel',
      typePrestation: updated.departement,
      statut: updated.statut,
      userId: req.appUser?.id,
    });

    res.json({ personnel: updated });
  } catch (error) {
    console.error('Failed to update personnel:', error);
    res.status(500).json({ error: 'Impossible de modifier le membre du personnel.' });
  }
});

app.delete('/api/personnels/:id', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  try {
    const [deleted] = await db
      .delete(personnels)
      .where(eq(personnels.id, id))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: 'Membre du personnel introuvable.' });
      return;
    }

    await logActivity({
      clientNom: `${deleted.prenom} ${deleted.nom}`,
      action: 'Suppression d’un membre du personnel',
      typePrestation: deleted.departement,
      statut: 'Supprimé',
      userId: req.appUser?.id,
      notifyTitle: 'Membre retiré',
      notifyMessage: `${deleted.prenom} ${deleted.nom} a été supprimé de la liste du personnel.`,
      notifyType: 'warning',
    });

    res.json({ deletedId: deleted.id });
  } catch (error) {
    console.error('Failed to delete personnel:', error);
    res.status(500).json({ error: 'Impossible de supprimer le membre du personnel.' });
  }
});

// ==========================================
// PACKS CRUD
// ==========================================

app.get('/api/packs', requireAuth, async (_req, res) => {
  await ensureBaseSeeded();
  try {
    const [packRows, clientCounts] = await Promise.all([
      db.select().from(packs).orderBy(packs.id),
      db
        .select({
          packId: clients.packId,
          count: sql<number>`count(*)::int`,
        })
        .from(clients)
        .groupBy(clients.packId),
    ]);

    const countMap = new Map<number, number>();
    for (const c of clientCounts) {
      if (c.packId !== null) countMap.set(c.packId, Number(c.count));
    }

    const enriched = packRows.map((p) => ({
      ...p,
      clientCount: countMap.get(p.id) ?? 0,
    }));

    res.json({ packs: enriched });
  } catch (error) {
    console.error('Failed to fetch packs:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des packs.' });
  }
});

app.post('/api/packs', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const parsed = packSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const data = parsed.data;
    const baseSlug = slugify(`${data.numero}-${data.nom}`) || `pack-${Date.now()}`;
    const existingSlug = await db
      .select({ id: packs.id })
      .from(packs)
      .where(eq(packs.slug, baseSlug))
      .limit(1);
    const slug = existingSlug.length > 0 ? `${baseSlug}-${Date.now()}` : baseSlug;

    const [created] = await db
      .insert(packs)
      .values({
        numero: data.numero,
        slug,
        nom: data.nom,
        icone: data.icone,
        description: data.description,
        prestations: data.prestations,
        prix: Math.round(data.prix),
        duree: data.duree,
        statut: data.statut,
        isDefault: false,
      })
      .returning();

    await logActivity({
      clientNom: 'EXPERT DIGITAL',
      action: `Création du pack ${created.nom}`,
      typePrestation: created.numero,
      statut: created.statut,
      userId: req.appUser?.id,
      notifyTitle: 'Nouveau pack créé',
      notifyMessage: `${created.numero} – ${created.nom} est désormais configuré.`,
      notifyType: 'success',
    });

    res.status(201).json({ pack: { ...created, clientCount: 0 } });
  } catch (error) {
    console.error('Failed to create pack:', error);
    res.status(500).json({ error: 'Impossible de créer le pack.' });
  }
});

app.put('/api/packs/:id', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant pack invalide.' });
    return;
  }
  const parsed = packSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const data = parsed.data;
    const [updated] = await db
      .update(packs)
      .set({
        numero: data.numero,
        nom: data.nom,
        icone: data.icone,
        description: data.description,
        prestations: data.prestations,
        prix: Math.round(data.prix),
        duree: data.duree,
        statut: data.statut,
        updatedAt: new Date(),
      })
      .where(eq(packs.id, id))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Pack introuvable.' });
      return;
    }

    await logActivity({
      clientNom: 'EXPERT DIGITAL',
      action: `Modification du pack ${updated.nom}`,
      typePrestation: updated.numero,
      statut: updated.statut,
      userId: req.appUser?.id,
    });

    res.json({ pack: updated });
  } catch (error) {
    console.error('Failed to update pack:', error);
    res.status(500).json({ error: 'Impossible de modifier le pack.' });
  }
});

app.delete('/api/packs/:id', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant pack invalide.' });
    return;
  }
  try {
    const [deleted] = await db.delete(packs).where(eq(packs.id, id)).returning();
    if (!deleted) {
      res.status(404).json({ error: 'Pack introuvable.' });
      return;
    }

    await logActivity({
      clientNom: 'EXPERT DIGITAL',
      action: `Suppression du pack ${deleted.nom}`,
      typePrestation: deleted.numero,
      statut: 'Supprimé',
      userId: req.appUser?.id,
    });

    res.json({ deletedId: deleted.id });
  } catch (error) {
    console.error('Failed to delete pack:', error);
    res.status(500).json({ error: 'Impossible de supprimer le pack.' });
  }
});

// ==========================================
// CLIENTS CRUD + DETAILS + PRESTATIONS + PAIEMENTS
// ==========================================

app.get('/api/clients', requireAuth, async (_req, res) => {
  try {
    const [clientRows, packRows, paymentSums] = await Promise.all([
      db.select().from(clients).orderBy(desc(clients.createdAt)),
      db.select().from(packs),
      db
        .select({
          clientId: paiements.clientId,
          total: sql<number>`coalesce(sum(${paiements.montant}), 0)::bigint`,
        })
        .from(paiements)
        .groupBy(paiements.clientId),
    ]);

    const packMap = new Map(packRows.map((p) => [p.id, p]));
    const payMap = new Map(paymentSums.map((s) => [s.clientId, Number(s.total)]));

    const enriched = clientRows.map((c) => {
      const p = c.packId ? packMap.get(c.packId) : undefined;
      return {
        ...c,
        packNom: p?.nom ?? null,
        packNumero: p?.numero ?? null,
        packPrix: p ? Number(p.prix) : null,
        packDuree: p?.duree ?? null,
        totalPaye: payMap.get(c.id) ?? 0,
      };
    });

    res.json({ clients: enriched });
  } catch (error) {
    console.error('Failed to fetch clients:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des clients.' });
  }
});

app.get('/api/clients/:id', requireAuth, async (req, res) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant client invalide.' });
    return;
  }
  try {
    const [clientRow] = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
    if (!clientRow) {
      res.status(404).json({ error: 'Client introuvable.' });
      return;
    }

    const [packRow, clientPrestations, clientPaiements, clientActivites, allPacks] =
      await Promise.all([
        clientRow.packId
          ? db.select().from(packs).where(eq(packs.id, clientRow.packId)).limit(1)
          : Promise.resolve([]),
        db
          .select()
          .from(prestations)
          .where(eq(prestations.clientId, id))
          .orderBy(desc(prestations.createdAt)),
        db
          .select()
          .from(paiements)
          .where(eq(paiements.clientId, id))
          .orderBy(desc(paiements.datePaiement), desc(paiements.id)),
        db
          .select()
          .from(activites)
          .where(eq(activites.clientId, id))
          .orderBy(desc(activites.dateActivite))
          .limit(30),
        db.select().from(packs),
      ]);

    const packMap = new Map(allPacks.map((p) => [p.id, p]));
    const totalPaye = clientPaiements.reduce((sum, p) => sum + Number(p.montant ?? 0), 0);

    res.json({
      client: {
        ...clientRow,
        packNom: packRow[0]?.nom ?? null,
        packNumero: packRow[0]?.numero ?? null,
        packPrix: packRow[0] ? Number(packRow[0].prix) : null,
        packDuree: packRow[0]?.duree ?? null,
        totalPaye,
      },
      prestations: clientPrestations.map((pr) => ({
        ...pr,
        packNom: pr.packId ? packMap.get(pr.packId)?.nom ?? null : null,
      })),
      paiements: clientPaiements,
      activites: clientActivites,
    });
  } catch (error) {
    console.error('Failed to fetch client detail:', error);
    res.status(500).json({ error: 'Erreur lors du chargement du dossier client.' });
  }
});

app.post(
  '/api/clients',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const parsed = clientSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const lastRows = await db
        .select({ id: clients.id })
        .from(clients)
        .orderBy(desc(clients.id))
        .limit(1);
      const nextNum = (lastRows[0]?.id ?? 0) + 1;
      const codeClient = `ED-${String(nextNum).padStart(4, '0')}`;

      let packInfo: typeof packs.$inferSelect | undefined;
      if (data.packId) {
        const [p] = await db.select().from(packs).where(eq(packs.id, data.packId)).limit(1);
        packInfo = p;
      }

      const [created] = await db
        .insert(clients)
        .values({
          codeClient,
          photoUrl: data.photoUrl ?? null,
          nomComplet: data.nomComplet,
          typeClient: data.typeClient,
          telephone: data.telephone,
          email: data.email,
          adresse: data.adresse || null,
          secteurActivite: data.secteurActivite || null,
          nomEntreprise: data.nomEntreprise || null,
          packId: packInfo?.id ?? null,
          dateSouscription: data.dateSouscription,
          dateDebut: data.dateDebut || null,
          dateFin: data.dateFin || null,
          montantContrat: Math.round(data.montantContrat),
          modePaiement: data.modePaiement,
          statutPaiement: data.statutPaiement,
          statutClient: data.statutClient,
          description: data.description || null,
          createdByUserId: req.appUser?.id ?? null,
        })
        .returning();

      // Automatically create an initial prestation linked to the chosen pack
      if (packInfo) {
        await db.insert(prestations).values({
          clientId: created.id,
          packId: packInfo.id,
          titre: `${packInfo.numero} – ${packInfo.nom}`,
          statut: created.statutClient === 'Actif' ? 'En cours' : 'Planifiée',
          dateDebut: created.dateDebut || created.dateSouscription,
          dateFin: created.dateFin || null,
          notes: created.description || 'Prestation initialisée automatiquement à la souscription.',
        });
      }

      // If marked Payé at creation, record the initial payment entry so reports & totals stay coherent
      if (created.statutPaiement === 'Payé' && Number(created.montantContrat) > 0) {
        await db.insert(paiements).values({
          clientId: created.id,
          montant: Math.round(Number(created.montantContrat)),
          datePaiement: created.dateSouscription,
          modePaiement: created.modePaiement,
          reference: `INIT-${created.codeClient}`,
          notes: 'Règlement initial enregistré lors de la création du client.',
          createdByUserId: req.appUser?.id ?? null,
        });
      }

      await logActivity({
        clientId: created.id,
        clientNom: created.nomComplet,
        action: 'Inscription client & souscription',
        typePrestation: packInfo?.nom ?? 'Sans pack',
        statut: created.statutClient,
        userId: req.appUser?.id,
        notifyTitle: 'Nouveau client',
        notifyMessage: `${created.nomComplet} a souscrit à ${packInfo?.nom ?? 'une prestation'}.`,
        notifyType: 'success',
        notifyCategory: 'client',
        notifyLink: 'clients',
        notifyDedupKey: `nouveau-client:${created.id}`,
      });

      res.status(201).json({
        client: {
          ...created,
          packNom: packInfo?.nom ?? null,
          packNumero: packInfo?.numero ?? null,
          totalPaye: created.statutPaiement === 'Payé' ? Number(created.montantContrat) : 0,
        },
      });
    } catch (error) {
      console.error('Failed to create client:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le client.' });
    }
  },
);

app.put(
  '/api/clients/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant client invalide.' });
      return;
    }
    const parsed = clientSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      let packInfo: typeof packs.$inferSelect | undefined;
      if (data.packId) {
        const [p] = await db.select().from(packs).where(eq(packs.id, data.packId)).limit(1);
        packInfo = p;
      }

      const [updated] = await db
        .update(clients)
        .set({
          photoUrl: data.photoUrl ?? null,
          nomComplet: data.nomComplet,
          typeClient: data.typeClient,
          telephone: data.telephone,
          email: data.email,
          adresse: data.adresse || null,
          secteurActivite: data.secteurActivite || null,
          nomEntreprise: data.nomEntreprise || null,
          packId: packInfo?.id ?? null,
          dateSouscription: data.dateSouscription,
          dateDebut: data.dateDebut || null,
          dateFin: data.dateFin || null,
          montantContrat: Math.round(data.montantContrat),
          modePaiement: data.modePaiement,
          statutPaiement: data.statutPaiement,
          statutClient: data.statutClient,
          description: data.description || null,
          updatedAt: new Date(),
        })
        .where(eq(clients.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Client introuvable.' });
        return;
      }

      await logActivity({
        clientId: updated.id,
        clientNom: updated.nomComplet,
        action: 'Mise à jour du contrat client',
        typePrestation: packInfo?.nom ?? 'Général',
        statut: updated.statutClient,
        userId: req.appUser?.id,
      });

      res.json({
        client: {
          ...updated,
          packNom: packInfo?.nom ?? null,
          packNumero: packInfo?.numero ?? null,
        },
      });
    } catch (error) {
      console.error('Failed to update client:', error);
      res.status(500).json({ error: 'Impossible de modifier le client.' });
    }
  },
);

app.delete(
  '/api/clients/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant client invalide.' });
      return;
    }
    try {
      const [deleted] = await db.delete(clients).where(eq(clients.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Client introuvable.' });
        return;
      }

      await logActivity({
        clientId: null,
        clientNom: deleted.nomComplet,
        action: 'Suppression du dossier client',
        typePrestation: 'Administration',
        statut: 'Supprimé',
        userId: req.appUser?.id,
        notifyTitle: 'Client supprimé',
        notifyMessage: `Le dossier ${deleted.nomComplet} (${deleted.codeClient}) a été supprimé.`,
        notifyType: 'warning',
      });

      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete client:', error);
      res.status(500).json({ error: 'Impossible de supprimer le client.' });
    }
  },
);

// Unified global payments ledger & CRUD
app.get('/api/paiements', requireAuth, async (_req, res) => {
  try {
    const [paymentRows, clientRows, factureRows] = await Promise.all([
      db.select().from(paiements).orderBy(desc(paiements.datePaiement), desc(paiements.id)),
      db
        .select({
          id: clients.id,
          nomComplet: clients.nomComplet,
          codeClient: clients.codeClient,
          nomEntreprise: clients.nomEntreprise,
        })
        .from(clients),
      db.select({ id: factures.id, numero: factures.numero }).from(factures),
    ]);

    const clientMap = new Map(clientRows.map((c) => [c.id, c]));
    const factureMap = new Map(factureRows.map((f) => [f.id, f.numero]));

    res.json({
      paiements: paymentRows.map((p) => {
        const cl = clientMap.get(p.clientId);
        return {
          ...p,
          clientNom: cl?.nomComplet ?? null,
          clientCode: cl?.codeClient ?? null,
          clientEntreprise: cl?.nomEntreprise ?? null,
          factureNumero: p.factureId ? factureMap.get(p.factureId) ?? null : null,
        };
      }),
    });
  } catch (error) {
    console.error('Failed to fetch paiements:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des paiements.' });
  }
});

app.post(
  '/api/paiements',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const parsed = paiementGlobalSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const [clientRow] = await db
        .select()
        .from(clients)
        .where(eq(clients.id, data.clientId))
        .limit(1);
      if (!clientRow) {
        res.status(404).json({ error: 'Client introuvable.' });
        return;
      }

      let linkedFactureId: number | null = null;
      let linkedFactureNumero: string | null = null;
      if (data.factureId) {
        const [facRow] = await db
          .select({ id: factures.id, numero: factures.numero, clientId: factures.clientId })
          .from(factures)
          .where(eq(factures.id, data.factureId))
          .limit(1);
        if (!facRow || (facRow.clientId && facRow.clientId !== data.clientId)) {
          res.status(400).json({ error: 'Facture introuvable ou non associée à ce client.' });
          return;
        }
        linkedFactureId = facRow.id;
        linkedFactureNumero = facRow.numero;
      }

      const [created] = await db
        .insert(paiements)
        .values({
          clientId: data.clientId,
          factureId: linkedFactureId,
          montant: Math.round(data.montant),
          datePaiement: data.datePaiement,
          modePaiement: data.modePaiement,
          reference: data.reference || null,
          notes: data.notes || null,
          createdByUserId: req.appUser?.id ?? null,
        })
        .returning();

      await recalcClientPaymentStatus(data.clientId);
      if (linkedFactureId) {
        await recalcFacturePaymentStatus(linkedFactureId);
      }

      await logActivity({
        clientId: data.clientId,
        clientNom: clientRow.nomComplet,
        action: `Paiement reçu (${new Intl.NumberFormat('fr-FR').format(created.montant)} FCFA)${linkedFactureNumero ? ` — ${linkedFactureNumero}` : ''}`,
        typePrestation: created.modePaiement,
        statut: 'Payé',
        userId: req.appUser?.id,
        notifyTitle: 'Paiement enregistré',
        notifyMessage: `${clientRow.nomComplet} : ${new Intl.NumberFormat('fr-FR').format(created.montant)} FCFA.`,
        notifyType: 'success',
      });

      res.status(201).json({
        paiement: {
          ...created,
          clientNom: clientRow.nomComplet,
          clientCode: clientRow.codeClient,
          clientEntreprise: clientRow.nomEntreprise,
          factureNumero: linkedFactureNumero,
        },
      });
    } catch (error) {
      console.error('Failed to create paiement:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le paiement.' });
    }
  },
);

app.put(
  '/api/paiements/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant paiement invalide.' });
      return;
    }
    const parsed = paiementGlobalSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const [existing] = await db.select().from(paiements).where(eq(paiements.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Paiement introuvable.' });
        return;
      }
      const data = parsed.data;
      const [clientRow] = await db
        .select()
        .from(clients)
        .where(eq(clients.id, data.clientId))
        .limit(1);
      if (!clientRow) {
        res.status(404).json({ error: 'Client introuvable.' });
        return;
      }

      let linkedFactureId: number | null = null;
      if (data.factureId) {
        const [facRow] = await db
          .select({ id: factures.id, clientId: factures.clientId })
          .from(factures)
          .where(eq(factures.id, data.factureId))
          .limit(1);
        if (!facRow || (facRow.clientId && facRow.clientId !== data.clientId)) {
          res.status(400).json({ error: 'Facture introuvable ou non associée à ce client.' });
          return;
        }
        linkedFactureId = facRow.id;
      }

      const [updated] = await db
        .update(paiements)
        .set({
          clientId: data.clientId,
          factureId: linkedFactureId,
          montant: Math.round(data.montant),
          datePaiement: data.datePaiement,
          modePaiement: data.modePaiement,
          reference: data.reference || null,
          notes: data.notes || null,
        })
        .where(eq(paiements.id, id))
        .returning();

      await recalcClientPaymentStatus(existing.clientId);
      if (data.clientId !== existing.clientId) {
        await recalcClientPaymentStatus(data.clientId);
      }
      if (existing.factureId) {
        await recalcFacturePaymentStatus(existing.factureId);
      }
      if (linkedFactureId && linkedFactureId !== existing.factureId) {
        await recalcFacturePaymentStatus(linkedFactureId);
      }

      res.json({ paiement: updated });
    } catch (error) {
      console.error('Failed to update paiement:', error);
      res.status(500).json({ error: 'Impossible de modifier le paiement.' });
    }
  },
);

// Client payments
app.post(
  '/api/clients/:id/paiements',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const clientId = parseIdParam(String(req.params.id));
    if (!clientId) {
      res.status(400).json({ error: 'Identifiant client invalide.' });
      return;
    }
    const parsed = paiementSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const [clientRow] = await db
        .select()
        .from(clients)
        .where(eq(clients.id, clientId))
        .limit(1);
      if (!clientRow) {
        res.status(404).json({ error: 'Client introuvable.' });
        return;
      }

      let linkedFactureId: number | null = null;
      if (parsed.data.factureId) {
        const [facRow] = await db
          .select({ id: factures.id, clientId: factures.clientId })
          .from(factures)
          .where(eq(factures.id, parsed.data.factureId))
          .limit(1);
        if (facRow && (!facRow.clientId || facRow.clientId === clientId)) {
          linkedFactureId = facRow.id;
        }
      }

      const [created] = await db
        .insert(paiements)
        .values({
          clientId,
          factureId: linkedFactureId,
          montant: Math.round(parsed.data.montant),
          datePaiement: parsed.data.datePaiement,
          modePaiement: parsed.data.modePaiement,
          reference: parsed.data.reference || null,
          notes: parsed.data.notes || null,
          createdByUserId: req.appUser?.id ?? null,
        })
        .returning();

      await recalcClientPaymentStatus(clientId);
      if (linkedFactureId) {
        await recalcFacturePaymentStatus(linkedFactureId);
      }

      await logActivity({
        clientId,
        clientNom: clientRow.nomComplet,
        action: `Paiement reçu (${new Intl.NumberFormat('fr-FR').format(created.montant)} FCFA)`,
        typePrestation: created.modePaiement,
        statut: 'Payé',
        userId: req.appUser?.id,
        notifyTitle: 'Paiement enregistré',
        notifyMessage: `${clientRow.nomComplet} : ${new Intl.NumberFormat('fr-FR').format(created.montant)} FCFA.`,
        notifyType: 'success',
      });

      res.status(201).json({ paiement: created });
    } catch (error) {
      console.error('Failed to add payment:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le paiement.' });
    }
  },
);

app.delete(
  '/api/paiements/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant paiement invalide.' });
      return;
    }
    try {
      const [deleted] = await db.delete(paiements).where(eq(paiements.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Paiement introuvable.' });
        return;
      }
      await recalcClientPaymentStatus(deleted.clientId);
      if (deleted.factureId) {
        await recalcFacturePaymentStatus(deleted.factureId);
      }
      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete payment:', error);
      res.status(500).json({ error: 'Impossible de supprimer le paiement.' });
    }
  },
);

// Client prestations
app.post(
  '/api/clients/:id/prestations',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const clientId = parseIdParam(String(req.params.id));
    if (!clientId) {
      res.status(400).json({ error: 'Identifiant client invalide.' });
      return;
    }
    const parsed = prestationSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const [clientRow] = await db
        .select()
        .from(clients)
        .where(eq(clients.id, clientId))
        .limit(1);
      if (!clientRow) {
        res.status(404).json({ error: 'Client introuvable.' });
        return;
      }

      const [created] = await db
        .insert(prestations)
        .values({
          clientId,
          packId: parsed.data.packId ?? clientRow.packId ?? null,
          titre: parsed.data.titre,
          statut: parsed.data.statut,
          dateDebut: parsed.data.dateDebut,
          dateFin: parsed.data.dateFin || null,
          notes: parsed.data.notes || null,
        })
        .returning();

      await logActivity({
        clientId,
        clientNom: clientRow.nomComplet,
        action: `Nouvelle prestation : ${created.titre}`,
        typePrestation: created.titre,
        statut: created.statut,
        userId: req.appUser?.id,
      });

      res.status(201).json({ prestation: created });
    } catch (error) {
      console.error('Failed to create prestation:', error);
      res.status(500).json({ error: 'Impossible d’ajouter la prestation.' });
    }
  },
);

app.put(
  '/api/prestations/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const parsed = prestationSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const [updated] = await db
        .update(prestations)
        .set({
          titre: parsed.data.titre,
          statut: parsed.data.statut,
          dateDebut: parsed.data.dateDebut,
          dateFin: parsed.data.dateFin || null,
          notes: parsed.data.notes || null,
          updatedAt: new Date(),
        })
        .where(eq(prestations.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Prestation introuvable.' });
        return;
      }
      res.json({ prestation: updated });
    } catch (error) {
      console.error('Failed to update prestation:', error);
      res.status(500).json({ error: 'Impossible de modifier la prestation.' });
    }
  },
);

app.delete(
  '/api/prestations/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    try {
      const [deleted] = await db.delete(prestations).where(eq(prestations.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Prestation introuvable.' });
        return;
      }
      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete prestation:', error);
      res.status(500).json({ error: 'Impossible de supprimer la prestation.' });
    }
  },
);

// ==========================================
// REPORTS
// ==========================================

app.get('/api/reports', requireAuth, async (req, res) => {
  await ensureBaseSeeded();
  try {
    const type = String(req.query.type ?? 'general');
    const { start, end, label } = resolvePeriodBounds(
      req.query.period,
      req.query.start,
      req.query.end,
    );

    const [allStaff, allClients, allPacks, allPrestations, allPayments] = await Promise.all([
      db.select().from(personnels).orderBy(desc(personnels.createdAt)),
      db.select().from(clients).orderBy(desc(clients.dateSouscription)),
      db.select().from(packs).orderBy(packs.id),
      db.select().from(prestations).orderBy(desc(prestations.dateDebut)),
      db.select().from(paiements).orderBy(desc(paiements.datePaiement)),
    ]);

    const packMap = new Map(allPacks.map((p) => [p.id, p]));
    const clientMap = new Map(allClients.map((c) => [c.id, c]));

    const periodClients = allClients.filter((c) => inRange(c.dateSouscription, start, end));
    const periodPayments = allPayments.filter((p) => inRange(p.datePaiement, start, end));
    const periodPrestations = allPrestations.filter((pr) => inRange(pr.dateDebut, start, end));

    const generatedAt = new Date().toISOString();
    const fmt = (n: number) => `${new Intl.NumberFormat('fr-FR').format(Math.round(n))} FCFA`;

    if (type === 'personnels') {
      const activeCount = allStaff.filter((s) => s.statut === 'Actif').length;
      const masseSalariale = allStaff.reduce((acc, s) => acc + Number(s.salaireMensuel ?? 0), 0);
      const deptMap = new Map<string, number>();
      for (const s of allStaff) {
        deptMap.set(s.departement, (deptMap.get(s.departement) ?? 0) + 1);
      }
      res.json({
        type,
        periodLabel: label,
        generatedAt,
        metrics: [
          { label: 'Total personnels', value: String(allStaff.length) },
          { label: 'Membres actifs', value: String(activeCount) },
          { label: 'Masse salariale mensuelle', value: fmt(masseSalariale) },
          { label: 'Départements', value: String(deptMap.size) },
        ],
        columns: ['Nom complet', 'Poste', 'Département', 'Contrat', 'Salaire (FCFA)', 'Recrutement', 'Statut'],
        rows: allStaff.map((s) => [
          `${s.prenom} ${s.nom}`,
          s.poste,
          s.departement,
          s.typeContrat,
          Number(s.salaireMensuel ?? 0),
          s.dateRecrutement,
          s.statut,
        ]),
        chartData: Array.from(deptMap.entries()).map(([name, value]) => ({ name, value })),
      });
      return;
    }

    if (type === 'clients') {
      const actifs = periodClients.filter((c) => c.statutClient === 'Actif').length;
      const ca = periodClients.reduce((acc, c) => acc + Number(c.montantContrat ?? 0), 0);
      const entreprises = periodClients.filter((c) => c.typeClient === 'Entreprise').length;
      res.json({
        type,
        periodLabel: label,
        generatedAt,
        metrics: [
          { label: 'Clients (période)', value: String(periodClients.length) },
          { label: 'Clients actifs', value: String(actifs) },
          { label: 'Entreprises', value: String(entreprises) },
          { label: 'Valeur contrats', value: fmt(ca) },
        ],
        columns: ['Code', 'Client', 'Type', 'Pack', 'Montant (FCFA)', 'Souscription', 'Paiement', 'Statut'],
        rows: periodClients.map((c) => [
          c.codeClient,
          c.nomComplet,
          c.typeClient,
          c.packId ? packMap.get(c.packId)?.nom ?? '—' : '—',
          Number(c.montantContrat ?? 0),
          c.dateSouscription,
          c.statutPaiement,
          c.statutClient,
        ]),
        chartData: [
          { name: 'Actif', value: periodClients.filter((c) => c.statutClient === 'Actif').length },
          { name: 'En attente', value: periodClients.filter((c) => c.statutClient === 'En attente').length },
          { name: 'Inactif', value: periodClients.filter((c) => c.statutClient === 'Inactif').length },
        ],
      });
      return;
    }

    if (type === 'ventes') {
      const enCours = periodPrestations.filter((p) => p.statut === 'En cours').length;
      const terminees = periodPrestations.filter((p) => p.statut === 'Terminée').length;
      res.json({
        type,
        periodLabel: label,
        generatedAt,
        metrics: [
          { label: 'Prestations (période)', value: String(periodPrestations.length) },
          { label: 'En cours', value: String(enCours) },
          { label: 'Terminées', value: String(terminees) },
          { label: 'Packs disponibles', value: String(allPacks.filter((p) => p.statut === 'Disponible').length) },
        ],
        columns: ['Client', 'Prestation', 'Pack', 'Date début', 'Date fin', 'Statut'],
        rows: periodPrestations.map((pr) => [
          clientMap.get(pr.clientId)?.nomComplet ?? '—',
          pr.titre,
          pr.packId ? packMap.get(pr.packId)?.nom ?? '—' : '—',
          pr.dateDebut,
          pr.dateFin ?? '—',
          pr.statut,
        ]),
        chartData: [
          { name: 'Planifiée', value: periodPrestations.filter((p) => p.statut === 'Planifiée').length },
          { name: 'En cours', value: enCours },
          { name: 'En pause', value: periodPrestations.filter((p) => p.statut === 'En pause').length },
          { name: 'Terminée', value: terminees },
        ],
      });
      return;
    }

    if (type === 'ca') {
      const totalContrats = periodClients.reduce((acc, c) => acc + Number(c.montantContrat ?? 0), 0);
      const totalEncaisse = periodPayments.reduce((acc, p) => acc + Number(p.montant ?? 0), 0);
      const reste = Math.max(0, totalContrats - totalEncaisse);
      const monthNames = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
      const buckets = new Map<string, { ca: number; encaisse: number }>();
      for (const c of periodClients) {
        const d = new Date(`${c.dateSouscription}T12:00:00`);
        if (Number.isNaN(d.getTime())) continue;
        const k = `${monthNames[d.getMonth()]} ${d.getFullYear()}`;
        const prev = buckets.get(k) ?? { ca: 0, encaisse: 0 };
        prev.ca += Number(c.montantContrat ?? 0);
        buckets.set(k, prev);
      }
      for (const p of periodPayments) {
        const d = new Date(`${p.datePaiement}T12:00:00`);
        if (Number.isNaN(d.getTime())) continue;
        const k = `${monthNames[d.getMonth()]} ${d.getFullYear()}`;
        const prev = buckets.get(k) ?? { ca: 0, encaisse: 0 };
        prev.encaisse += Number(p.montant ?? 0);
        buckets.set(k, prev);
      }
      res.json({
        type,
        periodLabel: label,
        generatedAt,
        metrics: [
          { label: 'CA contractuel', value: fmt(totalContrats) },
          { label: 'Total encaissé', value: fmt(totalEncaisse) },
          { label: 'Reste à recouvrer', value: fmt(reste) },
          { label: 'Contrats signés', value: String(periodClients.length) },
        ],
        columns: ['Période', 'CA contractuel (FCFA)', 'Encaissé (FCFA)', 'Solde (FCFA)'],
        rows: Array.from(buckets.entries()).map(([k, v]) => [
          k,
          v.ca,
          v.encaisse,
          Math.max(0, v.ca - v.encaisse),
        ]),
        chartData: Array.from(buckets.entries()).map(([name, v]) => ({
          name,
          value: v.ca,
          secondary: v.encaisse,
        })),
      });
      return;
    }

    if (type === 'paiements') {
      const total = periodPayments.reduce((acc, p) => acc + Number(p.montant ?? 0), 0);
      const modeMap = new Map<string, number>();
      for (const p of periodPayments) {
        modeMap.set(p.modePaiement, (modeMap.get(p.modePaiement) ?? 0) + Number(p.montant ?? 0));
      }
      res.json({
        type,
        periodLabel: label,
        generatedAt,
        metrics: [
          { label: 'Nombre de paiements', value: String(periodPayments.length) },
          { label: 'Total encaissé', value: fmt(total) },
          { label: 'Clients payés', value: String(allClients.filter((c) => c.statutPaiement === 'Payé').length) },
          { label: 'Clients impayés', value: String(allClients.filter((c) => c.statutPaiement === 'Impayé').length) },
        ],
        columns: ['Date', 'Client', 'Montant (FCFA)', 'Mode', 'Référence'],
        rows: periodPayments.map((p) => [
          p.datePaiement,
          clientMap.get(p.clientId)?.nomComplet ?? '—',
          Number(p.montant ?? 0),
          p.modePaiement,
          p.reference ?? '—',
        ]),
        chartData: Array.from(modeMap.entries()).map(([name, value]) => ({ name, value })),
      });
      return;
    }

    if (type === 'packs') {
      const rowsData = allPacks.map((pack) => {
        const matched = periodClients.filter((c) => c.packId === pack.id);
        const ca = matched.reduce((acc, c) => acc + Number(c.montantContrat ?? 0), 0);
        return { pack, count: matched.length, ca };
      });
      const totalCA = rowsData.reduce((acc, r) => acc + r.ca, 0);
      const topPack = rowsData.slice().sort((a, b) => b.count - a.count)[0];
      res.json({
        type,
        periodLabel: label,
        generatedAt,
        metrics: [
          { label: 'Packs commercialisés', value: String(allPacks.length) },
          { label: 'Souscriptions (période)', value: String(rowsData.reduce((a, b) => a + b.count, 0)) },
          { label: 'CA généré par packs', value: fmt(totalCA) },
          { label: 'Pack le plus demandé', value: topPack && topPack.count > 0 ? topPack.pack.numero : '—' },
        ],
        columns: ['Numéro', 'Nom du pack', 'Prix catalogue (FCFA)', 'Clients (période)', 'CA généré (FCFA)', 'Statut'],
        rows: rowsData.map((r) => [
          r.pack.numero,
          r.pack.nom,
          Number(r.pack.prix ?? 0),
          r.count,
          r.ca,
          r.pack.statut,
        ]),
        chartData: rowsData.map((r) => ({ name: r.pack.numero, value: r.ca, secondary: r.count })),
      });
      return;
    }

    // Default: general company report
    const caPeriod = periodClients.reduce((acc, c) => acc + Number(c.montantContrat ?? 0), 0);
    const encaissePeriod = periodPayments.reduce((acc, p) => acc + Number(p.montant ?? 0), 0);
    const masseSal = allStaff.reduce((acc, s) => acc + Number(s.salaireMensuel ?? 0), 0);
    res.json({
      type: 'general',
      periodLabel: label,
      generatedAt,
      metrics: [
        { label: 'Personnels', value: String(allStaff.length) },
        { label: 'Clients (période)', value: String(periodClients.length) },
        { label: 'CA contractuel', value: fmt(caPeriod) },
        { label: 'Total encaissé', value: fmt(encaissePeriod) },
      ],
      columns: ['Indicateur', 'Valeur'],
      rows: [
        ['Total personnels enregistrés', allStaff.length],
        ['Personnels actifs', allStaff.filter((s) => s.statut === 'Actif').length],
        ['Masse salariale mensuelle (FCFA)', masseSal],
        ['Total clients enregistrés', allClients.length],
        ['Clients actifs', allClients.filter((c) => c.statutClient === 'Actif').length],
        ['Nouveaux clients sur la période', periodClients.length],
        ['Packs actifs', allPacks.filter((p) => p.statut === 'Disponible').length],
        ['Prestations en cours', allPrestations.filter((p) => p.statut === 'En cours').length],
        ['Chiffre d’affaires contractuel (FCFA)', caPeriod],
        ['Paiements encaissés sur la période (FCFA)', encaissePeriod],
      ],
      chartData: allPacks.map((pack) => ({
        name: pack.numero,
        value: periodClients
          .filter((c) => c.packId === pack.id)
          .reduce((acc, c) => acc + Number(c.montantContrat ?? 0), 0),
      })),
    });
  } catch (error) {
    console.error('Failed to generate report:', error);
    res.status(500).json({ error: 'Erreur lors de la génération du rapport.' });
  }
});

// ==========================================
// EVENEMENTS / CALENDRIER CRUD
// ==========================================

app.get('/api/evenements', requireAuth, async (req, res) => {
  try {
    const includeDeadlines = req.query.includeDeadlines !== 'false';
    const [eventRows, clientRows, staffRows, prestationRows] = await Promise.all([
      db.select().from(evenements).orderBy(evenements.dateEvenement, evenements.heureDebut),
      db.select().from(clients),
      db.select().from(personnels),
      db.select().from(prestations),
    ]);

    const clientMap = new Map(clientRows.map((c) => [c.id, c]));
    const staffMap = new Map(staffRows.map((p) => [p.id, p]));

    const enrichedEvents = eventRows.map((ev) => {
      const cl = ev.clientId ? clientMap.get(ev.clientId) : undefined;
      const st = ev.personnelId ? staffMap.get(ev.personnelId) : undefined;
      return {
        ...ev,
        clientNom: cl?.nomComplet ?? null,
        personnelNom: st ? `${st.prenom} ${st.nom}` : null,
        source: 'evenement' as const,
      };
    });

    const autoDeadlines = includeDeadlines
      ? [
          ...clientRows
            .filter((c) => c.dateFin && /^\d{4}-\d{2}-\d{2}$/.test(c.dateFin))
            .map((c) => ({
              id: -100000 - c.id,
              titre: `Fin de contrat — ${c.nomComplet}`,
              type: 'Échéance' as const,
              dateEvenement: c.dateFin!,
              heureDebut: null,
              heureFin: null,
              journeeEntiere: true,
              lieu: null,
              description: `Échéance contractuelle (${c.codeClient}). Statut paiement : ${c.statutPaiement}.`,
              clientId: c.id,
              clientNom: c.nomComplet,
              personnelId: null,
              personnelNom: null,
              priorite: (c.statutPaiement === 'Impayé' ? 'Haute' : 'Normale') as 'Haute' | 'Normale',
              statut: (c.statutClient === 'Inactif' ? 'Terminé' : 'Planifié') as 'Terminé' | 'Planifié',
              source: 'contrat' as const,
            })),
          ...prestationRows
            .filter((pr) => pr.dateFin && /^\d{4}-\d{2}-\d{2}$/.test(pr.dateFin))
            .map((pr) => {
              const cl = clientMap.get(pr.clientId);
              return {
                id: -200000 - pr.id,
                titre: `Échéance prestation — ${pr.titre}`,
                type: 'Échéance' as const,
                dateEvenement: pr.dateFin!,
                heureDebut: null,
                heureFin: null,
                journeeEntiere: true,
                lieu: null,
                description: pr.notes || 'Date de fin prévue pour cette prestation.',
                clientId: pr.clientId,
                clientNom: cl?.nomComplet ?? null,
                personnelId: null,
                personnelNom: null,
                priorite: (pr.statut === 'En cours' ? 'Haute' : 'Normale') as 'Haute' | 'Normale',
                statut: (pr.statut === 'Terminée' ? 'Terminé' : 'Planifié') as 'Terminé' | 'Planifié',
                source: 'prestation' as const,
              };
            }),
        ]
      : [];

    res.json({ evenements: [...enrichedEvents, ...autoDeadlines] });
  } catch (error) {
    console.error('Failed to fetch evenements:', error);
    res.status(500).json({ error: 'Erreur lors du chargement du calendrier.' });
  }
});

app.post(
  '/api/evenements',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const parsed = evenementSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const [created] = await db
        .insert(evenements)
        .values({
          titre: data.titre,
          type: data.type,
          dateEvenement: data.dateEvenement,
          heureDebut: data.journeeEntiere ? null : data.heureDebut || null,
          heureFin: data.journeeEntiere ? null : data.heureFin || null,
          journeeEntiere: data.journeeEntiere,
          lieu: data.lieu || null,
          description: data.description || null,
          clientId: data.clientId ?? null,
          personnelId: data.personnelId ?? null,
          priorite: data.priorite,
          statut: data.statut,
          createdByUserId: req.appUser?.id ?? null,
        })
        .returning();

      let clientNom = 'EXPERT DIGITAL';
      if (created.clientId) {
        const [cl] = await db
          .select({ nomComplet: clients.nomComplet })
          .from(clients)
          .where(eq(clients.id, created.clientId))
          .limit(1);
        if (cl) clientNom = cl.nomComplet;
      }

      await logActivity({
        clientId: created.clientId,
        clientNom,
        action: `${created.type} planifié(e) : ${created.titre}`,
        typePrestation: 'Calendrier',
        statut: created.statut,
        userId: req.appUser?.id,
        notifyTitle: `Nouveau : ${created.type}`,
        notifyMessage: `${created.titre} prévu le ${created.dateEvenement}${created.heureDebut ? ` à ${created.heureDebut}` : ''}.`,
        notifyType: created.type === 'Échéance' ? 'warning' : 'info',
        notifyCategory: 'echeance',
        notifyLink: 'calendrier',
      });

      res.status(201).json({ evenement: { ...created, source: 'evenement' } });
    } catch (error) {
      console.error('Failed to create evenement:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer l’événement.' });
    }
  },
);

app.put(
  '/api/evenements/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant d’événement invalide.' });
      return;
    }
    const parsed = evenementSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const [updated] = await db
        .update(evenements)
        .set({
          titre: data.titre,
          type: data.type,
          dateEvenement: data.dateEvenement,
          heureDebut: data.journeeEntiere ? null : data.heureDebut || null,
          heureFin: data.journeeEntiere ? null : data.heureFin || null,
          journeeEntiere: data.journeeEntiere,
          lieu: data.lieu || null,
          description: data.description || null,
          clientId: data.clientId ?? null,
          personnelId: data.personnelId ?? null,
          priorite: data.priorite,
          statut: data.statut,
          updatedAt: new Date(),
        })
        .where(eq(evenements.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Événement introuvable.' });
        return;
      }

      await logActivity({
        clientId: updated.clientId,
        clientNom: updated.titre,
        action: `Mise à jour calendrier (${updated.dateEvenement})`,
        typePrestation: updated.type,
        statut: updated.statut,
        userId: req.appUser?.id,
      });

      res.json({ evenement: { ...updated, source: 'evenement' } });
    } catch (error) {
      console.error('Failed to update evenement:', error);
      res.status(500).json({ error: 'Impossible de modifier l’événement.' });
    }
  },
);

app.delete(
  '/api/evenements/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant d’événement invalide.' });
      return;
    }
    try {
      const [deleted] = await db.delete(evenements).where(eq(evenements.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Événement introuvable.' });
        return;
      }

      await logActivity({
        clientId: deleted.clientId,
        clientNom: deleted.titre,
        action: `Suppression ${deleted.type.toLowerCase()}`,
        typePrestation: 'Calendrier',
        statut: 'Supprimé',
        userId: req.appUser?.id,
      });

      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete evenement:', error);
      res.status(500).json({ error: 'Impossible de supprimer l’événement.' });
    }
  },
);

// ==========================================
// DEVIS CRUD (AUTHORITATIVE SERVER-SIDE TOTALS)
// ==========================================

function computeDevisTotals(
  rawLignes: {
    packId?: number | null;
    designation: string;
    description?: string | null;
    quantite: number;
    prixUnitaire: number;
  }[],
  remisePourcent: number,
  tvaPourcent: number,
) {
  const lignes = rawLignes.map((l, idx) => {
    const qty = Number(l.quantite);
    const pu = Math.round(Number(l.prixUnitaire));
    const totalLigne = Math.round(qty * pu);
    return {
      packId: l.packId ?? null,
      designation: l.designation,
      description: l.description || null,
      quantite: qty,
      prixUnitaire: pu,
      totalLigne,
      ordre: idx,
    };
  });

  const sousTotalHt = lignes.reduce((acc, l) => acc + l.totalLigne, 0);
  const remisePct = Math.min(100, Math.max(0, Number(remisePourcent || 0)));
  const tvaPct = Math.min(100, Math.max(0, Number(tvaPourcent || 0)));
  const montantRemise = Math.round((sousTotalHt * remisePct) / 100);
  const totalHtApresRemise = Math.max(0, sousTotalHt - montantRemise);
  const montantTva = Math.round((totalHtApresRemise * tvaPct) / 100);
  const totalTtc = totalHtApresRemise + montantTva;

  return {
    lignes,
    remisePourcent: remisePct,
    tvaPourcent: tvaPct,
    sousTotalHt,
    montantRemise,
    totalHtApresRemise,
    montantTva,
    totalTtc,
  };
}

app.get('/api/devis', requireAuth, async (_req, res) => {
  try {
    const [allDevis, allLignes] = await Promise.all([
      db.select().from(devis).orderBy(desc(devis.createdAt)),
      db.select().from(devisLignes).orderBy(devisLignes.ordre, devisLignes.id),
    ]);

    const linesByDevis = new Map<number, (typeof allLignes)[number][]>();
    for (const l of allLignes) {
      const arr = linesByDevis.get(l.devisId) ?? [];
      arr.push(l);
      linesByDevis.set(l.devisId, arr);
    }

    res.json({
      devis: allDevis.map((d) => ({
        ...d,
        lignes: linesByDevis.get(d.id) ?? [],
      })),
    });
  } catch (error) {
    console.error('Failed to fetch devis:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des devis.' });
  }
});

app.post(
  '/api/devis',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const parsed = devisSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const calc = computeDevisTotals(data.lignes, data.remisePourcent, data.tvaPourcent);
      const year = new Date().getFullYear();

      const lastRows = await db
        .select({ id: devis.id })
        .from(devis)
        .orderBy(desc(devis.id))
        .limit(1);
      const nextNum = (lastRows[0]?.id ?? 0) + 1;
      const numero = `DEV-${year}-${String(nextNum).padStart(4, '0')}`;

      const result = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(devis)
          .values({
            numero,
            clientId: data.clientId ?? null,
            clientNom: data.clientNom,
            clientEmail: data.clientEmail || null,
            clientTelephone: data.clientTelephone || null,
            clientEntreprise: data.clientEntreprise || null,
            clientAdresse: data.clientAdresse || null,
            objet: data.objet,
            dateEmission: data.dateEmission,
            dateValidite: data.dateValidite,
            remisePourcent: calc.remisePourcent,
            tvaPourcent: calc.tvaPourcent,
            sousTotalHt: calc.sousTotalHt,
            montantRemise: calc.montantRemise,
            totalHtApresRemise: calc.totalHtApresRemise,
            montantTva: calc.montantTva,
            totalTtc: calc.totalTtc,
            conditions: data.conditions || null,
            notes: data.notes || null,
            statut: data.statut,
            createdByUserId: req.appUser?.id ?? null,
          })
          .returning();

        const insertedLines = await tx
          .insert(devisLignes)
          .values(calc.lignes.map((l) => ({ ...l, devisId: created.id })))
          .returning();

        return { ...created, lignes: insertedLines };
      });

      await logActivity({
        clientId: result.clientId,
        clientNom: result.clientNom,
        action: `Création du devis ${result.numero} (${new Intl.NumberFormat('fr-FR').format(result.totalTtc)} FCFA)`,
        typePrestation: 'Devis',
        statut: result.statut,
        userId: req.appUser?.id,
        notifyTitle: 'Nouveau devis créé',
        notifyMessage: `${result.numero} pour ${result.clientNom} : ${result.objet}.`,
        notifyType: 'success',
      });

      res.status(201).json({ devis: result });
    } catch (error) {
      console.error('Failed to create devis:', error);
      res.status(500).json({ error: 'Impossible de créer le devis.' });
    }
  },
);

app.put(
  '/api/devis/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant devis invalide.' });
      return;
    }
    const parsed = devisSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const calc = computeDevisTotals(data.lignes, data.remisePourcent, data.tvaPourcent);

      const result = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(devis)
          .set({
            clientId: data.clientId ?? null,
            clientNom: data.clientNom,
            clientEmail: data.clientEmail || null,
            clientTelephone: data.clientTelephone || null,
            clientEntreprise: data.clientEntreprise || null,
            clientAdresse: data.clientAdresse || null,
            objet: data.objet,
            dateEmission: data.dateEmission,
            dateValidite: data.dateValidite,
            remisePourcent: calc.remisePourcent,
            tvaPourcent: calc.tvaPourcent,
            sousTotalHt: calc.sousTotalHt,
            montantRemise: calc.montantRemise,
            totalHtApresRemise: calc.totalHtApresRemise,
            montantTva: calc.montantTva,
            totalTtc: calc.totalTtc,
            conditions: data.conditions || null,
            notes: data.notes || null,
            statut: data.statut,
            updatedAt: new Date(),
          })
          .where(eq(devis.id, id))
          .returning();

        if (!updated) return null;

        await tx.delete(devisLignes).where(eq(devisLignes.devisId, id));
        const insertedLines = await tx
          .insert(devisLignes)
          .values(calc.lignes.map((l) => ({ ...l, devisId: id })))
          .returning();

        return { ...updated, lignes: insertedLines };
      });

      if (!result) {
        res.status(404).json({ error: 'Devis introuvable.' });
        return;
      }

      await logActivity({
        clientId: result.clientId,
        clientNom: result.clientNom,
        action: `Mise à jour du devis ${result.numero}`,
        typePrestation: 'Devis',
        statut: result.statut,
        userId: req.appUser?.id,
      });

      res.json({ devis: result });
    } catch (error) {
      console.error('Failed to update devis:', error);
      res.status(500).json({ error: 'Impossible de modifier le devis.' });
    }
  },
);

app.patch(
  '/api/devis/:id/statut',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant devis invalide.' });
      return;
    }
    const parsed = devisStatutSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const [updated] = await db
        .update(devis)
        .set({ statut: parsed.data.statut, updatedAt: new Date() })
        .where(eq(devis.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Devis introuvable.' });
        return;
      }

      await logActivity({
        clientId: updated.clientId,
        clientNom: updated.clientNom,
        action: `Devis ${updated.numero} passé à « ${updated.statut} »`,
        typePrestation: 'Devis',
        statut: updated.statut,
        userId: req.appUser?.id,
      });

      res.json({ devis: updated });
    } catch (error) {
      console.error('Failed to update devis status:', error);
      res.status(500).json({ error: 'Impossible de modifier le statut du devis.' });
    }
  },
);

app.delete(
  '/api/devis/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant devis invalide.' });
      return;
    }
    try {
      const [deleted] = await db.delete(devis).where(eq(devis.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Devis introuvable.' });
        return;
      }

      await logActivity({
        clientId: deleted.clientId,
        clientNom: deleted.clientNom,
        action: `Suppression du devis ${deleted.numero}`,
        typePrestation: 'Devis',
        statut: 'Supprimé',
        userId: req.appUser?.id,
      });

      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete devis:', error);
      res.status(500).json({ error: 'Impossible de supprimer le devis.' });
    }
  },
);

// ==========================================
// FACTURATION CRUD (AUTO-NUMBERING & SERVER TOTALS)
// ==========================================

function formatLocalToday(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysLocal(baseISO: string, days: number): string {
  const d = new Date(`${baseISO}T12:00:00`);
  if (Number.isNaN(d.getTime())) return formatLocalToday();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function generateNextFactureNumero(tx: DbTx, year: number): Promise<string> {
  const prefix = `FAC-${year}-`;
  const existing = await tx
    .select({ numero: factures.numero })
    .from(factures)
    .where(like(factures.numero, `${prefix}%`));
  let maxSeq = 0;
  for (const row of existing) {
    const suffix = row.numero.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      const n = Number(suffix);
      if (Number.isSafeInteger(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

function normalizeFacturePayment(
  requestedStatut: string,
  requestedMontantPaye: number | undefined,
  requestedDatePaiement: string | null | undefined,
  totalTtc: number,
  fallbackDate: string,
) {
  let montantPaye = Math.round(Math.max(0, Number(requestedMontantPaye ?? 0)));
  if (montantPaye > totalTtc) montantPaye = totalTtc;
  let statut = requestedStatut;
  let datePaiement = requestedDatePaiement || null;

  if (statut === 'Payée') {
    montantPaye = totalTtc;
    if (!datePaiement) datePaiement = fallbackDate;
  } else if (statut === 'Annulée') {
    // Keep explicit montantPaye as recorded, do not auto-mark paid
  } else if (totalTtc > 0 && montantPaye >= totalTtc) {
    statut = 'Payée';
    if (!datePaiement) datePaiement = fallbackDate;
  } else if (montantPaye > 0 && montantPaye < totalTtc && statut !== 'En retard') {
    statut = 'Partiellement payée';
  }

  return { statut, montantPaye, datePaiement };
}

app.get('/api/factures', requireAuth, async (_req, res) => {
  try {
    const [allFactures, allLignes] = await Promise.all([
      db.select().from(factures).orderBy(desc(factures.createdAt), desc(factures.id)),
      db.select().from(factureLignes).orderBy(factureLignes.ordre, factureLignes.id),
    ]);

    const linesByFacture = new Map<number, (typeof allLignes)[number][]>();
    for (const l of allLignes) {
      const arr = linesByFacture.get(l.factureId) ?? [];
      arr.push(l);
      linesByFacture.set(l.factureId, arr);
    }

    res.json({
      factures: allFactures.map((f) => ({
        ...f,
        lignes: linesByFacture.get(f.id) ?? [],
      })),
    });
  } catch (error) {
    console.error('Failed to fetch factures:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des factures.' });
  }
});

app.post(
  '/api/factures',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const parsed = factureSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const calc = computeDevisTotals(data.lignes, data.remisePourcent, data.tvaPourcent);
      const emissionYear = Number(data.dateEmission.slice(0, 4)) || new Date().getFullYear();
      const normalized = normalizeFacturePayment(
        data.statut,
        data.montantPaye,
        data.datePaiement,
        calc.totalTtc,
        formatLocalToday(),
      );

      let devisNumero: string | null = null;
      if (data.devisId) {
        const [dRow] = await db
          .select({ numero: devis.numero })
          .from(devis)
          .where(eq(devis.id, data.devisId))
          .limit(1);
        devisNumero = dRow?.numero ?? null;
      }

      const result = await db.transaction(async (tx) => {
        const numero = await generateNextFactureNumero(tx, emissionYear);
        const [created] = await tx
          .insert(factures)
          .values({
            numero,
            devisId: data.devisId ?? null,
            devisNumero,
            clientId: data.clientId ?? null,
            clientNom: data.clientNom,
            clientEmail: data.clientEmail || null,
            clientTelephone: data.clientTelephone || null,
            clientEntreprise: data.clientEntreprise || null,
            clientAdresse: data.clientAdresse || null,
            objet: data.objet,
            dateEmission: data.dateEmission,
            dateEcheance: data.dateEcheance,
            modePaiement: data.modePaiement,
            remisePourcent: calc.remisePourcent,
            tvaPourcent: calc.tvaPourcent,
            sousTotalHt: calc.sousTotalHt,
            montantRemise: calc.montantRemise,
            totalHtApresRemise: calc.totalHtApresRemise,
            montantTva: calc.montantTva,
            totalTtc: calc.totalTtc,
            montantPaye: normalized.montantPaye,
            datePaiement: normalized.datePaiement,
            conditions: data.conditions || null,
            notes: data.notes || null,
            statut: normalized.statut,
            createdByUserId: req.appUser?.id ?? null,
          })
          .returning();

        const insertedLines = await tx
          .insert(factureLignes)
          .values(calc.lignes.map((l) => ({ ...l, factureId: created.id })))
          .returning();

        return { ...created, lignes: insertedLines };
      });

      await logActivity({
        clientId: result.clientId,
        clientNom: result.clientNom,
        action: `Création de la facture ${result.numero} (${new Intl.NumberFormat('fr-FR').format(result.totalTtc)} FCFA)`,
        typePrestation: 'Facturation',
        statut: result.statut,
        userId: req.appUser?.id,
        notifyTitle: 'Nouvelle facture créée',
        notifyMessage: `${result.numero} pour ${result.clientNom} : ${result.objet}.`,
        notifyType: 'success',
        notifyCategory: 'facture',
        notifyLink: 'facturation',
      });

      res.status(201).json({ facture: result });
    } catch (error) {
      console.error('Failed to create facture:', error);
      res.status(500).json({ error: 'Impossible de créer la facture.' });
    }
  },
);

app.post(
  '/api/factures/from-devis/:devisId',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const devisId = parseIdParam(String(req.params.devisId));
    if (!devisId) {
      res.status(400).json({ error: 'Identifiant devis invalide.' });
      return;
    }
    try {
      const [sourceDevis] = await db.select().from(devis).where(eq(devis.id, devisId)).limit(1);
      if (!sourceDevis) {
        res.status(404).json({ error: 'Devis introuvable.' });
        return;
      }
      const sourceLines = await db
        .select()
        .from(devisLignes)
        .where(eq(devisLignes.devisId, devisId))
        .orderBy(devisLignes.ordre, devisLignes.id);

      if (sourceLines.length === 0) {
        res.status(400).json({ error: 'Ce devis ne contient aucune ligne à facturer.' });
        return;
      }

      const calc = computeDevisTotals(
        sourceLines.map((l) => ({
          packId: l.packId,
          designation: l.designation,
          description: l.description,
          quantite: l.quantite,
          prixUnitaire: l.prixUnitaire,
        })),
        sourceDevis.remisePourcent,
        sourceDevis.tvaPourcent,
      );

      const dateEmission = formatLocalToday();
      const dateEcheance = addDaysLocal(dateEmission, 30);
      const emissionYear = Number(dateEmission.slice(0, 4)) || new Date().getFullYear();

      const result = await db.transaction(async (tx) => {
        const numero = await generateNextFactureNumero(tx, emissionYear);
        const [created] = await tx
          .insert(factures)
          .values({
            numero,
            devisId: sourceDevis.id,
            devisNumero: sourceDevis.numero,
            clientId: sourceDevis.clientId,
            clientNom: sourceDevis.clientNom,
            clientEmail: sourceDevis.clientEmail,
            clientTelephone: sourceDevis.clientTelephone,
            clientEntreprise: sourceDevis.clientEntreprise,
            clientAdresse: sourceDevis.clientAdresse,
            objet: sourceDevis.objet,
            dateEmission,
            dateEcheance,
            modePaiement: 'Virement bancaire',
            remisePourcent: calc.remisePourcent,
            tvaPourcent: calc.tvaPourcent,
            sousTotalHt: calc.sousTotalHt,
            montantRemise: calc.montantRemise,
            totalHtApresRemise: calc.totalHtApresRemise,
            montantTva: calc.montantTva,
            totalTtc: calc.totalTtc,
            montantPaye: 0,
            datePaiement: null,
            conditions: sourceDevis.conditions || 'Paiement exigible à 30 jours à compter de la date d’émission.',
            notes: sourceDevis.notes || null,
            statut: 'Émise',
            createdByUserId: req.appUser?.id ?? null,
          })
          .returning();

        const insertedLines = await tx
          .insert(factureLignes)
          .values(calc.lignes.map((l) => ({ ...l, factureId: created.id })))
          .returning();

        return { ...created, lignes: insertedLines };
      });

      await logActivity({
        clientId: result.clientId,
        clientNom: result.clientNom,
        action: `Facture ${result.numero} générée depuis le devis ${sourceDevis.numero}`,
        typePrestation: 'Facturation',
        statut: result.statut,
        userId: req.appUser?.id,
        notifyTitle: 'Devis converti en facture',
        notifyMessage: `${sourceDevis.numero} → ${result.numero} pour ${result.clientNom}.`,
        notifyType: 'success',
      });

      res.status(201).json({ facture: result });
    } catch (error) {
      console.error('Failed to convert devis to facture:', error);
      res.status(500).json({ error: 'Impossible de convertir le devis en facture.' });
    }
  },
);

app.put(
  '/api/factures/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant facture invalide.' });
      return;
    }
    const parsed = factureSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const calc = computeDevisTotals(data.lignes, data.remisePourcent, data.tvaPourcent);

      const result = await db.transaction(async (tx) => {
        const [existing] = await tx.select().from(factures).where(eq(factures.id, id)).limit(1);
        if (!existing) return null;

        const normalized = normalizeFacturePayment(
          data.statut,
          data.montantPaye !== undefined ? data.montantPaye : Number(existing.montantPaye ?? 0),
          data.datePaiement !== undefined ? data.datePaiement : existing.datePaiement,
          calc.totalTtc,
          formatLocalToday(),
        );

        const [updated] = await tx
          .update(factures)
          .set({
            clientId: data.clientId ?? null,
            clientNom: data.clientNom,
            clientEmail: data.clientEmail || null,
            clientTelephone: data.clientTelephone || null,
            clientEntreprise: data.clientEntreprise || null,
            clientAdresse: data.clientAdresse || null,
            objet: data.objet,
            dateEmission: data.dateEmission,
            dateEcheance: data.dateEcheance,
            modePaiement: data.modePaiement,
            remisePourcent: calc.remisePourcent,
            tvaPourcent: calc.tvaPourcent,
            sousTotalHt: calc.sousTotalHt,
            montantRemise: calc.montantRemise,
            totalHtApresRemise: calc.totalHtApresRemise,
            montantTva: calc.montantTva,
            totalTtc: calc.totalTtc,
            montantPaye: normalized.montantPaye,
            datePaiement: normalized.datePaiement,
            conditions: data.conditions || null,
            notes: data.notes || null,
            statut: normalized.statut,
            updatedAt: new Date(),
          })
          .where(eq(factures.id, id))
          .returning();

        await tx.delete(factureLignes).where(eq(factureLignes.factureId, id));
        const insertedLines = await tx
          .insert(factureLignes)
          .values(calc.lignes.map((l) => ({ ...l, factureId: id })))
          .returning();

        return { ...updated, lignes: insertedLines };
      });

      if (!result) {
        res.status(404).json({ error: 'Facture introuvable.' });
        return;
      }

      await logActivity({
        clientId: result.clientId,
        clientNom: result.clientNom,
        action: `Mise à jour de la facture ${result.numero}`,
        typePrestation: 'Facturation',
        statut: result.statut,
        userId: req.appUser?.id,
      });

      res.json({ facture: result });
    } catch (error) {
      console.error('Failed to update facture:', error);
      res.status(500).json({ error: 'Impossible de modifier la facture.' });
    }
  },
);

app.patch(
  '/api/factures/:id/statut',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant facture invalide.' });
      return;
    }
    const parsed = factureStatutSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const [existing] = await db.select().from(factures).where(eq(factures.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Facture introuvable.' });
        return;
      }

      const nextStatut = parsed.data.statut;
      let nextPaye = Number(existing.montantPaye ?? 0);
      let nextDatePaiement = existing.datePaiement;
      if (nextStatut === 'Payée') {
        nextPaye = Number(existing.totalTtc ?? 0);
        if (!nextDatePaiement) nextDatePaiement = formatLocalToday();
      } else if (nextStatut === 'Brouillon' || nextStatut === 'Émise') {
        if (nextPaye >= Number(existing.totalTtc ?? 0)) {
          nextPaye = 0;
          nextDatePaiement = null;
        }
      }

      const [updated] = await db
        .update(factures)
        .set({
          statut: nextStatut,
          montantPaye: nextPaye,
          datePaiement: nextDatePaiement,
          updatedAt: new Date(),
        })
        .where(eq(factures.id, id))
        .returning();

      await logActivity({
        clientId: updated.clientId,
        clientNom: updated.clientNom,
        action: `Facture ${updated.numero} passée à « ${updated.statut} »`,
        typePrestation: 'Facturation',
        statut: updated.statut,
        userId: req.appUser?.id,
        notifyTitle: updated.statut === 'Payée' ? 'Facture réglée' : undefined,
        notifyMessage: updated.statut === 'Payée' ? `${updated.numero} (${updated.clientNom}) a été marquée comme payée.` : undefined,
        notifyType: updated.statut === 'Payée' ? 'success' : 'info',
      });

      res.json({ facture: updated });
    } catch (error) {
      console.error('Failed to update facture status:', error);
      res.status(500).json({ error: 'Impossible de modifier le statut de la facture.' });
    }
  },
);

app.post(
  '/api/factures/:id/paiement',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant facture invalide.' });
      return;
    }
    const parsed = facturePaiementSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const [existing] = await db.select().from(factures).where(eq(factures.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Facture introuvable.' });
        return;
      }

      const totalTtc = Number(existing.totalTtc ?? 0);
      const currentPaye = Number(existing.montantPaye ?? 0);
      const added = Math.round(parsed.data.montant);
      const nextPaye = Math.min(totalTtc, currentPaye + added);
      const nextStatut = totalTtc > 0 && nextPaye >= totalTtc ? 'Payée' : 'Partiellement payée';

      let updated: typeof factures.$inferSelect;
      if (existing.clientId) {
        await db.insert(paiements).values({
          clientId: existing.clientId,
          factureId: existing.id,
          montant: added,
          datePaiement: parsed.data.datePaiement,
          modePaiement: parsed.data.modePaiement,
          reference: existing.numero,
          notes: `Règlement enregistré depuis la facture ${existing.numero}.`,
          createdByUserId: req.appUser?.id ?? null,
        });
        await recalcClientPaymentStatus(existing.clientId);
        await recalcFacturePaymentStatus(existing.id);
        const [fresh] = await db.select().from(factures).where(eq(factures.id, id)).limit(1);
        updated = fresh!;
      } else {
        const [direct] = await db
          .update(factures)
          .set({
            montantPaye: nextPaye,
            datePaiement: parsed.data.datePaiement,
            modePaiement: parsed.data.modePaiement,
            statut: nextStatut,
            updatedAt: new Date(),
          })
          .where(eq(factures.id, id))
          .returning();
        updated = direct;
      }

      await logActivity({
        clientId: updated.clientId,
        clientNom: updated.clientNom,
        action: `Règlement enregistré sur ${updated.numero} (${new Intl.NumberFormat('fr-FR').format(added)} FCFA)`,
        typePrestation: 'Facturation',
        statut: updated.statut,
        userId: req.appUser?.id,
        notifyTitle: nextStatut === 'Payée' ? 'Facture soldée' : 'Paiement partiel reçu',
        notifyMessage: `${updated.numero} (${updated.clientNom}) : ${new Intl.NumberFormat('fr-FR').format(added)} FCFA encaissés.`,
        notifyType: 'success',
      });

      res.json({ facture: updated });
    } catch (error) {
      console.error('Failed to record facture payment:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le paiement.' });
    }
  },
);

app.delete(
  '/api/factures/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant facture invalide.' });
      return;
    }
    try {
      const [deleted] = await db.delete(factures).where(eq(factures.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Facture introuvable.' });
        return;
      }

      await logActivity({
        clientId: deleted.clientId,
        clientNom: deleted.clientNom,
        action: `Suppression de la facture ${deleted.numero}`,
        typePrestation: 'Facturation',
        statut: 'Supprimé',
        userId: req.appUser?.id,
      });

      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete facture:', error);
      res.status(500).json({ error: 'Impossible de supprimer la facture.' });
    }
  },
);

// ==========================================
// FINANCES : REVENUS, DÉPENSES & BÉNÉFICES
// ==========================================

app.get('/api/finances/summary', requireAuth, async (req, res) => {
  try {
    const includeClientPayments = req.query.includeClientPayments !== 'false';
    const rawPeriod = String(req.query.period ?? 'year');
    const isAllTime = rawPeriod === 'all';
    const bounds = isAllTime
      ? {
          start: new Date('2000-01-01T00:00:00'),
          end: new Date('2100-12-31T23:59:59'),
          label: 'Tout l’historique',
        }
      : resolvePeriodBounds(req.query.period, req.query.start, req.query.end);

    const [manualRows, paymentRows, clientRows] = await Promise.all([
      db
        .select()
        .from(transactionsFinancieres)
        .orderBy(desc(transactionsFinancieres.dateTransaction), desc(transactionsFinancieres.id)),
      includeClientPayments
        ? db.select().from(paiements).orderBy(desc(paiements.datePaiement), desc(paiements.id))
        : Promise.resolve([]),
      db
        .select({
          id: clients.id,
          nomComplet: clients.nomComplet,
          nomEntreprise: clients.nomEntreprise,
        })
        .from(clients),
    ]);

    const clientMap = new Map(clientRows.map((c) => [c.id, c.nomEntreprise || c.nomComplet]));

    const allManual = manualRows.map((t) => ({
      id: t.id,
      type: t.type as 'Revenu' | 'Dépense',
      categorie: t.categorie,
      libelle: t.libelle,
      montant: Number(t.montant ?? 0),
      dateTransaction: t.dateTransaction,
      modePaiement: t.modePaiement,
      reference: t.reference,
      clientId: t.clientId,
      clientNom: t.clientId ? clientMap.get(t.clientId) ?? null : null,
      notes: t.notes,
      source: 'manuel' as const,
      createdAt: t.createdAt.toISOString(),
    }));

    const allClientPayments = paymentRows.map((p) => {
      const cName = clientMap.get(p.clientId) ?? `Client #${p.clientId}`;
      return {
        id: -p.id,
        type: 'Revenu' as const,
        categorie: 'Paiements clients',
        libelle: `Règlement client — ${cName}`,
        montant: Number(p.montant ?? 0),
        dateTransaction: p.datePaiement,
        modePaiement: p.modePaiement,
        reference: p.reference,
        clientId: p.clientId,
        clientNom: cName,
        notes: p.notes,
        source: 'paiement_client' as const,
        createdAt: p.createdAt.toISOString(),
      };
    });

    const periodManual = allManual.filter((t) => inRange(t.dateTransaction, bounds.start, bounds.end));
    const periodClientPayments = allClientPayments.filter((p) =>
      inRange(p.dateTransaction, bounds.start, bounds.end),
    );

    const revenusManuels = periodManual
      .filter((t) => t.type === 'Revenu')
      .reduce((acc, t) => acc + t.montant, 0);
    const revenusPaiementsClients = periodClientPayments.reduce((acc, p) => acc + p.montant, 0);
    const revenusTotal = revenusManuels + revenusPaiementsClients;
    const depensesTotal = periodManual
      .filter((t) => t.type === 'Dépense')
      .reduce((acc, t) => acc + t.montant, 0);
    const beneficeNet = revenusTotal - depensesTotal;
    const margeNette = revenusTotal > 0 ? Math.round((beneficeNet / revenusTotal) * 1000) / 10 : 0;

    // 6-month rolling series (always anchored to today for crisp comparison)
    const monthNames = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
    const now = new Date();
    const monthlyBuckets: { key: string; month: string; revenus: number; depenses: number; benefice: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthlyBuckets.push({
        key,
        month: `${monthNames[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`,
        revenus: 0,
        depenses: 0,
        benefice: 0,
      });
    }
    const bucketMap = new Map(monthlyBuckets.map((b) => [b.key, b]));

    for (const t of allManual) {
      const key = t.dateTransaction.slice(0, 7);
      const bucket = bucketMap.get(key);
      if (!bucket) continue;
      if (t.type === 'Revenu') bucket.revenus += t.montant;
      else bucket.depenses += t.montant;
    }
    for (const p of allClientPayments) {
      const key = p.dateTransaction.slice(0, 7);
      const bucket = bucketMap.get(key);
      if (!bucket) continue;
      bucket.revenus += p.montant;
    }
    for (const b of monthlyBuckets) {
      b.benefice = b.revenus - b.depenses;
    }

    // Category breakdowns for selected period
    const depCatMap = new Map<string, number>();
    const revCatMap = new Map<string, number>();
    for (const t of periodManual) {
      if (t.type === 'Dépense') {
        depCatMap.set(t.categorie, (depCatMap.get(t.categorie) ?? 0) + t.montant);
      } else {
        revCatMap.set(t.categorie, (revCatMap.get(t.categorie) ?? 0) + t.montant);
      }
    }
    if (revenusPaiementsClients > 0) {
      revCatMap.set('Paiements clients', (revCatMap.get('Paiements clients') ?? 0) + revenusPaiementsClients);
    }

    const depensesParCategorie = Array.from(depCatMap.entries())
      .map(([name, value]) => ({
        name,
        value,
        percentage: depensesTotal > 0 ? Math.round((value / depensesTotal) * 100) : 0,
      }))
      .sort((a, b) => b.value - a.value);

    const revenusParCategorie = Array.from(revCatMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const unified = [...periodManual, ...periodClientPayments].sort((a, b) => {
      if (b.dateTransaction !== a.dateTransaction) {
        return b.dateTransaction.localeCompare(a.dateTransaction);
      }
      return b.id - a.id;
    });

    res.json({
      periodLabel: bounds.label,
      kpis: {
        revenusTotal,
        revenusPaiementsClients,
        revenusManuels,
        depensesTotal,
        beneficeNet,
        margeNette,
        nombreTransactions: unified.length,
      },
      charts: {
        monthlySeries: monthlyBuckets.map(({ month, revenus, depenses, benefice }) => ({
          month,
          revenus,
          depenses,
          benefice,
        })),
        depensesParCategorie,
        revenusParCategorie,
      },
      transactions: unified,
    });
  } catch (error) {
    console.error('Failed to load finances summary:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des statistiques financières.' });
  }
});

app.post(
  '/api/finances',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const parsed = financeTransactionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const [created] = await db
        .insert(transactionsFinancieres)
        .values({
          type: data.type,
          categorie: data.categorie,
          libelle: data.libelle,
          montant: Math.round(data.montant),
          dateTransaction: data.dateTransaction,
          modePaiement: data.modePaiement,
          reference: data.reference || null,
          clientId: data.clientId ?? null,
          notes: data.notes || null,
          createdByUserId: req.appUser?.id ?? null,
        })
        .returning();

      await logActivity({
        clientId: created.clientId,
        clientNom: created.libelle,
        action: `${created.type} enregistré(e) : ${new Intl.NumberFormat('fr-FR').format(Number(created.montant))} FCFA (${created.categorie})`,
        typePrestation: 'Finances',
        statut: created.type === 'Revenu' ? 'Complété' : 'En cours',
        userId: req.appUser?.id,
      });

      res.status(201).json({ transaction: { ...created, source: 'manuel' } });
    } catch (error) {
      console.error('Failed to create finance transaction:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer l’opération financière.' });
    }
  },
);

app.put(
  '/api/finances/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const parsed = financeTransactionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const [updated] = await db
        .update(transactionsFinancieres)
        .set({
          type: data.type,
          categorie: data.categorie,
          libelle: data.libelle,
          montant: Math.round(data.montant),
          dateTransaction: data.dateTransaction,
          modePaiement: data.modePaiement,
          reference: data.reference || null,
          clientId: data.clientId ?? null,
          notes: data.notes || null,
          updatedAt: new Date(),
        })
        .where(eq(transactionsFinancieres.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Opération financière introuvable.' });
        return;
      }

      res.json({ transaction: { ...updated, source: 'manuel' } });
    } catch (error) {
      console.error('Failed to update finance transaction:', error);
      res.status(500).json({ error: 'Impossible de modifier l’opération financière.' });
    }
  },
);

app.delete(
  '/api/finances/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    try {
      const [deleted] = await db
        .delete(transactionsFinancieres)
        .where(eq(transactionsFinancieres.id, id))
        .returning();
      if (!deleted) {
        res.status(404).json({ error: 'Opération financière introuvable.' });
        return;
      }
      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete finance transaction:', error);
      res.status(500).json({ error: 'Impossible de supprimer l’opération financière.' });
    }
  },
);

// ==========================================
// ESPACE DE STOCKAGE / DOCUMENTS
// ==========================================

function sanitizeDownloadFilename(raw: string): string {
  const base = path.basename(raw.replace(/\\/g, '/'));
  const cleaned = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 140);
  return cleaned || 'document';
}

const SAFE_INLINE_MIMES = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

app.get('/api/documents', requireAuth, async (_req, res) => {
  try {
    const [docRows, clientRows] = await Promise.all([
      db
        .select({
          id: documents.id,
          nom: documents.nom,
          nomFichier: documents.nomFichier,
          categorie: documents.categorie,
          mimeType: documents.mimeType,
          tailleOctets: documents.tailleOctets,
          clientId: documents.clientId,
          devisId: documents.devisId,
          factureId: documents.factureId,
          description: documents.description,
          createdAt: documents.createdAt,
          updatedAt: documents.updatedAt,
        })
        .from(documents)
        .orderBy(desc(documents.createdAt), desc(documents.id)),
      db
        .select({
          id: clients.id,
          nomComplet: clients.nomComplet,
          nomEntreprise: clients.nomEntreprise,
          codeClient: clients.codeClient,
        })
        .from(clients),
    ]);

    const clientMap = new Map(clientRows.map((c) => [c.id, c]));

    res.json({
      documents: docRows.map((d) => {
        const cl = d.clientId ? clientMap.get(d.clientId) : undefined;
        return {
          ...d,
          clientNom: cl ? cl.nomEntreprise || cl.nomComplet : null,
          clientCode: cl?.codeClient ?? null,
        };
      }),
    });
  } catch (error) {
    console.error('Failed to fetch documents:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des documents.' });
  }
});

app.get('/api/documents/:id/download', requireAuth, async (req, res) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant document invalide.' });
    return;
  }
  try {
    const [docRow] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
    if (!docRow) {
      res.status(404).json({ error: 'Document introuvable.' });
      return;
    }

    const mime = (ALLOWED_DOCUMENT_MIMES as readonly string[]).includes(docRow.mimeType)
      ? docRow.mimeType
      : 'application/octet-stream';
    const wantInline = req.query.inline === '1' && SAFE_INLINE_MIMES.has(mime);
    const safeName = sanitizeDownloadFilename(docRow.nomFichier);
    const buffer = Buffer.from(docRow.contenuBase64, 'base64');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader(
      'Content-Disposition',
      `${wantInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
    );
    res.send(buffer);
  } catch (error) {
    console.error('Failed to download document:', error);
    res.status(500).json({ error: 'Impossible de télécharger le document.' });
  }
});

app.post(
  '/api/documents',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const parsed = documentUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const data = parsed.data;
      const cleanBase64 = data.contenuBase64.replace(/\s+/g, '');
      const decoded = Buffer.from(cleanBase64, 'base64');
      if (decoded.length === 0 || decoded.length > MAX_DOCUMENT_BYTES) {
        res.status(400).json({ error: 'Taille réelle du fichier non autorisée (maximum 3,5 Mo).' });
        return;
      }

      const safeFilename = sanitizeDownloadFilename(data.nomFichier);

      const [created] = await db
        .insert(documents)
        .values({
          nom: data.nom,
          nomFichier: safeFilename,
          categorie: data.categorie,
          mimeType: data.mimeType,
          tailleOctets: decoded.length,
          contenuBase64: cleanBase64,
          clientId: data.clientId ?? null,
          devisId: data.devisId ?? null,
          factureId: data.factureId ?? null,
          description: data.description || null,
          createdByUserId: req.appUser?.id ?? null,
        })
        .returning({
          id: documents.id,
          nom: documents.nom,
          nomFichier: documents.nomFichier,
          categorie: documents.categorie,
          mimeType: documents.mimeType,
          tailleOctets: documents.tailleOctets,
          clientId: documents.clientId,
          devisId: documents.devisId,
          factureId: documents.factureId,
          description: documents.description,
          createdAt: documents.createdAt,
          updatedAt: documents.updatedAt,
        });

      await logActivity({
        clientId: created.clientId,
        clientNom: created.nom,
        action: `Fichier ajouté dans « ${created.categorie} » (${created.nomFichier})`,
        typePrestation: 'Stockage',
        statut: 'Complété',
        userId: req.appUser?.id,
      });

      res.status(201).json({ document: created });
    } catch (error) {
      console.error('Failed to upload document:', error);
      res.status(500).json({ error: 'Impossible de téléverser le fichier.' });
    }
  },
);

app.put(
  '/api/documents/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant document invalide.' });
      return;
    }
    const parsed = documentUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }
    try {
      const [updated] = await db
        .update(documents)
        .set({
          nom: parsed.data.nom,
          categorie: parsed.data.categorie,
          clientId: parsed.data.clientId ?? null,
          description: parsed.data.description || null,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, id))
        .returning({
          id: documents.id,
          nom: documents.nom,
          nomFichier: documents.nomFichier,
          categorie: documents.categorie,
          mimeType: documents.mimeType,
          tailleOctets: documents.tailleOctets,
          clientId: documents.clientId,
          devisId: documents.devisId,
          factureId: documents.factureId,
          description: documents.description,
          createdAt: documents.createdAt,
          updatedAt: documents.updatedAt,
        });

      if (!updated) {
        res.status(404).json({ error: 'Document introuvable.' });
        return;
      }

      res.json({ document: updated });
    } catch (error) {
      console.error('Failed to update document:', error);
      res.status(500).json({ error: 'Impossible de modifier le document.' });
    }
  },
);

app.delete(
  '/api/documents/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant document invalide.' });
      return;
    }
    try {
      const [deleted] = await db
        .delete(documents)
        .where(eq(documents.id, id))
        .returning({ id: documents.id, nom: documents.nom, clientId: documents.clientId });
      if (!deleted) {
        res.status(404).json({ error: 'Document introuvable.' });
        return;
      }

      await logActivity({
        clientId: deleted.clientId,
        clientNom: deleted.nom,
        action: `Suppression du document ${deleted.nom}`,
        typePrestation: 'Stockage',
        statut: 'Supprimé',
        userId: req.appUser?.id,
      });

      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete document:', error);
      res.status(500).json({ error: 'Impossible de supprimer le document.' });
    }
  },
);

// ==========================================
// NOTIFICATIONS
// ==========================================

let lastNotifSyncMs = 0;

function addDaysISO(baseISO: string, days: number): string {
  const d = new Date(`${baseISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatAmountFR(amount: number, devise: string): string {
  return `${Math.round(amount).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${devise}`;
}

async function syncAutomaticNotifications(force = false): Promise<number> {
  const nowMs = Date.now();
  if (!force && nowMs - lastNotifSyncMs < 30_000) {
    return 0;
  }
  lastNotifSyncMs = nowMs;

  const [paramRow] = await db.select().from(parametres).limit(1);
  if (paramRow && paramRow.notificationsActives === false) {
    return 0;
  }
  const devise = paramRow?.devise || 'FCFA';
  const today = new Date().toISOString().slice(0, 10);
  const in2Days = addDaysISO(today, 2);
  const in3Days = addDaysISO(today, 3);
  const in7Days = addDaysISO(today, 7);
  const sevenDaysAgo = new Date(nowMs - 7 * 24 * 60 * 60 * 1000);

  const candidates: (typeof notifications.$inferInsert)[] = [];

  try {
    const [factureRows, tacheRows, eventRows, projetRows, clientRows, personnelRows] =
      await Promise.all([
        db
          .select({
            id: factures.id,
            numero: factures.numero,
            clientNom: factures.clientNom,
            dateEcheance: factures.dateEcheance,
            totalTtc: factures.totalTtc,
            montantPaye: factures.montantPaye,
            statut: factures.statut,
          })
          .from(factures),
        db
          .select({
            id: projetTaches.id,
            titre: projetTaches.titre,
            assigneeId: projetTaches.assigneeId,
            echeance: projetTaches.echeance,
            priorite: projetTaches.priorite,
            statut: projetTaches.statut,
          })
          .from(projetTaches),
        db
          .select({
            id: evenements.id,
            titre: evenements.titre,
            type: evenements.type,
            dateEvenement: evenements.dateEvenement,
            heureDebut: evenements.heureDebut,
            statut: evenements.statut,
          })
          .from(evenements),
        db
          .select({
            id: projets.id,
            codeProjet: projets.codeProjet,
            nom: projets.nom,
            dateFinPrevue: projets.dateFinPrevue,
            avancement: projets.avancement,
            statut: projets.statut,
          })
          .from(projets),
        db
          .select({
            id: clients.id,
            nomComplet: clients.nomComplet,
            statutClient: clients.statutClient,
            dateFin: clients.dateFin,
            createdAt: clients.createdAt,
          })
          .from(clients),
        db
          .select({ id: personnels.id, nom: personnels.nom, prenom: personnels.prenom })
          .from(personnels),
      ]);

    const personnelMap = new Map(personnelRows.map((p) => [p.id, `${p.prenom} ${p.nom}`.trim()]));

    // 1. Factures impayées (en retard ou échéance <= 3 jours)
    for (const f of factureRows) {
      if (f.statut === 'Payée' || f.statut === 'Annulée' || f.statut === 'Brouillon') continue;
      const reste = Math.max(0, Number(f.totalTtc || 0) - Number(f.montantPaye || 0));
      if (reste <= 0) continue;
      if (f.dateEcheance && f.dateEcheance < today) {
        candidates.push({
          titre: 'Facture impayée en retard',
          message: `Facture ${f.numero} (${f.clientNom}) — solde de ${formatAmountFR(reste, devise)} échu depuis le ${f.dateEcheance}.`,
          type: 'danger',
          categorie: 'facture',
          lienSection: 'facturation',
          dedupKey: `facture-retard:${f.id}:${f.dateEcheance}`,
        });
      } else if (f.dateEcheance && f.dateEcheance <= in3Days) {
        candidates.push({
          titre: 'Échéance facture proche',
          message: `Facture ${f.numero} (${f.clientNom}) arrive à échéance le ${f.dateEcheance} (${formatAmountFR(reste, devise)} restant).`,
          type: 'warning',
          categorie: 'facture',
          lienSection: 'facturation',
          dedupKey: `facture-echeance:${f.id}:${f.dateEcheance}`,
        });
      }
    }

    // 2. Tâches en retard ou échéance <= 2 jours
    for (const t of tacheRows) {
      if (t.statut === 'Terminée' || !t.echeance) continue;
      const who = t.assigneeId ? personnelMap.get(t.assigneeId) : null;
      if (t.echeance < today) {
        candidates.push({
          titre: 'Tâche en retard',
          message: `« ${t.titre} »${who ? ` (${who})` : ''} devait être terminée le ${t.echeance}.`,
          type: 'danger',
          categorie: 'tache',
          lienSection: 'taches',
          dedupKey: `tache-retard:${t.id}:${t.echeance}`,
        });
      } else if (t.echeance <= in2Days) {
        candidates.push({
          titre: 'Échéance de tâche imminente',
          message: `« ${t.titre} »${who ? ` (${who})` : ''} est attendue pour le ${t.echeance}.`,
          type: 'warning',
          categorie: 'tache',
          lienSection: 'taches',
          dedupKey: `tache-echeance:${t.id}:${t.echeance}`,
        });
      }
    }

    // 3. Échéances calendrier (<= 3 jours)
    for (const ev of eventRows) {
      if (ev.statut === 'Terminé' || ev.statut === 'Annulé') continue;
      if (ev.dateEvenement >= today && ev.dateEvenement <= in3Days) {
        candidates.push({
          titre: ev.type === 'Échéance' ? `Échéance : ${ev.titre}` : `Rappel ${ev.type}`,
          message: `${ev.titre} prévu le ${ev.dateEvenement}${ev.heureDebut ? ` à ${ev.heureDebut}` : ''}.`,
          type: ev.type === 'Échéance' ? 'warning' : 'info',
          categorie: 'echeance',
          lienSection: 'calendrier',
          dedupKey: `evenement-proche:${ev.id}:${ev.dateEvenement}`,
        });
      }
    }

    // 4. Échéances projets (en retard ou <= 3 jours)
    for (const p of projetRows) {
      if (p.statut === 'Terminé' || p.statut === 'Annulé' || !p.dateFinPrevue) continue;
      if (p.dateFinPrevue < today) {
        candidates.push({
          titre: 'Projet en retard',
          message: `${p.codeProjet} — ${p.nom} a dépassé son échéance du ${p.dateFinPrevue} (${p.avancement}%).`,
          type: 'danger',
          categorie: 'echeance',
          lienSection: 'projets',
          dedupKey: `projet-retard:${p.id}:${p.dateFinPrevue}`,
        });
      } else if (p.dateFinPrevue <= in3Days) {
        candidates.push({
          titre: 'Échéance projet proche',
          message: `${p.codeProjet} — ${p.nom} arrive à échéance le ${p.dateFinPrevue} (${p.avancement}%).`,
          type: 'warning',
          categorie: 'echeance',
          lienSection: 'projets',
          dedupKey: `projet-echeance:${p.id}:${p.dateFinPrevue}`,
        });
      }
    }

    // 5. Fins de contrats clients (<= 7 jours) & nouveaux clients (<= 7 jours)
    for (const c of clientRows) {
      if (c.statutClient === 'Actif' && c.dateFin && c.dateFin >= today && c.dateFin <= in7Days) {
        candidates.push({
          titre: 'Fin de contrat proche',
          message: `Le contrat de ${c.nomComplet} se termine le ${c.dateFin}.`,
          type: 'warning',
          categorie: 'echeance',
          lienSection: 'clients',
          dedupKey: `contrat-fin:${c.id}:${c.dateFin}`,
        });
      }
      if (c.createdAt && c.createdAt >= sevenDaysAgo) {
        candidates.push({
          titre: 'Nouveau client',
          message: `${c.nomComplet} a rejoint votre portefeuille clients.`,
          type: 'success',
          categorie: 'client',
          lienSection: 'clients',
          dedupKey: `nouveau-client:${c.id}`,
        });
      }
    }

    if (candidates.length === 0) return 0;

    const inserted = await db
      .insert(notifications)
      .values(candidates)
      .onConflictDoNothing({ target: notifications.dedupKey })
      .returning({ id: notifications.id });
    return inserted.length;
  } catch (err) {
    console.error('Automatic notification sync failed:', err);
    return 0;
  }
}

async function fetchNotificationPayload() {
  const rows = await db
    .select()
    .from(notifications)
    .orderBy(desc(notifications.createdAt))
    .limit(60);

  const counts = {
    all: rows.length,
    unread: 0,
    client: 0,
    echeance: 0,
    tache: 0,
    facture: 0,
  };
  for (const r of rows) {
    if (!r.isRead) counts.unread++;
    if (r.categorie === 'client') counts.client++;
    else if (r.categorie === 'echeance') counts.echeance++;
    else if (r.categorie === 'tache') counts.tache++;
    else if (r.categorie === 'facture') counts.facture++;
  }

  return {
    notifications: rows.map((r) => ({
      id: r.id,
      titre: r.titre,
      message: r.message,
      type: r.type,
      categorie: r.categorie,
      lienSection: r.lienSection,
      dedupKey: r.dedupKey,
      isRead: r.isRead,
      createdAt: r.createdAt.toISOString(),
    })),
    unreadCount: counts.unread,
    counts,
  };
}

app.get('/api/notifications', requireAuth, async (req, res) => {
  try {
    const force = req.query.sync === 'true';
    await syncAutomaticNotifications(force);
    res.json(await fetchNotificationPayload());
  } catch (error) {
    console.error('Failed to fetch notifications:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des notifications.' });
  }
});

app.post('/api/notifications/sync', requireAuth, async (_req, res) => {
  try {
    const created = await syncAutomaticNotifications(true);
    const payload = await fetchNotificationPayload();
    res.json({ created, ...payload });
  } catch (error) {
    console.error('Failed to sync notifications:', error);
    res.status(500).json({ error: 'Impossible d’actualiser les alertes.' });
  }
});

app.put('/api/notifications/read-all', requireAuth, async (req, res) => {
  try {
    const categorie = req.query.categorie ? String(req.query.categorie) : null;
    if (categorie && ['client', 'echeance', 'tache', 'facture', 'systeme'].includes(categorie)) {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.categorie, categorie));
    } else {
      await db.update(notifications).set({ isRead: true });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Failed to mark all notifications read:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour les notifications.' });
  }
});

app.put('/api/notifications/:id/read', requireAuth, async (req, res) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  try {
    await db.update(notifications).set({ isRead: true }).where(eq(notifications.id, id));
    res.json({ ok: true });
  } catch (error) {
    console.error('Failed to mark notification read:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour la notification.' });
  }
});

app.delete('/api/notifications/read', requireAuth, async (_req, res) => {
  try {
    await db.delete(notifications).where(eq(notifications.isRead, true));
    res.json({ ok: true });
  } catch (error) {
    console.error('Failed to clear read notifications:', error);
    res.status(500).json({ error: 'Impossible de nettoyer les notifications lues.' });
  }
});

app.delete('/api/notifications/:id', requireAuth, async (req, res) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  try {
    await db.delete(notifications).where(eq(notifications.id, id));
    res.json({ ok: true });
  } catch (error) {
    console.error('Failed to delete notification:', error);
    res.status(500).json({ error: 'Impossible de supprimer la notification.' });
  }
});

// ==========================================
// PARAMÈTRES
// ==========================================

app.get('/api/parametres', requireAuth, async (_req, res) => {
  await ensureBaseSeeded();
  try {
    const rows = await db.select().from(parametres).limit(1);
    res.json({ parametres: rows[0] ?? null });
  } catch (error) {
    console.error('Failed to fetch settings:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des paramètres.' });
  }
});

app.put('/api/parametres', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const parsed = parametresSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const existing = await db.select().from(parametres).limit(1);
    if (existing.length === 0) {
      const [created] = await db
        .insert(parametres)
        .values({ ...parsed.data, logoUrl: parsed.data.logoUrl ?? null })
        .returning();
      res.json({ parametres: created });
      return;
    }
    const [updated] = await db
      .update(parametres)
      .set({
        ...parsed.data,
        logoUrl: parsed.data.logoUrl ?? null,
        updatedAt: new Date(),
      })
      .where(eq(parametres.id, existing[0].id))
      .returning();

    res.json({ parametres: updated });
  } catch (error) {
    console.error('Failed to update settings:', error);
    res.status(500).json({ error: 'Impossible de sauvegarder les paramètres.' });
  }
});

// ==========================================
// ASSISTANT IA (GEMINI ANALYTICS)
// ==========================================

app.get('/api/ai/overview', requireAuth, async (req: AuthRequest, res: Response) => {
  await ensureBaseSeeded();
  try {
    const [snapshot, conversations] = await Promise.all([
      buildCompanyAnalyticsSnapshot(),
      db
        .select({
          id: aiConversations.id,
          titre: aiConversations.titre,
          createdAt: aiConversations.createdAt,
          updatedAt: aiConversations.updatedAt,
        })
        .from(aiConversations)
        .where(eq(aiConversations.userId, req.appUser!.id))
        .orderBy(desc(aiConversations.updatedAt))
        .limit(40),
    ]);

    res.json({
      metrics: snapshot.metrics,
      conversations: conversations.map((c) => ({
        id: c.id,
        titre: c.titre,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Failed to load AI overview:', error);
    res.status(500).json({ error: 'Impossible de charger les indicateurs de l’assistant IA.' });
  }
});

app.get('/api/ai/conversations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant de conversation invalide.' });
    return;
  }
  try {
    const convRows = await db
      .select()
      .from(aiConversations)
      .where(and(eq(aiConversations.id, id), eq(aiConversations.userId, req.appUser!.id)))
      .limit(1);

    if (convRows.length === 0) {
      res.status(404).json({ error: 'Conversation introuvable.' });
      return;
    }

    const msgRows = await db
      .select()
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, id))
      .orderBy(asc(aiMessages.id));

    const conv = convRows[0];
    res.json({
      conversation: {
        id: conv.id,
        titre: conv.titre,
        createdAt: conv.createdAt.toISOString(),
        updatedAt: conv.updatedAt.toISOString(),
      },
      messages: msgRows.map((m) => ({
        id: m.id,
        conversationId: m.conversationId,
        role: m.role,
        content: m.content,
        createdAt: m.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Failed to load AI conversation:', error);
    res.status(500).json({ error: 'Impossible de charger cette conversation.' });
  }
});

app.delete('/api/ai/conversations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant de conversation invalide.' });
    return;
  }
  try {
    const [deleted] = await db
      .delete(aiConversations)
      .where(and(eq(aiConversations.id, id), eq(aiConversations.userId, req.appUser!.id)))
      .returning({ id: aiConversations.id });

    if (!deleted) {
      res.status(404).json({ error: 'Conversation introuvable.' });
      return;
    }

    res.json({ deletedId: deleted.id });
  } catch (error) {
    console.error('Failed to delete AI conversation:', error);
    res.status(500).json({ error: 'Impossible de supprimer cette conversation.' });
  }
});

app.post('/api/ai/chat', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = aiChatSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }

  const { conversationId, message, mode } = parsed.data;
  const userId = req.appUser!.id;

  try {
    let activeConversation: typeof aiConversations.$inferSelect | null = null;
    let history: { role: 'user' | 'assistant'; content: string }[] = [];

    if (conversationId) {
      const existingRows = await db
        .select()
        .from(aiConversations)
        .where(and(eq(aiConversations.id, conversationId), eq(aiConversations.userId, userId)))
        .limit(1);

      if (existingRows.length === 0) {
        res.status(404).json({ error: 'Conversation introuvable.' });
        return;
      }
      activeConversation = existingRows[0];

      const priorMsgs = await db
        .select({ role: aiMessages.role, content: aiMessages.content })
        .from(aiMessages)
        .where(eq(aiMessages.conversationId, activeConversation.id))
        .orderBy(asc(aiMessages.id));

      history = priorMsgs
        .slice(-12)
        .filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role === 'user' || m.role === 'assistant');
    }

    const snapshot = await buildCompanyAnalyticsSnapshot();

    const assistantText = await generateBusinessAnalysis({
      systemInstruction: snapshot.systemInstruction,
      history,
      userMessage: message,
      mode,
    });

    const now = new Date();
    if (!activeConversation) {
      const cleanTitle = message.replace(/\s+/g, ' ').trim();
      const title = cleanTitle.length > 64 ? `${cleanTitle.slice(0, 61)}...` : cleanTitle;
      const [createdConv] = await db
        .insert(aiConversations)
        .values({
          userId,
          titre: title || 'Analyse IA',
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      activeConversation = createdConv;
    } else {
      const [updatedConv] = await db
        .update(aiConversations)
        .set({ updatedAt: now })
        .where(eq(aiConversations.id, activeConversation.id))
        .returning();
      if (updatedConv) activeConversation = updatedConv;
    }

    const [userMsg] = await db
      .insert(aiMessages)
      .values({
        conversationId: activeConversation.id,
        role: 'user',
        content: message,
        createdAt: now,
      })
      .returning();

    const [assistantMsg] = await db
      .insert(aiMessages)
      .values({
        conversationId: activeConversation.id,
        role: 'assistant',
        content: assistantText,
        createdAt: new Date(now.getTime() + 1),
      })
      .returning();

    res.json({
      conversation: {
        id: activeConversation.id,
        titre: activeConversation.titre,
        createdAt: activeConversation.createdAt.toISOString(),
        updatedAt: activeConversation.updatedAt.toISOString(),
      },
      userMessage: {
        id: userMsg.id,
        conversationId: userMsg.conversationId,
        role: userMsg.role,
        content: userMsg.content,
        createdAt: userMsg.createdAt.toISOString(),
      },
      assistantMessage: {
        id: assistantMsg.id,
        conversationId: assistantMsg.conversationId,
        role: assistantMsg.role,
        content: assistantMsg.content,
        createdAt: assistantMsg.createdAt.toISOString(),
      },
      metrics: snapshot.metrics,
    });
  } catch (error) {
    console.error('AI chat error:', error);
    const mapped = mapGeminiError(error);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

// ==========================================
// STUDIO MARKETING IA (PUBLICATIONS, SEO, CAMPAGNES)
// ==========================================

app.get('/api/marketing', requireAuth, async (req, res) => {
  try {
    const typeFilter = typeof req.query.type === 'string' ? req.query.type : '';
    const statutFilter = typeof req.query.statut === 'string' ? req.query.statut : '';

    const conditions = [];
    if (['publication', 'seo', 'campagne'].includes(typeFilter)) {
      conditions.push(eq(contenusMarketing.type, typeFilter));
    }
    if (['Brouillon', 'Validé', 'Publié'].includes(statutFilter)) {
      conditions.push(eq(contenusMarketing.statut, statutFilter));
    }

    const [rows, clientRows, packRows] = await Promise.all([
      conditions.length > 0
        ? db
            .select()
            .from(contenusMarketing)
            .where(and(...conditions))
            .orderBy(desc(contenusMarketing.createdAt))
        : db.select().from(contenusMarketing).orderBy(desc(contenusMarketing.createdAt)),
      db.select({ id: clients.id, nomComplet: clients.nomComplet }).from(clients),
      db.select({ id: packs.id, nom: packs.nom }).from(packs),
    ]);

    const clientMap = new Map(clientRows.map((c) => [c.id, c.nomComplet]));
    const packMap = new Map(packRows.map((p) => [p.id, p.nom]));

    res.json({
      items: rows.map((r) => ({
        id: r.id,
        type: r.type,
        plateforme: r.plateforme,
        titre: r.titre,
        objectif: r.objectif,
        cible: r.cible,
        ton: r.ton,
        motsCles: r.motsCles,
        budgetEstime: r.budgetEstime,
        contenu: r.contenu,
        metaJson: r.metaJson ?? null,
        clientId: r.clientId,
        clientNom: r.clientId ? clientMap.get(r.clientId) ?? null : null,
        packId: r.packId,
        packNom: r.packId ? packMap.get(r.packId) ?? null : null,
        statut: r.statut,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Failed to list marketing content:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des contenus marketing.' });
  }
});

app.post(
  '/api/marketing/generate',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const parsed = marketingGenerateSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }

    const d = parsed.data;
    try {
      await ensureBaseSeeded();
      const [paramRows, clientRows, packRows] = await Promise.all([
        db.select().from(parametres).limit(1),
        d.clientId
          ? db.select().from(clients).where(eq(clients.id, d.clientId)).limit(1)
          : Promise.resolve([]),
        d.packId
          ? db.select().from(packs).where(eq(packs.id, d.packId)).limit(1)
          : Promise.resolve([]),
      ]);

      const company = paramRows[0];
      const client = clientRows[0];
      const pack = packRows[0];

      const spec = buildMarketingPromptSpec({
        type: d.type,
        sujet: d.sujet,
        plateforme: d.plateforme || null,
        objectif: d.objectif || null,
        cible: d.cible || null,
        ton: d.ton,
        motsCles: d.motsCles || null,
        budgetEstime: d.budgetEstime ?? null,
        companyName: company?.nomEntreprise ?? 'EXPERT DIGITAL',
        companyDescription:
          company?.description ??
          'Agence spécialisée dans les services digitaux et le marketing numérique.',
        devise: company?.devise ?? 'FCFA',
        clientInfo: client
          ? {
              nom: client.nomComplet,
              entreprise: client.nomEntreprise,
              secteur: client.secteurActivite,
              description: client.description,
            }
          : null,
        packInfo: pack
          ? {
              nom: pack.nom,
              description: pack.description,
              prestations: pack.prestations ?? [],
              prix: Number(pack.prix || 0),
              duree: pack.duree,
            }
          : null,
      });

      const rawJson = await generateStructuredMarketingJson<Record<string, unknown>>({
        systemInstruction: spec.systemInstruction,
        prompt: spec.prompt,
        schema: spec.schema,
      });

      const formatted = spec.formatResult(rawJson);

      const [created] = await db
        .insert(contenusMarketing)
        .values({
          type: d.type,
          plateforme: d.plateforme || null,
          titre: formatted.titre,
          objectif: d.objectif || null,
          cible: d.cible || null,
          ton: d.ton,
          motsCles: d.motsCles || null,
          budgetEstime: d.budgetEstime ? Math.round(d.budgetEstime) : null,
          contenu: formatted.contenu,
          metaJson: formatted.metaJson,
          clientId: client?.id ?? null,
          packId: pack?.id ?? null,
          statut: 'Brouillon',
          createdByUserId: req.appUser?.id ?? null,
        })
        .returning();

      const typeLabel =
        d.type === 'publication'
          ? 'Publication sociale'
          : d.type === 'seo'
          ? 'Contenu SEO'
          : 'Campagne publicitaire';

      await logActivity({
        clientId: client?.id ?? null,
        clientNom: client?.nomComplet ?? created.titre,
        action: `Génération IA : ${typeLabel} « ${created.titre} »`,
        typePrestation: 'Marketing IA',
        statut: 'Brouillon',
        userId: req.appUser?.id,
      });

      res.status(201).json({
        item: {
          id: created.id,
          type: created.type,
          plateforme: created.plateforme,
          titre: created.titre,
          objectif: created.objectif,
          cible: created.cible,
          ton: created.ton,
          motsCles: created.motsCles,
          budgetEstime: created.budgetEstime,
          contenu: created.contenu,
          metaJson: created.metaJson ?? null,
          clientId: created.clientId,
          clientNom: client?.nomComplet ?? null,
          packId: created.packId,
          packNom: pack?.nom ?? null,
          statut: created.statut,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      });
    } catch (error) {
      console.error('Failed to generate marketing content:', error);
      const mapped = mapGeminiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  },
);

app.put(
  '/api/marketing/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const parsed = marketingUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error.issues);
      return;
    }

    try {
      const [updated] = await db
        .update(contenusMarketing)
        .set({
          titre: parsed.data.titre,
          contenu: parsed.data.contenu,
          statut: parsed.data.statut,
          clientId: parsed.data.clientId ?? null,
          packId: parsed.data.packId ?? null,
          updatedAt: new Date(),
        })
        .where(eq(contenusMarketing.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Contenu introuvable.' });
        return;
      }

      const [clientRows, packRows] = await Promise.all([
        updated.clientId
          ? db.select({ nomComplet: clients.nomComplet }).from(clients).where(eq(clients.id, updated.clientId)).limit(1)
          : Promise.resolve([]),
        updated.packId
          ? db.select({ nom: packs.nom }).from(packs).where(eq(packs.id, updated.packId)).limit(1)
          : Promise.resolve([]),
      ]);

      res.json({
        item: {
          id: updated.id,
          type: updated.type,
          plateforme: updated.plateforme,
          titre: updated.titre,
          objectif: updated.objectif,
          cible: updated.cible,
          ton: updated.ton,
          motsCles: updated.motsCles,
          budgetEstime: updated.budgetEstime,
          contenu: updated.contenu,
          metaJson: updated.metaJson ?? null,
          clientId: updated.clientId,
          clientNom: clientRows[0]?.nomComplet ?? null,
          packId: updated.packId,
          packNom: packRows[0]?.nom ?? null,
          statut: updated.statut,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
        },
      });
    } catch (error) {
      console.error('Failed to update marketing content:', error);
      res.status(500).json({ error: 'Impossible de mettre à jour ce contenu.' });
    }
  },
);

app.delete(
  '/api/marketing/:id',
  requireAuth,
  requireRoles('admin', 'gestionnaire'),
  async (req: AuthRequest, res: Response) => {
    const id = parseIdParam(String(req.params.id));
    if (!id) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    try {
      const [deleted] = await db
        .delete(contenusMarketing)
        .where(eq(contenusMarketing.id, id))
        .returning({ id: contenusMarketing.id, titre: contenusMarketing.titre, clientId: contenusMarketing.clientId });

      if (!deleted) {
        res.status(404).json({ error: 'Contenu introuvable.' });
        return;
      }

      await logActivity({
        clientId: deleted.clientId,
        clientNom: deleted.titre,
        action: `Suppression contenu marketing « ${deleted.titre} »`,
        typePrestation: 'Marketing IA',
        statut: 'Supprimé',
        userId: req.appUser?.id,
      });

      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete marketing content:', error);
      res.status(500).json({ error: 'Impossible de supprimer ce contenu.' });
    }
  },
);

// ==========================================
// IMPORTATION EXCEL / CSV
// ==========================================

function normImportDate(raw: unknown, fallback?: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return fallback ?? '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const frMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (frMatch) {
    const [, d, m, y] = frMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const isoMatch = /^(\d{4}-\d{2}-\d{2})T/.exec(s);
  if (isoMatch) return isoMatch[1];
  return s;
}

function normImportNumber(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '')
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/[A-Za-z€$£]/g, '')
    .replace(',', '.');
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function normEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  const s = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!s) return fallback;
  const match = allowed.find(
    (item) =>
      item
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase() === s,
  );
  return match ?? fallback;
}

function normTime(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(s);
  if (!m) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

app.post('/api/import/:entity', requireAuth, async (req: AuthRequest, res: Response) => {
  const entity = String(req.params.entity);
  const validEntities = ['clients', 'personnels', 'packs', 'transactions', 'evenements'];
  if (!validEntities.includes(entity)) {
    res.status(400).json({ error: 'Module d’importation non reconnu.' });
    return;
  }

  const userRole = req.appUser?.role;
  const adminOnly = entity === 'personnels' || entity === 'packs';
  if (adminOnly && userRole !== 'admin') {
    res.status(403).json({
      error: 'Accès refusé : seul un administrateur peut importer ce module.',
    });
    return;
  }
  if (!adminOnly && userRole !== 'admin' && userRole !== 'gestionnaire') {
    res.status(403).json({
      error: 'Accès refusé : droits insuffisants pour importer des données.',
    });
    return;
  }

  const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : null;
  const skipDuplicates = req.body?.skipDuplicates !== false;
  if (!rawRows || rawRows.length === 0) {
    res.status(400).json({ error: 'Aucune ligne à importer.' });
    return;
  }
  if (rawRows.length > 500) {
    res.status(400).json({ error: 'Maximum 500 lignes par importation.' });
    return;
  }

  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const currentYear = today.getFullYear();

  let importedCount = 0;
  let skippedCount = 0;
  const errors: { row: number; message: string }[] = [];

  try {
    await ensureBaseSeeded();

    if (entity === 'clients') {
      const [existingClients, packRows] = await Promise.all([
        db.select({ id: clients.id, email: clients.email, codeClient: clients.codeClient }).from(clients),
        db.select({ id: packs.id, nom: packs.nom, slug: packs.slug }).from(packs),
      ]);
      const seenEmails = new Set(existingClients.map((c) => c.email.trim().toLowerCase()));
      const usedCodes = new Set(existingClients.map((c) => c.codeClient));
      let nextSeq = existingClients.length + 1;

      const allocCode = (): string => {
        while (true) {
          const candidate = `CLT-${currentYear}-${String(nextSeq++).padStart(4, '0')}`;
          if (!usedCodes.has(candidate)) {
            usedCodes.add(candidate);
            return candidate;
          }
        }
      };

      for (let i = 0; i < rawRows.length; i++) {
        const r = (rawRows[i] ?? {}) as Record<string, unknown>;
        const packName = String(r.packNom ?? '').trim();
        let packId: number | null = null;
        if (packName) {
          const packSlug = slugify(packName);
          const foundPack = packRows.find(
            (p) =>
              p.nom.toLowerCase() === packName.toLowerCase() ||
              p.slug === packSlug ||
              p.nom.toLowerCase().includes(packName.toLowerCase()),
          );
          if (foundPack) packId = foundPack.id;
        }

        const candidate = {
          nomComplet: String(r.nomComplet ?? '').trim(),
          typeClient: normEnum(r.typeClient, ['Particulier', 'Entreprise'] as const, 'Entreprise'),
          telephone: String(r.telephone ?? '').trim(),
          email: String(r.email ?? '').trim().toLowerCase(),
          adresse: String(r.adresse ?? '').trim() || null,
          secteurActivite: String(r.secteurActivite ?? '').trim() || null,
          nomEntreprise: String(r.nomEntreprise ?? '').trim() || null,
          packId,
          dateSouscription: normImportDate(r.dateSouscription, todayStr),
          montantContrat: normImportNumber(r.montantContrat),
          modePaiement: String(r.modePaiement ?? '').trim() || 'Virement bancaire',
          statutPaiement: normEnum(r.statutPaiement, ['Payé', 'Partiellement payé', 'Impayé'] as const, 'Impayé'),
          statutClient: normEnum(r.statutClient, ['Actif', 'En attente', 'Inactif'] as const, 'Actif'),
          description: String(r.description ?? '').trim() || null,
        };

        const parsed = clientSchema.safeParse(candidate);
        if (!parsed.success) {
          errors.push({ row: i + 1, message: parsed.error.issues[0]?.message ?? 'Données invalides.' });
          continue;
        }

        if (skipDuplicates && seenEmails.has(parsed.data.email.toLowerCase())) {
          skippedCount++;
          continue;
        }

        await db.insert(clients).values({
          ...parsed.data,
          codeClient: allocCode(),
          createdByUserId: req.appUser?.id ?? null,
        });
        seenEmails.add(parsed.data.email.toLowerCase());
        importedCount++;
      }
    } else if (entity === 'personnels') {
      const existing = await db.select({ email: personnels.email }).from(personnels);
      const seenEmails = new Set(existing.map((p) => p.email.trim().toLowerCase()));

      for (let i = 0; i < rawRows.length; i++) {
        const r = (rawRows[i] ?? {}) as Record<string, unknown>;
        const candidate = {
          nom: String(r.nom ?? '').trim(),
          prenom: String(r.prenom ?? '').trim(),
          sexe: normEnum(r.sexe, ['Homme', 'Femme', 'Autre'] as const, 'Homme'),
          telephone: String(r.telephone ?? '').trim(),
          email: String(r.email ?? '').trim().toLowerCase(),
          adresse: String(r.adresse ?? '').trim() || null,
          poste: String(r.poste ?? '').trim(),
          departement: String(r.departement ?? '').trim(),
          dateRecrutement: normImportDate(r.dateRecrutement, todayStr),
          typeContrat: normEnum(r.typeContrat, ['CDI', 'CDD', 'Freelance', 'Stage', 'Consultant'] as const, 'CDI'),
          salaireMensuel: normImportNumber(r.salaireMensuel),
          statut: normEnum(r.statut, ['Actif', 'En congé', 'Suspendu'] as const, 'Actif'),
          description: String(r.description ?? '').trim() || null,
        };

        const parsed = personnelSchema.safeParse(candidate);
        if (!parsed.success) {
          errors.push({ row: i + 1, message: parsed.error.issues[0]?.message ?? 'Données invalides.' });
          continue;
        }

        if (skipDuplicates && seenEmails.has(parsed.data.email.toLowerCase())) {
          skippedCount++;
          continue;
        }

        await db.insert(personnels).values({
          ...parsed.data,
          createdByUserId: req.appUser?.id ?? null,
        });
        seenEmails.add(parsed.data.email.toLowerCase());
        importedCount++;
      }
    } else if (entity === 'packs') {
      const existing = await db.select({ slug: packs.slug, numero: packs.numero }).from(packs);
      const seenSlugs = new Set(existing.map((p) => p.slug));
      const seenNums = new Set(existing.map((p) => p.numero.toLowerCase()));

      for (let i = 0; i < rawRows.length; i++) {
        const r = (rawRows[i] ?? {}) as Record<string, unknown>;
        const rawPrest = String(r.prestations ?? '');
        const prestationsList = rawPrest
          .split(/[|;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);

        const candidate = {
          numero: String(r.numero ?? '').trim(),
          nom: String(r.nom ?? '').trim(),
          icone: 'Briefcase',
          description: String(r.description ?? '').trim(),
          prestations: prestationsList,
          prix: normImportNumber(r.prix),
          duree: String(r.duree ?? '').trim() || 'Mensuel',
          statut: normEnum(r.statut, ['Disponible', 'Indisponible'] as const, 'Disponible'),
        };

        const parsed = packSchema.safeParse(candidate);
        if (!parsed.success) {
          errors.push({ row: i + 1, message: parsed.error.issues[0]?.message ?? 'Données invalides.' });
          continue;
        }

        const slug = slugify(parsed.data.nom) || `pack-${Date.now()}-${i}`;
        if (skipDuplicates && (seenSlugs.has(slug) || seenNums.has(parsed.data.numero.toLowerCase()))) {
          skippedCount++;
          continue;
        }
        const uniqueSlug = seenSlugs.has(slug) ? `${slug}-${Date.now()}-${i}` : slug;

        await db.insert(packs).values({
          ...parsed.data,
          slug: uniqueSlug,
          isDefault: false,
        });
        seenSlugs.add(uniqueSlug);
        seenNums.add(parsed.data.numero.toLowerCase());
        importedCount++;
      }
    } else if (entity === 'transactions') {
      const existing = await db
        .select({
          reference: transactionsFinancieres.reference,
          dateTransaction: transactionsFinancieres.dateTransaction,
          libelle: transactionsFinancieres.libelle,
          montant: transactionsFinancieres.montant,
        })
        .from(transactionsFinancieres);
      const seenRefs = new Set(existing.map((t) => t.reference?.trim().toLowerCase()).filter(Boolean));
      const seenKeys = new Set(
        existing.map((t) => `${t.dateTransaction}|${t.libelle.toLowerCase()}|${t.montant}`),
      );

      for (let i = 0; i < rawRows.length; i++) {
        const r = (rawRows[i] ?? {}) as Record<string, unknown>;
        const candidate = {
          type: normEnum(r.type, ['Revenu', 'Dépense'] as const, 'Dépense'),
          categorie: String(r.categorie ?? '').trim(),
          libelle: String(r.libelle ?? '').trim(),
          montant: normImportNumber(r.montant),
          dateTransaction: normImportDate(r.dateTransaction, todayStr),
          modePaiement: String(r.modePaiement ?? '').trim() || 'Virement bancaire',
          reference: String(r.reference ?? '').trim() || null,
          notes: String(r.notes ?? '').trim() || null,
        };

        const parsed = financeTransactionSchema.safeParse(candidate);
        if (!parsed.success) {
          errors.push({ row: i + 1, message: parsed.error.issues[0]?.message ?? 'Données invalides.' });
          continue;
        }

        const refLower = parsed.data.reference?.toLowerCase();
        const key = `${parsed.data.dateTransaction}|${parsed.data.libelle.toLowerCase()}|${Math.round(parsed.data.montant)}`;
        if (skipDuplicates && ((refLower && seenRefs.has(refLower)) || seenKeys.has(key))) {
          skippedCount++;
          continue;
        }

        await db.insert(transactionsFinancieres).values({
          type: parsed.data.type,
          categorie: parsed.data.categorie,
          libelle: parsed.data.libelle,
          montant: Math.round(parsed.data.montant),
          dateTransaction: parsed.data.dateTransaction,
          modePaiement: parsed.data.modePaiement,
          reference: parsed.data.reference || null,
          notes: parsed.data.notes || null,
          createdByUserId: req.appUser?.id ?? null,
        });
        if (refLower) seenRefs.add(refLower);
        seenKeys.add(key);
        importedCount++;
      }
    } else if (entity === 'evenements') {
      const existing = await db
        .select({ dateEvenement: evenements.dateEvenement, titre: evenements.titre })
        .from(evenements);
      const seenKeys = new Set(existing.map((e) => `${e.dateEvenement}|${e.titre.toLowerCase()}`));

      for (let i = 0; i < rawRows.length; i++) {
        const r = (rawRows[i] ?? {}) as Record<string, unknown>;
        const hDebut = normTime(r.heureDebut);
        const hFin = normTime(r.heureFin);
        const candidate = {
          titre: String(r.titre ?? '').trim(),
          type: normEnum(r.type, ['Rendez-vous', 'Réunion', 'Échéance'] as const, 'Rendez-vous'),
          dateEvenement: normImportDate(r.dateEvenement),
          heureDebut: hDebut,
          heureFin: hFin,
          journeeEntiere: !hDebut,
          lieu: String(r.lieu ?? '').trim() || null,
          priorite: normEnum(r.priorite, ['Basse', 'Normale', 'Haute'] as const, 'Normale'),
          statut: normEnum(r.statut, ['Planifié', 'Confirmé', 'Terminé', 'Annulé'] as const, 'Planifié'),
          description: String(r.description ?? '').trim() || null,
        };

        const parsed = evenementSchema.safeParse(candidate);
        if (!parsed.success) {
          errors.push({ row: i + 1, message: parsed.error.issues[0]?.message ?? 'Données invalides.' });
          continue;
        }

        const key = `${parsed.data.dateEvenement}|${parsed.data.titre.toLowerCase()}`;
        if (skipDuplicates && seenKeys.has(key)) {
          skippedCount++;
          continue;
        }

        await db.insert(evenements).values({
          ...parsed.data,
          createdByUserId: req.appUser?.id ?? null,
        });
        seenKeys.add(key);
        importedCount++;
      }
    }

    if (importedCount > 0) {
      await logActivity({
        clientNom: entity,
        action: `Import Excel/CSV : ${importedCount} entrée(s) ajoutée(s) (${entity})`,
        typePrestation: 'Données',
        statut: 'Complété',
        userId: req.appUser?.id,
      });
    }

    res.json({
      entity,
      importedCount,
      skippedCount,
      errorCount: errors.length,
      errors: errors.slice(0, 50),
    });
  } catch (error) {
    console.error(`Failed to import ${entity}:`, error);
    res.status(500).json({ error: 'Erreur lors de l’importation des données.' });
  }
});

// ==========================================
// GESTION DES PROJETS & TÂCHES
// ==========================================

async function recalcProjetAvancement(projetId: number): Promise<number> {
  const tasks = await db
    .select({ statut: projetTaches.statut })
    .from(projetTaches)
    .where(eq(projetTaches.projetId, projetId));

  if (tasks.length === 0) {
    const [p] = await db
      .select({ avancement: projets.avancement })
      .from(projets)
      .where(eq(projets.id, projetId))
      .limit(1);
    return p?.avancement ?? 0;
  }

  const done = tasks.filter((t) => t.statut === 'Terminée').length;
  const pct = Math.round((done / tasks.length) * 100);
  await db
    .update(projets)
    .set({ avancement: pct, updatedAt: new Date() })
    .where(eq(projets.id, projetId));
  return pct;
}

async function hydrateProjet(p: typeof projets.$inferSelect) {
  const [clientRows, packRows, respRows, taskRows] = await Promise.all([
    p.clientId
      ? db
          .select({ nomComplet: clients.nomComplet, nomEntreprise: clients.nomEntreprise })
          .from(clients)
          .where(eq(clients.id, p.clientId))
          .limit(1)
      : Promise.resolve([]),
    p.packId
      ? db.select({ nom: packs.nom }).from(packs).where(eq(packs.id, p.packId)).limit(1)
      : Promise.resolve([]),
    p.responsableId
      ? db
          .select({ nom: personnels.nom, prenom: personnels.prenom })
          .from(personnels)
          .where(eq(personnels.id, p.responsableId))
          .limit(1)
      : Promise.resolve([]),
    db.select({ statut: projetTaches.statut }).from(projetTaches).where(eq(projetTaches.projetId, p.id)),
  ]);

  const resp = respRows[0];
  return {
    id: p.id,
    codeProjet: p.codeProjet,
    nom: p.nom,
    description: p.description,
    clientId: p.clientId,
    clientNom: clientRows[0]?.nomComplet ?? null,
    clientEntreprise: clientRows[0]?.nomEntreprise ?? null,
    packId: p.packId,
    packNom: packRows[0]?.nom ?? null,
    responsableId: p.responsableId,
    responsableNom: resp ? `${resp.prenom} ${resp.nom}`.trim() : null,
    budget: Number(p.budget || 0),
    depense: Number(p.depense || 0),
    dateDebut: p.dateDebut,
    dateFinPrevue: p.dateFinPrevue,
    dateFinReelle: p.dateFinReelle,
    avancement: p.avancement,
    priorite: p.priorite,
    statut: p.statut,
    tachesTotal: taskRows.length,
    tachesTerminees: taskRows.filter((t) => t.statut === 'Terminée').length,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

app.get('/api/projets', requireAuth, async (_req, res) => {
  try {
    const [rows, clientRows, packRows, personnelRows, allTasks] = await Promise.all([
      db.select().from(projets).orderBy(desc(projets.createdAt)),
      db.select({ id: clients.id, nomComplet: clients.nomComplet, nomEntreprise: clients.nomEntreprise }).from(clients),
      db.select({ id: packs.id, nom: packs.nom }).from(packs),
      db.select({ id: personnels.id, nom: personnels.nom, prenom: personnels.prenom }).from(personnels),
      db.select({ projetId: projetTaches.projetId, statut: projetTaches.statut }).from(projetTaches),
    ]);

    const clientMap = new Map(clientRows.map((c) => [c.id, c]));
    const packMap = new Map(packRows.map((p) => [p.id, p.nom]));
    const respMap = new Map(personnelRows.map((p) => [p.id, `${p.prenom} ${p.nom}`.trim()]));
    const taskStats = new Map<number, { total: number; done: number }>();

    for (const t of allTasks) {
      if (t.projetId === null) continue;
      const curr = taskStats.get(t.projetId) ?? { total: 0, done: 0 };
      curr.total++;
      if (t.statut === 'Terminée') curr.done++;
      taskStats.set(t.projetId, curr);
    }

    res.json({
      projets: rows.map((p) => {
        const cl = p.clientId ? clientMap.get(p.clientId) : undefined;
        const ts = taskStats.get(p.id) ?? { total: 0, done: 0 };
        return {
          id: p.id,
          codeProjet: p.codeProjet,
          nom: p.nom,
          description: p.description,
          clientId: p.clientId,
          clientNom: cl?.nomComplet ?? null,
          clientEntreprise: cl?.nomEntreprise ?? null,
          packId: p.packId,
          packNom: p.packId ? packMap.get(p.packId) ?? null : null,
          responsableId: p.responsableId,
          responsableNom: p.responsableId ? respMap.get(p.responsableId) ?? null : null,
          budget: Number(p.budget || 0),
          depense: Number(p.depense || 0),
          dateDebut: p.dateDebut,
          dateFinPrevue: p.dateFinPrevue,
          dateFinReelle: p.dateFinReelle,
          avancement: p.avancement,
          priorite: p.priorite,
          statut: p.statut,
          tachesTotal: ts.total,
          tachesTerminees: ts.done,
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        };
      }),
    });
  } catch (error) {
    console.error('Failed to list projets:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des projets.' });
  }
});

app.get('/api/projets/:id', requireAuth, async (req, res) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant projet invalide.' });
    return;
  }
  try {
    const [p] = await db.select().from(projets).where(eq(projets.id, id)).limit(1);
    if (!p) {
      res.status(404).json({ error: 'Projet introuvable.' });
      return;
    }
    const [hydrated, taskRows, personnelRows] = await Promise.all([
      hydrateProjet(p),
      db.select().from(projetTaches).where(eq(projetTaches.projetId, id)).orderBy(asc(projetTaches.id)),
      db.select({ id: personnels.id, nom: personnels.nom, prenom: personnels.prenom }).from(personnels),
    ]);
    const respMap = new Map(personnelRows.map((x) => [x.id, `${x.prenom} ${x.nom}`.trim()]));

    res.json({
      projet: hydrated,
      taches: taskRows.map((t) => ({
        id: t.id,
        projetId: t.projetId,
        titre: t.titre,
        assigneeId: t.assigneeId,
        assigneeNom: t.assigneeId ? respMap.get(t.assigneeId) ?? null : null,
        echeance: t.echeance,
        priorite: t.priorite,
        statut: t.statut,
        createdAt: t.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Failed to get projet:', error);
    res.status(500).json({ error: 'Impossible de charger ce projet.' });
  }
});

app.post('/api/projets', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const parsed = projetSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }

  try {
    const year = new Date().getFullYear();
    const existing = await db.select({ codeProjet: projets.codeProjet }).from(projets);
    const usedCodes = new Set(existing.map((e) => e.codeProjet));
    let seq = existing.length + 1;
    let codeProjet = `PRJ-${year}-${String(seq).padStart(4, '0')}`;
    while (usedCodes.has(codeProjet)) {
      seq++;
      codeProjet = `PRJ-${year}-${String(seq).padStart(4, '0')}`;
    }

    const d = parsed.data;
    const [created] = await db
      .insert(projets)
      .values({
        codeProjet,
        nom: d.nom,
        description: d.description || null,
        clientId: d.clientId ?? null,
        packId: d.packId ?? null,
        responsableId: d.responsableId ?? null,
        budget: Math.round(d.budget),
        depense: Math.round(d.depense),
        dateDebut: d.dateDebut,
        dateFinPrevue: d.dateFinPrevue,
        dateFinReelle: d.dateFinReelle || null,
        avancement: d.avancement,
        priorite: d.priorite,
        statut: d.statut,
        createdByUserId: req.appUser?.id ?? null,
      })
      .returning();

    const hydrated = await hydrateProjet(created);
    await logActivity({
      clientId: created.clientId,
      clientNom: hydrated.clientNom ?? created.nom,
      action: `Création du projet ${created.codeProjet} — ${created.nom}`,
      typePrestation: 'Projets',
      statut: created.statut,
      userId: req.appUser?.id,
    });

    res.status(201).json({ projet: hydrated });
  } catch (error) {
    console.error('Failed to create projet:', error);
    res.status(500).json({ error: 'Impossible de créer le projet.' });
  }
});

app.put('/api/projets/:id', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant projet invalide.' });
    return;
  }
  const parsed = projetSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }

  try {
    const d = parsed.data;
    const [updated] = await db
      .update(projets)
      .set({
        nom: d.nom,
        description: d.description || null,
        clientId: d.clientId ?? null,
        packId: d.packId ?? null,
        responsableId: d.responsableId ?? null,
        budget: Math.round(d.budget),
        depense: Math.round(d.depense),
        dateDebut: d.dateDebut,
        dateFinPrevue: d.dateFinPrevue,
        dateFinReelle: d.dateFinReelle || null,
        avancement: d.avancement,
        priorite: d.priorite,
        statut: d.statut,
        updatedAt: new Date(),
      })
      .where(eq(projets.id, id))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Projet introuvable.' });
      return;
    }

    const hydrated = await hydrateProjet(updated);
    await logActivity({
      clientId: updated.clientId,
      clientNom: hydrated.clientNom ?? updated.nom,
      action: `Mise à jour du projet ${updated.codeProjet} (${updated.avancement}%)`,
      typePrestation: 'Projets',
      statut: updated.statut,
      userId: req.appUser?.id,
    });

    res.json({ projet: hydrated });
  } catch (error) {
    console.error('Failed to update projet:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour le projet.' });
  }
});

app.delete('/api/projets/:id', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant projet invalide.' });
    return;
  }
  try {
    const [deleted] = await db
      .delete(projets)
      .where(eq(projets.id, id))
      .returning({ id: projets.id, codeProjet: projets.codeProjet, nom: projets.nom, clientId: projets.clientId });

    if (!deleted) {
      res.status(404).json({ error: 'Projet introuvable.' });
      return;
    }

    await logActivity({
      clientId: deleted.clientId,
      clientNom: deleted.nom,
      action: `Suppression du projet ${deleted.codeProjet} — ${deleted.nom}`,
      typePrestation: 'Projets',
      statut: 'Supprimé',
      userId: req.appUser?.id,
    });

    res.json({ deletedId: deleted.id });
  } catch (error) {
    console.error('Failed to delete projet:', error);
    res.status(500).json({ error: 'Impossible de supprimer le projet.' });
  }
});

app.post('/api/projets/:id/taches', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const projetId = parseIdParam(String(req.params.id));
  if (!projetId) {
    res.status(400).json({ error: 'Identifiant projet invalide.' });
    return;
  }
  const parsed = projetTacheSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const [p] = await db.select().from(projets).where(eq(projets.id, projetId)).limit(1);
    if (!p) {
      res.status(404).json({ error: 'Projet introuvable.' });
      return;
    }

    const [created] = await db
      .insert(projetTaches)
      .values({
        projetId,
        titre: parsed.data.titre,
        assigneeId: parsed.data.assigneeId ?? null,
        echeance: parsed.data.echeance || null,
        priorite: parsed.data.priorite,
        statut: parsed.data.statut,
      })
      .returning();

    await recalcProjetAvancement(projetId);
    const [freshProjet] = await db.select().from(projets).where(eq(projets.id, projetId)).limit(1);
    const assigneeRows = created.assigneeId
      ? await db
          .select({ nom: personnels.nom, prenom: personnels.prenom })
          .from(personnels)
          .where(eq(personnels.id, created.assigneeId))
          .limit(1)
      : [];

    res.status(201).json({
      tache: {
        id: created.id,
        projetId: created.projetId,
        titre: created.titre,
        assigneeId: created.assigneeId,
        assigneeNom: assigneeRows[0] ? `${assigneeRows[0].prenom} ${assigneeRows[0].nom}`.trim() : null,
        echeance: created.echeance,
        priorite: created.priorite,
        statut: created.statut,
        createdAt: created.createdAt.toISOString(),
      },
      projet: await hydrateProjet(freshProjet),
    });
  } catch (error) {
    console.error('Failed to add projet task:', error);
    res.status(500).json({ error: 'Impossible d’ajouter la tâche.' });
  }
});

app.put('/api/projets/:id/taches/:tacheId', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const projetId = parseIdParam(String(req.params.id));
  const tacheId = parseIdParam(String(req.params.tacheId));
  if (!projetId || !tacheId) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  const parsed = projetTacheUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const updateData: Partial<typeof projetTaches.$inferInsert> = {};
    if (parsed.data.titre !== undefined) updateData.titre = parsed.data.titre;
    if (parsed.data.assigneeId !== undefined) updateData.assigneeId = parsed.data.assigneeId;
    if (parsed.data.echeance !== undefined) updateData.echeance = parsed.data.echeance || null;
    if (parsed.data.priorite !== undefined) updateData.priorite = parsed.data.priorite;
    if (parsed.data.statut !== undefined) updateData.statut = parsed.data.statut;

    const [updated] = await db
      .update(projetTaches)
      .set(updateData)
      .where(and(eq(projetTaches.id, tacheId), eq(projetTaches.projetId, projetId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Tâche introuvable.' });
      return;
    }

    await recalcProjetAvancement(projetId);
    const [freshProjet] = await db.select().from(projets).where(eq(projets.id, projetId)).limit(1);
    const assigneeRows = updated.assigneeId
      ? await db
          .select({ nom: personnels.nom, prenom: personnels.prenom })
          .from(personnels)
          .where(eq(personnels.id, updated.assigneeId))
          .limit(1)
      : [];

    res.json({
      tache: {
        id: updated.id,
        projetId: updated.projetId,
        titre: updated.titre,
        assigneeId: updated.assigneeId,
        assigneeNom: assigneeRows[0] ? `${assigneeRows[0].prenom} ${assigneeRows[0].nom}`.trim() : null,
        echeance: updated.echeance,
        priorite: updated.priorite,
        statut: updated.statut,
        createdAt: updated.createdAt.toISOString(),
      },
      projet: await hydrateProjet(freshProjet),
    });
  } catch (error) {
    console.error('Failed to update projet task:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour la tâche.' });
  }
});

app.delete('/api/projets/:id/taches/:tacheId', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const projetId = parseIdParam(String(req.params.id));
  const tacheId = parseIdParam(String(req.params.tacheId));
  if (!projetId || !tacheId) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  try {
    const [deleted] = await db
      .delete(projetTaches)
      .where(and(eq(projetTaches.id, tacheId), eq(projetTaches.projetId, projetId)))
      .returning({ id: projetTaches.id });

    if (!deleted) {
      res.status(404).json({ error: 'Tâche introuvable.' });
      return;
    }

    await recalcProjetAvancement(projetId);
    const [freshProjet] = await db.select().from(projets).where(eq(projets.id, projetId)).limit(1);

    res.json({
      deletedId: deleted.id,
      projet: await hydrateProjet(freshProjet),
    });
  } catch (error) {
    console.error('Failed to delete projet task:', error);
    res.status(500).json({ error: 'Impossible de supprimer la tâche.' });
  }
});

// Unified Task Manager & Kanban endpoints (single source of truth with projet_taches)
async function hydrateTaches(rows: (typeof projetTaches.$inferSelect)[]) {
  if (rows.length === 0) return [];
  const [projetRows, clientRows, personnelRows] = await Promise.all([
    db.select({ id: projets.id, nom: projets.nom, codeProjet: projets.codeProjet, clientId: projets.clientId }).from(projets),
    db.select({ id: clients.id, nomComplet: clients.nomComplet }).from(clients),
    db
      .select({
        id: personnels.id,
        nom: personnels.nom,
        prenom: personnels.prenom,
        email: personnels.email,
        poste: personnels.poste,
        photoUrl: personnels.photoUrl,
      })
      .from(personnels),
  ]);
  const projetMap = new Map(projetRows.map((p) => [p.id, p]));
  const clientMap = new Map(clientRows.map((c) => [c.id, c.nomComplet]));
  const personnelMap = new Map(personnelRows.map((pe) => [pe.id, pe]));

  return rows.map((t) => {
    const proj = t.projetId ? projetMap.get(t.projetId) : undefined;
    const effectiveClientId = t.clientId ?? proj?.clientId ?? null;
    const person = t.assigneeId ? personnelMap.get(t.assigneeId) : undefined;
    return {
      id: t.id,
      projetId: t.projetId,
      projetNom: proj?.nom ?? null,
      projetCode: proj?.codeProjet ?? null,
      clientId: effectiveClientId,
      clientNom: effectiveClientId ? clientMap.get(effectiveClientId) ?? null : null,
      titre: t.titre,
      description: t.description ?? null,
      assigneeId: t.assigneeId,
      assigneeNom: person ? `${person.prenom} ${person.nom}`.trim() : null,
      assigneeEmail: person?.email ?? null,
      assigneePoste: person?.poste ?? null,
      assigneePhotoUrl: person?.photoUrl ?? null,
      echeance: t.echeance,
      priorite: t.priorite,
      statut: t.statut,
      ordre: t.ordre ?? 0,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
  });
}

app.get('/api/taches', requireAuth, async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(projetTaches)
      .orderBy(asc(projetTaches.ordre), desc(projetTaches.updatedAt), desc(projetTaches.id));

    let hydrated = await hydrateTaches(rows);

    const projetFilter = req.query.projetId ? String(req.query.projetId) : null;
    const assigneeFilter = req.query.assigneeId ? String(req.query.assigneeId) : null;
    const statutFilter = req.query.statut ? String(req.query.statut) : null;
    const prioriteFilter = req.query.priorite ? String(req.query.priorite) : null;

    if (projetFilter && projetFilter !== 'ALL') {
      if (projetFilter === 'NONE') {
        hydrated = hydrated.filter((t) => !t.projetId);
      } else {
        const pid = Number(projetFilter);
        if (Number.isInteger(pid)) hydrated = hydrated.filter((t) => t.projetId === pid);
      }
    }
    if (assigneeFilter && assigneeFilter !== 'ALL') {
      if (assigneeFilter === 'NONE') {
        hydrated = hydrated.filter((t) => !t.assigneeId);
      } else {
        const aid = Number(assigneeFilter);
        if (Number.isInteger(aid)) hydrated = hydrated.filter((t) => t.assigneeId === aid);
      }
    }
    if (statutFilter && statutFilter !== 'ALL') {
      hydrated = hydrated.filter((t) => t.statut === statutFilter);
    }
    if (prioriteFilter && prioriteFilter !== 'ALL') {
      hydrated = hydrated.filter((t) => t.priorite === prioriteFilter);
    }

    res.json({ taches: hydrated });
  } catch (error) {
    console.error('Failed to list taches:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des tâches.' });
  }
});

app.post('/api/taches', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const parsed = projetTacheSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    let ordre = parsed.data.ordre;
    if (ordre === undefined) {
      const colRows = await db
        .select({ ordre: projetTaches.ordre })
        .from(projetTaches)
        .where(eq(projetTaches.statut, parsed.data.statut));
      ordre = colRows.reduce((max, r) => Math.max(max, r.ordre ?? 0), -1) + 1;
    }

    const [created] = await db
      .insert(projetTaches)
      .values({
        titre: parsed.data.titre,
        description: parsed.data.description || null,
        projetId: parsed.data.projetId ?? null,
        clientId: parsed.data.clientId ?? null,
        assigneeId: parsed.data.assigneeId ?? null,
        echeance: parsed.data.echeance || null,
        priorite: parsed.data.priorite,
        statut: parsed.data.statut,
        ordre,
        updatedAt: new Date(),
      })
      .returning();

    if (created.projetId) {
      await recalcProjetAvancement(created.projetId);
    }

    const [hydrated] = await hydrateTaches([created]);
    // Emit immediate task notification (respects notificationsActives)
    const [paramRow] = await db.select({ active: parametres.notificationsActives }).from(parametres).limit(1);
    if (!paramRow || paramRow.active !== false) {
      await db
        .insert(notifications)
        .values({
          titre: hydrated.priorite === 'Urgente' ? 'Nouvelle tâche urgente' : 'Nouvelle tâche créée',
          message: `« ${hydrated.titre} »${hydrated.assigneeNom ? ` attribuée à ${hydrated.assigneeNom}` : ''}${hydrated.echeance ? ` (échéance : ${hydrated.echeance})` : ''}.`,
          type: hydrated.priorite === 'Urgente' ? 'warning' : 'info',
          categorie: 'tache',
          lienSection: 'taches',
          dedupKey: `tache-creee:${hydrated.id}`,
        })
        .onConflictDoNothing({ target: notifications.dedupKey });
    }
    await logActivity({
      clientId: hydrated.clientId,
      clientNom: hydrated.clientNom ?? hydrated.projetNom ?? 'Interne',
      action: `Création de la tâche « ${hydrated.titre} »${hydrated.assigneeNom ? ` (assignée à ${hydrated.assigneeNom})` : ''}`,
      typePrestation: 'Tâches',
      statut: hydrated.statut,
      userId: req.appUser?.id,
    });
    res.status(201).json({ tache: hydrated });
  } catch (error) {
    console.error('Failed to create tache:', error);
    res.status(500).json({ error: 'Impossible de créer la tâche.' });
  }
});

app.put('/api/taches/:id', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant tâche invalide.' });
    return;
  }
  const parsed = projetTacheUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const [existing] = await db.select().from(projetTaches).where(eq(projetTaches.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Tâche introuvable.' });
      return;
    }

    const updateData: Partial<typeof projetTaches.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.titre !== undefined) updateData.titre = parsed.data.titre;
    if (parsed.data.description !== undefined) updateData.description = parsed.data.description || null;
    if (parsed.data.projetId !== undefined) updateData.projetId = parsed.data.projetId;
    if (parsed.data.clientId !== undefined) updateData.clientId = parsed.data.clientId;
    if (parsed.data.assigneeId !== undefined) updateData.assigneeId = parsed.data.assigneeId;
    if (parsed.data.echeance !== undefined) updateData.echeance = parsed.data.echeance || null;
    if (parsed.data.priorite !== undefined) updateData.priorite = parsed.data.priorite;
    if (parsed.data.statut !== undefined) updateData.statut = parsed.data.statut;
    if (parsed.data.ordre !== undefined) updateData.ordre = parsed.data.ordre;

    const [updated] = await db
      .update(projetTaches)
      .set(updateData)
      .where(eq(projetTaches.id, id))
      .returning();

    if (existing.projetId) {
      await recalcProjetAvancement(existing.projetId);
    }
    if (updated.projetId && updated.projetId !== existing.projetId) {
      await recalcProjetAvancement(updated.projetId);
    }

    const [hydrated] = await hydrateTaches([updated]);
    await logActivity({
      clientId: hydrated.clientId,
      clientNom: hydrated.clientNom ?? hydrated.projetNom ?? 'Interne',
      action: `Modification de la tâche « ${hydrated.titre} »`,
      typePrestation: 'Tâches',
      statut: hydrated.statut,
      userId: req.appUser?.id,
    });
    res.json({ tache: hydrated });
  } catch (error) {
    console.error('Failed to update tache:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour la tâche.' });
  }
});

app.patch('/api/taches/:id/statut', requireAuth, async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant tâche invalide.' });
    return;
  }
  const parsed = tacheMoveSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const [existing] = await db.select().from(projetTaches).where(eq(projetTaches.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Tâche introuvable.' });
      return;
    }

    const role = req.appUser?.role;
    if (role !== 'admin' && role !== 'gestionnaire') {
      // Employé can update status only on tasks assigned to their email
      const userEmail = (req.appUser?.email ?? '').trim().toLowerCase();
      if (!existing.assigneeId || !userEmail) {
        res.status(403).json({ error: 'Vous ne pouvez déplacer que les tâches qui vous sont attribuées.' });
        return;
      }
      const [assignee] = await db
        .select({ email: personnels.email })
        .from(personnels)
        .where(eq(personnels.id, existing.assigneeId))
        .limit(1);
      if (!assignee || assignee.email.trim().toLowerCase() !== userEmail) {
        res.status(403).json({ error: 'Vous ne pouvez déplacer que les tâches qui vous sont attribuées.' });
        return;
      }
    }

    const updateData: Partial<typeof projetTaches.$inferInsert> = {
      statut: parsed.data.statut,
      updatedAt: new Date(),
    };
    if (parsed.data.ordre !== undefined) {
      updateData.ordre = parsed.data.ordre;
    } else if (existing.statut !== parsed.data.statut) {
      const colRows = await db
        .select({ ordre: projetTaches.ordre })
        .from(projetTaches)
        .where(eq(projetTaches.statut, parsed.data.statut));
      updateData.ordre = colRows.reduce((max, r) => Math.max(max, r.ordre ?? 0), -1) + 1;
    }

    const [updated] = await db
      .update(projetTaches)
      .set(updateData)
      .where(eq(projetTaches.id, id))
      .returning();

    if (updated.projetId) {
      await recalcProjetAvancement(updated.projetId);
    }

    const [hydrated] = await hydrateTaches([updated]);
    if (existing.statut !== updated.statut && (updated.statut === 'En revue' || updated.statut === 'Terminée')) {
      const [paramRow] = await db.select({ active: parametres.notificationsActives }).from(parametres).limit(1);
      if (!paramRow || paramRow.active !== false) {
        const dayKey = new Date().toISOString().slice(0, 10);
        await db
          .insert(notifications)
          .values({
            titre: updated.statut === 'Terminée' ? 'Tâche terminée' : 'Tâche prête à réviser',
            message: `« ${hydrated.titre} »${hydrated.assigneeNom ? ` (${hydrated.assigneeNom})` : ''} est passée à « ${updated.statut} ».`,
            type: updated.statut === 'Terminée' ? 'success' : 'info',
            categorie: 'tache',
            lienSection: 'taches',
            dedupKey: `tache-statut:${updated.id}:${updated.statut}:${dayKey}`,
          })
          .onConflictDoNothing({ target: notifications.dedupKey });
      }
    }
    if (existing.statut !== updated.statut) {
      await logActivity({
        clientId: hydrated.clientId,
        clientNom: hydrated.clientNom ?? hydrated.projetNom ?? 'Interne',
        action: `Tâche « ${hydrated.titre} » déplacée : ${existing.statut} → ${updated.statut}`,
        typePrestation: 'Tâches',
        statut: updated.statut,
        userId: req.appUser?.id,
      });
    }
    res.json({ tache: hydrated });
  } catch (error) {
    console.error('Failed to move tache:', error);
    res.status(500).json({ error: 'Impossible de déplacer la tâche.' });
  }
});

app.delete('/api/taches/:id', requireAuth, requireRoles('admin', 'gestionnaire'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant tâche invalide.' });
    return;
  }
  try {
    const [deleted] = await db
      .delete(projetTaches)
      .where(eq(projetTaches.id, id))
      .returning({
        id: projetTaches.id,
        projetId: projetTaches.projetId,
        clientId: projetTaches.clientId,
        titre: projetTaches.titre,
      });

    if (!deleted) {
      res.status(404).json({ error: 'Tâche introuvable.' });
      return;
    }

    if (deleted.projetId) {
      await recalcProjetAvancement(deleted.projetId);
    }

    await logActivity({
      clientId: deleted.clientId,
      clientNom: 'Tâches',
      action: `Suppression de la tâche « ${deleted.titre} »`,
      typePrestation: 'Tâches',
      statut: 'Supprimé',
      userId: req.appUser?.id,
    });

    res.json({ deletedId: deleted.id });
  } catch (error) {
    console.error('Failed to delete tache:', error);
    res.status(500).json({ error: 'Impossible de supprimer la tâche.' });
  }
});

// ==========================================
// JOURNAL D'ACTIVITÉ (AUDIT LOG)
// ==========================================

app.get('/api/activites', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const role = req.appUser?.role ?? 'collaborateur';
    const isPrivileged = role === 'admin' || role === 'gestionnaire';
    const rawLimit = Number(req.query.limit ?? 250);
    const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(10, Math.round(rawLimit))) : 250;

    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const moduleFilter = req.query.module ? String(req.query.module).trim() : 'ALL';
    const userFilterRaw = req.query.userId ? String(req.query.userId).trim() : 'ALL';
    const dateFrom = req.query.dateFrom ? String(req.query.dateFrom).trim() : '';
    const dateTo = req.query.dateTo ? String(req.query.dateTo).trim() : '';

    const [rows, userRows] = await Promise.all([
      isPrivileged
        ? db.select().from(activites).orderBy(desc(activites.dateActivite), desc(activites.id)).limit(limit)
        : db
            .select()
            .from(activites)
            .where(eq(activites.userId, req.appUser!.id))
            .orderBy(desc(activites.dateActivite), desc(activites.id))
            .limit(limit),
      db
        .select({
          id: users.id,
          displayName: users.displayName,
          email: users.email,
          role: users.role,
          photoUrl: users.photoUrl,
        })
        .from(users),
    ]);

    const userMap = new Map(userRows.map((u) => [u.id, u]));

    const hydratedAll = rows.map((r) => {
      const u = r.userId ? userMap.get(r.userId) : undefined;
      return {
        id: r.id,
        clientId: r.clientId,
        clientNom: r.clientNom,
        action: r.action,
        typePrestation: r.typePrestation,
        statut: r.statut,
        userId: r.userId,
        userNom: u?.displayName ?? (r.userId ? 'Utilisateur supprimé' : 'Système'),
        userEmail: u?.email ?? null,
        userRole: (u?.role ?? null) as 'admin' | 'gestionnaire' | 'collaborateur' | null,
        userPhotoUrl: u?.photoUrl ?? null,
        dateActivite: r.dateActivite.toISOString(),
      };
    });

    const modulesSet = new Set<string>();
    const moduleCountMap = new Map<string, number>();
    const activeUsersSet = new Set<number>();
    const todayPrefix = new Date().toISOString().slice(0, 10);
    let todayCount = 0;

    for (const a of hydratedAll) {
      if (a.typePrestation) {
        modulesSet.add(a.typePrestation);
        moduleCountMap.set(a.typePrestation, (moduleCountMap.get(a.typePrestation) ?? 0) + 1);
      }
      if (a.userId) activeUsersSet.add(a.userId);
      if (a.dateActivite.slice(0, 10) === todayPrefix) todayCount++;
    }

    let topModule = '—';
    let topModuleCount = 0;
    for (const [m, c] of moduleCountMap.entries()) {
      if (c > topModuleCount) {
        topModuleCount = c;
        topModule = m;
      }
    }

    const filtered = hydratedAll.filter((a) => {
      if (moduleFilter !== 'ALL' && a.typePrestation !== moduleFilter) return false;
      if (isPrivileged && userFilterRaw !== 'ALL') {
        if (userFilterRaw === 'SYSTEM') {
          if (a.userId !== null) return false;
        } else if (String(a.userId ?? '') !== userFilterRaw) {
          return false;
        }
      }
      const isoDay = a.dateActivite.slice(0, 10);
      if (dateFrom && isoDay < dateFrom) return false;
      if (dateTo && isoDay > dateTo) return false;
      if (search) {
        const hay = `${a.action} ${a.clientNom} ${a.typePrestation} ${a.userNom ?? ''} ${a.userEmail ?? ''} ${a.statut}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    res.json({
      activites: filtered,
      scope: isPrivileged ? 'all' : 'self',
      stats: {
        total: hydratedAll.length,
        filtered: filtered.length,
        today: todayCount,
        uniqueUsers: activeUsersSet.size,
        topModule,
        topModuleCount,
      },
      modulesList: Array.from(modulesSet).sort((a, b) => a.localeCompare(b, 'fr')),
      usersList: isPrivileged
        ? userRows.map((u) => ({
            id: u.id,
            displayName: u.displayName,
            email: u.email,
            role: u.role,
          }))
        : [],
    });
  } catch (error) {
    console.error('Failed to list activites:', error);
    res.status(500).json({ error: 'Erreur lors du chargement du journal d’activité.' });
  }
});

// ==========================================
// SÉCURITÉ & SAUVEGARDES AUTOMATIQUES
// ==========================================

const FREQUENCE_MS: Record<string, number> = {
  hourly: 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

async function ensureSecuriteConfig() {
  const rows = await db.select().from(securiteConfig).limit(1);
  if (rows.length > 0) return rows[0];
  const [created] = await db
    .insert(securiteConfig)
    .values({
      backupAutoActif: true,
      backupFrequence: 'daily',
      backupRetention: 14,
    })
    .returning();
  return created;
}

async function createDatabaseBackup(options: {
  type: 'automatique' | 'manuelle';
  nom?: string;
  createdByUserId?: number | null;
}) {
  const [
    paramRows,
    userRows,
    personnelRows,
    packRows,
    clientRows,
    prestationRows,
    paiementRows,
    eventRows,
    devisRows,
    devisLigneRows,
    factureRows,
    factureLigneRows,
    txRows,
    docMetaRows,
    marketingRows,
    projetRows,
    tacheRows,
    notifRows,
    activiteRows,
  ] = await Promise.all([
    db.select().from(parametres),
    db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        telephone: users.telephone,
        poste: users.poste,
        isActive: users.isActive,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users),
    db.select().from(personnels),
    db.select().from(packs),
    db.select().from(clients),
    db.select().from(prestations),
    db.select().from(paiements),
    db.select().from(evenements),
    db.select().from(devis),
    db.select().from(devisLignes),
    db.select().from(factures),
    db.select().from(factureLignes),
    db.select().from(transactionsFinancieres),
    db
      .select({
        id: documents.id,
        nom: documents.nom,
        nomFichier: documents.nomFichier,
        categorie: documents.categorie,
        mimeType: documents.mimeType,
        tailleOctets: documents.tailleOctets,
        clientId: documents.clientId,
        devisId: documents.devisId,
        factureId: documents.factureId,
        description: documents.description,
        createdAt: documents.createdAt,
      })
      .from(documents),
    db.select().from(contenusMarketing),
    db.select().from(projets),
    db.select().from(projetTaches),
    db.select().from(notifications),
    db.select().from(activites),
  ]);

  const data = {
    parametres: paramRows,
    users: userRows,
    personnels: personnelRows,
    packs: packRows,
    clients: clientRows,
    prestations: prestationRows,
    paiements: paiementRows,
    evenements: eventRows,
    devis: devisRows,
    devis_lignes: devisLigneRows,
    factures: factureRows,
    facture_lignes: factureLigneRows,
    transactions_financieres: txRows,
    documents_metadata: docMetaRows,
    contenus_marketing: marketingRows,
    projets: projetRows,
    projet_taches: tacheRows,
    notifications: notifRows,
    activites: activiteRows,
  };

  const tablesStats: Record<string, number> = {};
  let nbEnregistrements = 0;
  for (const [k, arr] of Object.entries(data)) {
    tablesStats[k] = arr.length;
    nbEnregistrements += arr.length;
  }

  const now = new Date();
  const payload = JSON.stringify(
    {
      format: 'expert-digital-backup',
      version: 1,
      type: options.type,
      exportedAt: now.toISOString(),
      tablesStats,
      data,
    },
    null,
    2,
  );

  const tailleOctets = Buffer.byteLength(payload, 'utf8');
  const checksumSha256 = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
  const labelDate = now.toISOString().slice(0, 16).replace('T', ' ');
  const nom =
    options.nom?.trim() ||
    (options.type === 'automatique'
      ? `Sauvegarde automatique — ${labelDate}`
      : `Sauvegarde manuelle — ${labelDate}`);

  const [created] = await db
    .insert(sauvegardes)
    .values({
      nom,
      type: options.type,
      statut: 'Réussie',
      tailleOctets,
      checksumSha256,
      nbEnregistrements,
      tablesStats,
      contenuJson: payload,
      createdByUserId: options.createdByUserId ?? null,
    })
    .returning({
      id: sauvegardes.id,
      nom: sauvegardes.nom,
      type: sauvegardes.type,
      statut: sauvegardes.statut,
      tailleOctets: sauvegardes.tailleOctets,
      checksumSha256: sauvegardes.checksumSha256,
      nbEnregistrements: sauvegardes.nbEnregistrements,
      tablesStats: sauvegardes.tablesStats,
      createdByUserId: sauvegardes.createdByUserId,
      createdAt: sauvegardes.createdAt,
    });

  const cfg = await ensureSecuriteConfig();
  await db
    .update(securiteConfig)
    .set({ derniereSauvegardeAt: now, updatedAt: now })
    .where(eq(securiteConfig.id, cfg.id));

  // Enforce retention policy on automatic backups
  if (options.type === 'automatique') {
    const autoRows = await db
      .select({ id: sauvegardes.id })
      .from(sauvegardes)
      .where(eq(sauvegardes.type, 'automatique'))
      .orderBy(desc(sauvegardes.createdAt));
    const toRemove = autoRows.slice(Math.max(3, cfg.backupRetention));
    for (const old of toRemove) {
      await db.delete(sauvegardes).where(eq(sauvegardes.id, old.id));
    }
  }

  return created;
}

async function checkAndRunScheduledBackup(): Promise<void> {
  try {
    const cfg = await ensureSecuriteConfig();
    if (!cfg.backupAutoActif) return;
    const intervalMs = FREQUENCE_MS[cfg.backupFrequence] ?? FREQUENCE_MS.daily;
    const lastMs = cfg.derniereSauvegardeAt ? cfg.derniereSauvegardeAt.getTime() : 0;
    if (Date.now() - lastMs >= intervalMs) {
      const created = await createDatabaseBackup({ type: 'automatique', createdByUserId: null });
      await logActivity({
        clientNom: 'Base de données',
        action: `Sauvegarde automatique effectuée (${created.nbEnregistrements} enregistrements)`,
        typePrestation: 'Sécurité',
        statut: 'Réussie',
        userId: null,
      });
    }
  } catch (err) {
    console.error('Scheduled backup failed:', err);
  }
}

app.get('/api/security/overview', requireAuth, requireRoles('admin'), async (_req, res) => {
  try {
    const [cfg, userRows, backupRows] = await Promise.all([
      ensureSecuriteConfig(),
      db
        .select({
          id: users.id,
          displayName: users.displayName,
          role: users.role,
          isActive: users.isActive,
        })
        .from(users),
      db
        .select({
          id: sauvegardes.id,
          nom: sauvegardes.nom,
          type: sauvegardes.type,
          statut: sauvegardes.statut,
          tailleOctets: sauvegardes.tailleOctets,
          checksumSha256: sauvegardes.checksumSha256,
          nbEnregistrements: sauvegardes.nbEnregistrements,
          tablesStats: sauvegardes.tablesStats,
          createdByUserId: sauvegardes.createdByUserId,
          createdAt: sauvegardes.createdAt,
        })
        .from(sauvegardes)
        .orderBy(desc(sauvegardes.createdAt)),
    ]);

    const userMap = new Map(userRows.map((u) => [u.id, u.displayName]));
    const activeUsers = userRows.filter((u) => u.isActive !== false).length;
    const adminsCount = userRows.filter((u) => u.role === 'admin' && u.isActive !== false).length;
    const managersCount = userRows.filter((u) => u.role === 'gestionnaire' && u.isActive !== false).length;
    const employeesCount = userRows.filter((u) => u.role === 'collaborateur' && u.isActive !== false).length;

    const autoBackups = backupRows.filter((b) => b.type === 'automatique').length;
    const totalBackupBytes = backupRows.reduce((s, b) => s + Number(b.tailleOctets || 0), 0);
    const intervalMs = FREQUENCE_MS[cfg.backupFrequence] ?? FREQUENCE_MS.daily;
    const nextScheduledAt =
      cfg.backupAutoActif && cfg.derniereSauvegardeAt
        ? new Date(cfg.derniereSauvegardeAt.getTime() + intervalMs).toISOString()
        : null;

    res.json({
      config: {
        id: cfg.id,
        backupAutoActif: cfg.backupAutoActif,
        backupFrequence: cfg.backupFrequence,
        backupRetention: cfg.backupRetention,
        derniereSauvegardeAt: cfg.derniereSauvegardeAt ? cfg.derniereSauvegardeAt.toISOString() : null,
        updatedAt: cfg.updatedAt.toISOString(),
      },
      backups: backupRows.map((b) => ({
        id: b.id,
        nom: b.nom,
        type: b.type,
        statut: b.statut,
        tailleOctets: Number(b.tailleOctets || 0),
        checksumSha256: b.checksumSha256,
        nbEnregistrements: b.nbEnregistrements,
        tablesStats: b.tablesStats,
        createdByNom: b.createdByUserId ? userMap.get(b.createdByUserId) ?? 'Administrateur' : 'Système (auto)',
        createdAt: b.createdAt.toISOString(),
      })),
      stats: {
        totalUsers: userRows.length,
        activeUsers,
        inactiveUsers: userRows.length - activeUsers,
        adminsCount,
        managersCount,
        employeesCount,
        totalRoutes: 95,
        protectedRoutes: 94,
        totalBackups: backupRows.length,
        autoBackups,
        totalBackupBytes,
        lastBackupAt: cfg.derniereSauvegardeAt ? cfg.derniereSauvegardeAt.toISOString() : null,
        nextScheduledAt,
      },
      checks: [
        {
          id: 'auth',
          label: 'Authentification vérifiée côté serveur',
          description: 'Chaque requête protégée valide le jeton Firebase signé et bloque immédiatement les comptes désactivés.',
          status: 'active',
        },
        {
          id: 'rbac',
          label: 'Contrôle d’accès par rôle (RBAC)',
          description: 'Les permissions Administrateur, Manager et Employé sont vérifiées côté serveur sur chaque opération sensible.',
          status: 'active',
        },
        {
          id: 'validation',
          label: 'Validation stricte des données',
          description: 'Les formulaires, imports Excel/CSV et paramètres API sont validés par schémas typés avant tout enregistrement.',
          status: 'active',
        },
        {
          id: 'sql',
          label: 'Requêtes PostgreSQL paramétrées',
          description: 'Toutes les lectures et écritures passent par des requêtes paramétrées Drizzle ORM.',
          status: 'active',
        },
        {
          id: 'headers',
          label: 'En-têtes HTTP & limitation de débit',
          description: 'Protection anti-sniffing, politique référent stricte, suppression de X-Powered-By et quotas par minute sur les routes sensibles.',
          status: 'active',
        },
        {
          id: 'backups',
          label: 'Sauvegardes automatiques avec empreinte SHA-256',
          description: cfg.backupAutoActif
            ? `Planification active (${cfg.backupFrequence === 'hourly' ? 'horaire' : cfg.backupFrequence === 'weekly' ? 'hebdomadaire' : 'quotidienne'}), rétention de ${cfg.backupRetention} copies.`
            : 'Sauvegardes automatiques en pause — activez-les pour protéger vos données en continu.',
          status: cfg.backupAutoActif ? 'active' : 'warning',
        },
      ],
    });
  } catch (error) {
    console.error('Failed to load security overview:', error);
    res.status(500).json({ error: 'Erreur lors du chargement des paramètres de sécurité.' });
  }
});

app.put('/api/security/config', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const parsed = securiteConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const cfg = await ensureSecuriteConfig();
    const [updated] = await db
      .update(securiteConfig)
      .set({
        backupAutoActif: parsed.data.backupAutoActif,
        backupFrequence: parsed.data.backupFrequence,
        backupRetention: parsed.data.backupRetention,
        updatedAt: new Date(),
      })
      .where(eq(securiteConfig.id, cfg.id))
      .returning();

    await logActivity({
      clientNom: 'Sécurité',
      action: `Configuration des sauvegardes automatiques mise à jour (${updated.backupAutoActif ? `active · ${updated.backupFrequence} · rétention ${updated.backupRetention}` : 'désactivée'})`,
      typePrestation: 'Sécurité',
      statut: 'Appliqué',
      userId: req.appUser?.id,
    });

    res.json({
      config: {
        id: updated.id,
        backupAutoActif: updated.backupAutoActif,
        backupFrequence: updated.backupFrequence,
        backupRetention: updated.backupRetention,
        derniereSauvegardeAt: updated.derniereSauvegardeAt ? updated.derniereSauvegardeAt.toISOString() : null,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('Failed to update security config:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour la configuration.' });
  }
});

app.post('/api/backups', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const parsed = backupCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues);
    return;
  }
  try {
    const created = await createDatabaseBackup({
      type: 'manuelle',
      nom: parsed.data.nom,
      createdByUserId: req.appUser?.id ?? null,
    });

    await logActivity({
      clientNom: 'Base de données',
      action: `Sauvegarde manuelle créée : ${created.nom} (${created.nbEnregistrements} enregistrements)`,
      typePrestation: 'Sécurité',
      statut: 'Réussie',
      userId: req.appUser?.id,
    });

    res.status(201).json({
      backup: {
        id: created.id,
        nom: created.nom,
        type: created.type,
        statut: created.statut,
        tailleOctets: Number(created.tailleOctets || 0),
        checksumSha256: created.checksumSha256,
        nbEnregistrements: created.nbEnregistrements,
        tablesStats: created.tablesStats,
        createdByNom: req.appUser?.displayName ?? 'Administrateur',
        createdAt: created.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('Failed to create manual backup:', error);
    res.status(500).json({ error: 'Impossible de créer la sauvegarde.' });
  }
});

app.get('/api/backups/:id/download', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant sauvegarde invalide.' });
    return;
  }
  try {
    const [b] = await db.select().from(sauvegardes).where(eq(sauvegardes.id, id)).limit(1);
    if (!b) {
      res.status(404).json({ error: 'Sauvegarde introuvable.' });
      return;
    }
    const safeName = `backup-expert-digital-${b.id}-${b.createdAt.toISOString().slice(0, 10)}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Backup-SHA256', b.checksumSha256);

    await logActivity({
      clientNom: 'Base de données',
      action: `Téléchargement de la sauvegarde #${b.id} (${b.nom})`,
      typePrestation: 'Sécurité',
      statut: 'Exporté',
      userId: req.appUser?.id,
    });

    res.send(b.contenuJson);
  } catch (error) {
    console.error('Failed to download backup:', error);
    res.status(500).json({ error: 'Impossible de télécharger la sauvegarde.' });
  }
});

app.post('/api/backups/:id/verify', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant sauvegarde invalide.' });
    return;
  }
  try {
    const [b] = await db.select().from(sauvegardes).where(eq(sauvegardes.id, id)).limit(1);
    if (!b) {
      res.status(404).json({ error: 'Sauvegarde introuvable.' });
      return;
    }
    const computed = crypto.createHash('sha256').update(b.contenuJson, 'utf8').digest('hex');
    const expectedBuf = Buffer.from(b.checksumSha256, 'utf8');
    const computedBuf = Buffer.from(computed, 'utf8');
    const valid =
      expectedBuf.length === computedBuf.length && crypto.timingSafeEqual(expectedBuf, computedBuf);

    res.json({ valid, checksum: computed, expected: b.checksumSha256 });
  } catch (error) {
    console.error('Failed to verify backup:', error);
    res.status(500).json({ error: 'Impossible de vérifier l’intégrité.' });
  }
});

app.delete('/api/backups/:id', requireAuth, requireRoles('admin'), async (req: AuthRequest, res: Response) => {
  const id = parseIdParam(String(req.params.id));
  if (!id) {
    res.status(400).json({ error: 'Identifiant sauvegarde invalide.' });
    return;
  }
  try {
    const [deleted] = await db
      .delete(sauvegardes)
      .where(eq(sauvegardes.id, id))
      .returning({ id: sauvegardes.id, nom: sauvegardes.nom });
    if (!deleted) {
      res.status(404).json({ error: 'Sauvegarde introuvable.' });
      return;
    }

    await logActivity({
      clientNom: 'Base de données',
      action: `Suppression de la sauvegarde #${deleted.id} (${deleted.nom})`,
      typePrestation: 'Sécurité',
      statut: 'Supprimé',
      userId: req.appUser?.id,
    });

    res.json({ deletedId: deleted.id });
  } catch (error) {
    console.error('Failed to delete backup:', error);
    res.status(500).json({ error: 'Impossible de supprimer la sauvegarde.' });
  }
});

// JSON error handler for API routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Route API introuvable.' });
});

app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  if (req.path.startsWith('/api')) {
    res.status(500).json({ error: 'Erreur interne du serveur.' });
    return;
  }
  res.status(500).send('Erreur interne du serveur.');
});

// ==========================================
// VITE DEV / STATIC PROD SERVING
// ==========================================

async function startServer() {
  const PORT = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EXPERT DIGITAL server running on http://0.0.0.0:${PORT}`);
    // Run automatic backup scheduler (initial check 10s after boot, then every 15 minutes)
    windowFreeDelay(() => void checkAndRunScheduledBackup(), 10_000);
    setInterval(() => void checkAndRunScheduledBackup(), 15 * 60 * 1000).unref();
  });
}

function windowFreeDelay(fn: () => void, ms: number) {
  setTimeout(fn, ms).unref();
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
