import type { NextFunction, Request, Response } from 'express';
import { authAdapter, type VerifiedIdentity } from '../lib/auth-adapter.ts';
import { extractCookieToken } from '../lib/local-auth.ts';

export interface AuthRequest extends Request {
  user?: VerifiedIdentity;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  let token: string | null = null;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim() || null;
  }

  if (!token) {
    token = extractCookieToken(req);
  }

  if (!token) {
    res.status(401).json({ error: 'No autorizado: inicia sesión para continuar.' });
    return;
  }

  try {
    req.user = await authAdapter.verifyBearerToken(token);
    next();
    return;
  } catch (error) {
    console.error('Error verifying session token:', error);
    res.status(401).json({ error: 'No autorizado: tu sesión es inválida o ha expirado.' });
    return;
  }
};