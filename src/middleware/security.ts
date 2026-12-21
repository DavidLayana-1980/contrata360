import type { NextFunction, Request, Response } from 'express';
import { extractCookieToken } from '../lib/local-auth.ts';

// ============================================================================
// 1. CABECERAS DE SEGURIDAD GLOBALES
// ============================================================================

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0]?.trim().toLowerCase();
  if (req.secure || proto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // En producción restringimos orígenes de recursos sin romper estilos Tailwind ni embeds autorizados
  if (process.env['NODE_ENV'] === 'production') {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; object-src 'none'; base-uri 'self'",
    );
  }

  next();
}

// ============================================================================
// 2. POLÍTICA CORS EXPLÍCITA (SIN WILDCARD CON CREDENCIALES)
// ============================================================================

function parseAllowedOrigins(): Set<string> {
  const raw = process.env['CORS_ALLOWED_ORIGINS'] || process.env['APP_URL'] || '';
  const origins = raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return new Set(origins);
}

function isOriginAllowedForRequest(origin: string, req: Request): boolean {
  const normalized = origin.trim().replace(/\/+$/, '');
  const allowlist = parseAllowedOrigins();
  if (allowlist.has(normalized)) return true;

  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();

  if (!hostHeader) return false;
  try {
    const parsed = new URL(normalized);
    return parsed.host.toLowerCase() === hostHeader;
  } catch {
    return false;
  }
}

export function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin) {
    if (isOriginAllowedForRequest(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With',
      );
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else if (req.method === 'OPTIONS') {
      res.status(403).json({ error: 'Origen no permitido por la política CORS.' });
      return;
    }
  }
  next();
}

// ============================================================================
// 3. PROTECCIÓN CSRF PARA PETICIONES CON COOKIE HttpOnly
// ============================================================================

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfOriginGuard(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  // Solo aplica si la solicitud viene autenticada por cookie sin cabecera Bearer explícita
  const hasCookie = Boolean(extractCookieToken(req));
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (!hasCookie || hasBearer) {
    next();
    return;
  }

  const originHeader = req.headers.origin;
  if (originHeader && isOriginAllowedForRequest(originHeader, req)) {
    next();
    return;
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (isOriginAllowedForRequest(refOrigin, req)) {
        next();
        return;
      }
    } catch {
      // Referer malformado; se evalúa cabecera personalizada
    }
  }

  if (req.headers['x-requested-with'] === 'Contrata360-SPA') {
    next();
    return;
  }

  res.status(403).json({
    error: 'Solicitud bloqueada por protección contra falsificación de origen (CSRF).',
  });
}

// ============================================================================
// 4. RATE LIMITING POR VENTANA DESLIZANTE (AUTH, SRI LOOKUP Y API GENERAL)
// ============================================================================

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  errorMessage: string;
}) {
  const buckets = new Map<string, RateLimitBucket>();

  // Limpieza periódica ligera para evitar crecimiento en memoria
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [k, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(k);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  cleanupInterval.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp =
      String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
        .split(',')[0]
        ?.trim() || 'unknown';
    const key = `${options.keyPrefix}:${clientIp}`;
    const now = Date.now();

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.maxRequests) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: options.errorMessage,
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };
}

export const authRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutos
  maxRequests: 25,
  keyPrefix: 'auth',
  errorMessage: 'Demasiados intentos de acceso. Espera unos minutos antes de volver a intentarlo.',
});

export const sriLookupRateLimit = createRateLimiter({
  windowMs: 5 * 60 * 1000, // 5 minutos
  maxRequests: 35,
  keyPrefix: 'sri-lookup',
  errorMessage:
    'Has superado el límite temporal de consultas de verificación. Intenta nuevamente en unos minutos.',
});

export const apiRateLimit = createRateLimiter({
  windowMs: 60 * 1000, // 1 minuto
  maxRequests: 240,
  keyPrefix: 'api',
  errorMessage: 'Demasiadas solicitudes simultáneas. Por favor intenta en unos segundos.',
});