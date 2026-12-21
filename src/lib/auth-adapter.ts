import { adminAuth } from './firebase-admin.ts';
import { verifyLocalSessionToken } from './local-auth.ts';

export interface VerifiedIdentity {
  uid: string;
  email: string;
  name: string;
  provider: 'firebase' | 'local' | 'oidc';
}

export interface AuthAdapter {
  verifyBearerToken(token: string): Promise<VerifiedIdentity>;
}

/**
 * Adaptador dual de autenticación:
 * 1. Tokens nativos de PostgreSQL (`local.<payload>.<hmac>`) para despliegues locales,
 *    Docker o institucionales sin dependencia de claves externas.
 * 2. Tokens de Firebase Auth cuando el entorno cloud dispone de configuración válida.
 */
class HybridAuthAdapter implements AuthAdapter {
  async verifyBearerToken(token: string): Promise<VerifiedIdentity> {
    if (token.startsWith('local.')) {
      return verifyLocalSessionToken(token);
    }

    if (!adminAuth) {
      throw new Error(
        'El acceso con Google SSO no está configurado en este servidor. Inicia sesión con tu correo y contraseña.',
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