import { adminAuth } from './firebase-admin.ts';

export interface VerifiedIdentity {
  uid: string;
  email: string;
  name: string;
  provider: 'firebase' | 'oidc';
}

export interface AuthAdapter {
  verifyBearerToken(token: string): Promise<VerifiedIdentity>;
}

class FirebaseAuthAdapter implements AuthAdapter {
  async verifyBearerToken(token: string): Promise<VerifiedIdentity> {
    const decoded = await adminAuth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email ?? '',
      name: typeof decoded.name === 'string' ? decoded.name : '',
      provider: 'firebase',
    };
  }
}

export const authAdapter: AuthAdapter = new FirebaseAuthAdapter();