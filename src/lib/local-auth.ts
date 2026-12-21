import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { userSessions, users } from '../db/schema.ts';

export interface LocalSessionPayload {
  uid: string;
  email: string;
  name: string;
  jti: string;
  tv: number;
  exp: number;
}

export const SESSION_COOKIE_NAME = 'c360_session';
const TOKEN_PREFIX = 'local.';
const DEFAULT_TTL_SECONDS = 60 * 60 * 12; // 12 horas

// Si no se define SESSION_SECRET en entorno, se genera uno efímero en memoria por proceso
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const configured = process.env['SESSION_SECRET']?.trim();
  if (configured && configured.length >= 16 && !configured.startsWith('CHANGE_ME')) {
    return configured;
  }
  return EPHEMERAL_SECRET;
}

/**
 * Hashea la contraseña con scrypt y salt criptográfico único de 16 bytes.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verifica una contraseña contra el hash almacenado usando comparación en tiempo constante.
 */
export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) return false;

  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Firma un token de sesión local (HMAC-SHA256) con identificador único (jti) y versión revocable (tv).
 */
export function signLocalSessionToken(
  user: { uid: string; email: string; name: string; tokenVersion?: number },
  ttlSeconds = DEFAULT_TTL_SECONDS,
): { token: string; jti: string; expiresAt: Date } {
  const jti = crypto.randomUUID();
  const expSeconds = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload: LocalSessionPayload = {
    uid: user.uid,
    email: user.email,
    name: user.name,
    jti,
    tv: user.tokenVersion ?? 1,
    exp: expSeconds,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');

  return {
    token: `${TOKEN_PREFIX}${payloadB64}.${signature}`,
    jti,
    expiresAt: new Date(expSeconds * 1000),
  };
}

/**
 * Verifica firma HMAC y expiración del token local.
 */
export function verifyLocalSessionToken(token: string): {
  uid: string;
  email: string;
  name: string;
  jti: string;
  tokenVersion: number;
  provider: 'local';
} {
  if (!token.startsWith(TOKEN_PREFIX)) {
    throw new Error('Formato de token de sesión inválido.');
  }

  const body = token.slice(TOKEN_PREFIX.length);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) {
    throw new Error('Token de sesión malformado.');
  }

  const payloadB64 = body.slice(0, dotIdx);
  const signatureB64 = body.slice(dotIdx + 1);
  if (!payloadB64 || !signatureB64) {
    throw new Error('Firma de sesión ausente.');
  }

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest();
  const actualSig = Buffer.from(signatureB64, 'base64url');

  if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
    throw new Error('Sesión inválida o alterada. Inicia sesión nuevamente.');
  }

  let parsed: LocalSessionPayload;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as LocalSessionPayload;
  } catch {
    throw new Error('Contenido de sesión ilegible.');
  }

  if (!parsed.uid || !parsed.email || typeof parsed.exp !== 'number') {
    throw new Error('Datos de sesión incompletos.');
  }

  if (parsed.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('Tu sesión ha expirado. Vuelve a iniciar sesión.');
  }

  return {
    uid: parsed.uid,
    email: parsed.email,
    name: parsed.name || '',
    jti: parsed.jti || '',
    tokenVersion: typeof parsed.tv === 'number' ? parsed.tv : 1,
    provider: 'local',
  };
}

/**
 * Registra la sesión revocable en base de datos y emite la cookie HttpOnly.
 */
export async function createPersistedSession(params: {
  userId: number;
  uid: string;
  email: string;
  name: string;
  tokenVersion: number;
  req: Request;
  res: Response;
}): Promise<{ token: string; jti: string; expiresAt: Date }> {
  const signed = signLocalSessionToken({
    uid: params.uid,
    email: params.email,
    name: params.name,
    tokenVersion: params.tokenVersion,
  });

  const userAgent = String(params.req.headers['user-agent'] || '').slice(0, 260) || null;
  const ipAddress = (params.req.ip || '').slice(0, 80) || null;

  await db.insert(userSessions).values({
    jti: signed.jti,
    userId: params.userId,
    tokenHash: hashSessionToken(signed.token),
    userAgent,
    ipAddress,
    expiresAt: signed.expiresAt,
  });

  setSessionCookie(params.req, params.res, signed.token, signed.expiresAt);
  return signed;
}

/**
 * Valida que el token local no haya sido revocado individualmente ni por incremento de tokenVersion.
 */
export async function verifyPersistedSession(token: string): Promise<{
  uid: string;
  email: string;
  name: string;
  jti: string;
  tokenVersion: number;
  provider: 'local';
}> {
  const verified = verifyLocalSessionToken(token);

  const [userRow] = await db
    .select({ id: users.id, tokenVersion: users.tokenVersion })
    .from(users)
    .where(eq(users.uid, verified.uid))
    .limit(1);

  if (!userRow) {
    throw new Error('La cuenta asociada a esta sesión ya no existe.');
  }

  if (userRow.tokenVersion !== verified.tokenVersion) {
    throw new Error('Tu sesión fue revocada por seguridad. Vuelve a iniciar sesión.');
  }

  if (verified.jti) {
    const [sessionRow] = await db
      .select({
        id: userSessions.id,
        tokenHash: userSessions.tokenHash,
        revokedAt: userSessions.revokedAt,
        expiresAt: userSessions.expiresAt,
      })
      .from(userSessions)
      .where(and(eq(userSessions.jti, verified.jti), eq(userSessions.userId, userRow.id)))
      .limit(1);

    if (!sessionRow || sessionRow.revokedAt || sessionRow.expiresAt.getTime() < Date.now()) {
      throw new Error('Tu sesión fue cerrada o ha expirado. Vuelve a iniciar sesión.');
    }

    const expectedHash = Buffer.from(sessionRow.tokenHash, 'hex');
    const actualHash = Buffer.from(hashSessionToken(token), 'hex');
    if (expectedHash.length !== actualHash.length || !crypto.timingSafeEqual(expectedHash, actualHash)) {
      throw new Error('Sesión inválida.');
    }
  }

  return verified;
}

export async function revokeSessionByJti(jti: string): Promise<void> {
  if (!jti) return;
  await db
    .update(userSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(userSessions.jti, jti), isNull(userSessions.revokedAt)));
}

export async function revokeAllUserSessions(userId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [u] = await tx
      .select({ tokenVersion: users.tokenVersion })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (u) {
      await tx
        .update(users)
        .set({ tokenVersion: u.tokenVersion + 1, updatedAt: new Date() })
        .where(eq(users.id, userId));
    }

    await tx
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));
  });
}

function isRequestHttps(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0]?.trim().toLowerCase();
  return req.secure || proto === 'https';
}

export function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  expiresAt: Date,
): void {
  const https = isRequestHttps(req);
  const maxAgeSeconds = Math.max(60, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isRequestHttps(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function extractCookieToken(req: Request): string | null {
  const rawHeader = req.headers.cookie;
  if (!rawHeader) return null;
  const pairs = rawHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const value = pair.slice(eqIdx + 1).trim();
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}