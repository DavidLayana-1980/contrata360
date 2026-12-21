import crypto from 'node:crypto';

export interface LocalSessionPayload {
  uid: string;
  email: string;
  name: string;
  exp: number;
}

const TOKEN_PREFIX = 'local.';
const DEFAULT_TTL_SECONDS = 60 * 60 * 12; // 12 horas

// Si no se define SESSION_SECRET en entorno, se genera uno efímero en memoria por proceso
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const configured = process.env['SESSION_SECRET']?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SECRET;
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

/**
 * Firma un token Bearer local (HMAC-SHA256) para sesiones autenticadas contra PostgreSQL.
 */
export function signLocalSessionToken(
  user: { uid: string; email: string; name: string },
  ttlSeconds = DEFAULT_TTL_SECONDS,
): string {
  const payload: LocalSessionPayload = {
    uid: user.uid,
    email: user.email,
    name: user.name,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');

  return `${TOKEN_PREFIX}${payloadB64}.${signature}`;
}

/**
 * Verifica integridad y expiración del token Bearer local.
 */
export function verifyLocalSessionToken(token: string): {
  uid: string;
  email: string;
  name: string;
  provider: 'local';
} {
  if (!token.startsWith(TOKEN_PREFIX)) {
    throw new Error('Formato de token local inválido.');
  }

  const body = token.slice(TOKEN_PREFIX.length);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) {
    throw new Error('Token local malformado.');
  }

  const payloadB64 = body.slice(0, dotIdx);
  const signatureB64 = body.slice(dotIdx + 1);
  if (!payloadB64 || !signatureB64) {
    throw new Error('Firma de token ausente.');
  }

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest();
  const actualSig = Buffer.from(signatureB64, 'base64url');

  if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
    throw new Error('Sesión local inválida o alterada. Inicia sesión nuevamente.');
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
    provider: 'local',
  };
}