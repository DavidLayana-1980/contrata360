import { GoogleGenAI } from '@google/genai';

export const PLIEGO_COPILOT_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;

export class GeminiConfigurationError extends Error {
  readonly code = 'GEMINI_API_KEY_MISSING';
  constructor(message: string) {
    super(message);
    this.name = 'GeminiConfigurationError';
  }
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

/**
 * Cliente compartido server-side de @google/genai.
 * Nunca se expone al navegador; utiliza GEMINI_API_KEY del entorno del servidor.
 */
export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiConfigurationError(
      'No se encontró la clave GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets para activar la extracción estructurada de pliegos con IA.',
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}