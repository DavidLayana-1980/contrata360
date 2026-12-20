import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { plans, subscriptions, users } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, fullName = '') {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        fullName,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          ...(fullName ? { fullName } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('No se pudo sincronizar el usuario en la base de datos.', { cause: error });
  }
}

export async function getUserWithSubscriptions(uid: string) {
  try {
    const [user] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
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