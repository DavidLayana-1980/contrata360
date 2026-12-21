import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { plans, subscriptions, users } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, fullName = '') {
  try {
    const normalizedEmail = email.trim().toLowerCase();

    const [byUid] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (byUid) {
      const [updated] = await db
        .update(users)
        .set({
          email: normalizedEmail || byUid.email,
          ...(fullName ? { fullName } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, byUid.id))
        .returning();
      return updated;
    }

    if (normalizedEmail) {
      const [byEmail] = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (byEmail) {
        // Si fue pre-registrado por un administrador (invited:*), vincula el uid real
        const shouldLinkUid = byEmail.uid.startsWith('invited:');
        const [updated] = await db
          .update(users)
          .set({
            ...(shouldLinkUid ? { uid } : {}),
            ...(fullName && !byEmail.fullName ? { fullName } : {}),
            updatedAt: new Date(),
          })
          .where(eq(users.id, byEmail.id))
          .returning();
        return updated;
      }
    }

    const [inserted] = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        fullName,
      })
      .returning();

    return inserted;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('No se pudo sincronizar el usuario en la base de datos.', { cause: error });
  }
}

export async function getUserWithSubscriptions(uid: string) {
  try {
    const [user] = await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        fullName: users.fullName,
        sercopCertNumber: users.sercopCertNumber,
        sercopCertExpiresAt: users.sercopCertExpiresAt,
        defaultMode: users.defaultMode,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (!user) return null;

    const userSubs = await db
      .select({
        id: subscriptions.id,
        status: subscriptions.status,
        creditBalance: subscriptions.creditBalance,
        planCode: plans.code,
        planName: plans.name,
        audience: plans.audience,
        entitlementsJson: plans.entitlementsJson,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(eq(subscriptions.ownerUserId, user.id));

    return {
      user,
      subscriptions: userSubs,
    };
  } catch (error) {
    console.error('Database user lookup failed:', error);
    throw new Error('No se pudo consultar el perfil del usuario.', { cause: error });
  }
}