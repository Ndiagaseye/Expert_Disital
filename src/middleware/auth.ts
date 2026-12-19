import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

export type AppRole = 'admin' | 'gestionnaire' | 'collaborateur';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  role: AppRole;
  telephone: string | null;
  poste: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  appUser?: DbUser;
}

const INITIAL_ADMIN_EMAIL = (process.env['INITIAL_ADMIN_EMAIL'] ?? '').trim().toLowerCase();

function mapUserRow(u: typeof users.$inferSelect): DbUser {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoUrl: u.photoUrl,
    role: (u.role as AppRole) || 'collaborateur',
    telephone: u.telephone ?? null,
    poste: u.poste ?? null,
    isActive: u.isActive ?? true,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
  };
}

export async function syncFirebaseUser(decoded: DecodedIdToken): Promise<DbUser> {
  const email = (decoded.email ?? '').trim().toLowerCase();
  const displayName = decoded.name?.trim() || email.split('@')[0] || 'Utilisateur';
  const photoUrl = decoded.picture ?? null;
  const now = new Date();

  try {
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    if (existing.length > 0) {
      const updated = await db
        .update(users)
        .set({
          email: email || existing[0].email,
          photoUrl: existing[0].photoUrl || photoUrl,
          lastLoginAt: now,
          updatedAt: now,
        })
        .where(eq(users.uid, decoded.uid))
        .returning();

      return mapUserRow(updated[0]);
    }

    // Bind pre-invited account by email (preserving admin-assigned role & isActive status)
    if (email) {
      const invited = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (invited.length > 0 && invited[0].uid.startsWith('invited:')) {
        const bound = await db
          .update(users)
          .set({
            uid: decoded.uid,
            displayName: invited[0].displayName || displayName,
            photoUrl: invited[0].photoUrl || photoUrl,
            lastLoginAt: now,
            updatedAt: now,
          })
          .where(eq(users.id, invited[0].id))
          .returning();

        return mapUserRow(bound[0]);
      }
    }

    // Determine initial role: first account ever or matching INITIAL_ADMIN_EMAIL becomes admin
    const allUsers = await db.select({ id: users.id }).from(users).limit(1);
    const assignedRole: AppRole =
      allUsers.length === 0 || (INITIAL_ADMIN_EMAIL && email === INITIAL_ADMIN_EMAIL)
        ? 'admin'
        : 'collaborateur';

    const inserted = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        email,
        displayName,
        photoUrl,
        role: assignedRole,
        isActive: true,
        lastLoginAt: now,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, lastLoginAt: now, updatedAt: now },
      })
      .returning();

    return mapUserRow(inserted[0]);
  } catch (error) {
    console.error('Database user sync failed:', error);
    throw new Error('Erreur lors de la synchronisation du compte utilisateur.', { cause: error });
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Jeton d’authentification manquant.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.appUser = await syncFirebaseUser(decoded);
  } catch (error) {
    console.error('Token verification failed:', error);
    res.status(401).json({ error: 'Session invalide ou expirée. Veuillez vous reconnecter.' });
    return;
  }

  if (req.appUser.isActive === false) {
    res.status(403).json({
      error: 'Votre compte a été désactivé. Contactez un administrateur.',
    });
    return;
  }

  next();
};

export const requireRoles = (...allowed: AppRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const role = req.appUser?.role;
    if (!role || !allowed.includes(role)) {
      res.status(403).json({
        error: 'Accès refusé : vous ne disposez pas des permissions nécessaires.',
      });
      return;
    }
    next();
  };
};
