import { adminAuth } from './firebase-admin.ts';
import { verifyPersistedSession } from './local-auth.ts';

export interface VerifiedIdentity {
  uid: string;
  email: string;
  name: string;
  jti?: string;
  provider: 'firebase' | 'local' | 'oidc';
}

export interface AuthAdapter {
  verifyBearerToken(token: string): Promise<VerifiedIdentity>;
}

/**
 * Adaptador dual de autenticación:
 * 1. Tokens nativos revocables (`local.<payload>.<hmac>`) verificados contra la tabla `user_sessions`.
 * 2. Tokens de acceso federado (Google SSO) cuando el entorno dispone de configuración válida.
 */
class HybridAuthAdapter implements AuthAdapter {
  async verifyBearerToken(token: string): Promise<VerifiedIdentity> {
    if (token.startsWith('local.')) {
      const verified = await verifyPersistedSession(token);
      return {
        uid: verified.uid,
        email: verified.email,
        name: verified.name,
        jti: verified.jti,
        provider: 'local',
      };
    }

    if (!adminAuth) {
      throw new Error(
        'El acceso con Google no está configurado en este entorno. Inicia sesión con tu correo y contraseña.',
      );
    }

    const decoded = await adminAuth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email ?? '',
      name: typeof decoded.name === 'string' ? decoded.name : '',
      provider: 'firebase',
    };
  }
}

export const authAdapter: AuthAdapter = new HybridAuthAdapter();