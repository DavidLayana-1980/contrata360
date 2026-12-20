import type { NextFunction, Request, Response } from 'express';
import { authAdapter, type VerifiedIdentity } from '../lib/auth-adapter.ts';

export interface AuthRequest extends Request {
  user?: VerifiedIdentity;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No autorizado: falta token de sesión.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'No autorizado: token vacío.' });
    return;
  }

  try {
    req.user = await authAdapter.verifyBearerToken(token);
    next();
    return;
  } catch (error) {
    console.error('Error verifying bearer token:', error);
    res.status(401).json({ error: 'No autorizado: token inválido o expirado.' });
    return;
  }
};