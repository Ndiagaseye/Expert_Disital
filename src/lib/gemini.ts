import { GoogleGenAI } from '@google/genai';

const GEMINI_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new GeminiConfigError(
      'Le service IA n’est pas encore configuré. Vérifiez la clé dans Settings > Secrets.',
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export class GeminiConfigError extends Error {
  public readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'GeminiConfigError';
  }
}

export interface ChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface GenerateAnalysisParams {
  systemInstruction: string;
  history: ChatHistoryItem[];
  userMessage: string;
  mode: 'rapide' | 'approfondie';
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  if (status === 429 || status === 503 || status === 502 || status === 504) return true;
  return /ETIMEDOUT|ECONNRESET|ENOTFOUND|network|temporarily unavailable|503|502/i.test(msg);
}

export function mapGeminiError(err: unknown): { status: number; message: string } {
  if (err instanceof GeminiConfigError) {
    return { status: err.statusCode, message: err.message };
  }
  const rawMessage = err instanceof Error ? err.message : String(err);
  const status = Number((err as { status?: number })?.status ?? 0);

  if (
    status === 403 ||
    /PERMISSION_DENIED|API_KEY_INVALID|invalid api key|api key not valid/i.test(rawMessage)
  ) {
    return {
      status: 403,
      message:
        'La clé API Gemini est invalide ou n’a pas les autorisations nécessaires. Vérifiez-la dans Settings > Secrets.',
    };
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return {
      status: 429,
      message:
        'Le quota de requêtes IA est momentanément atteint. Réessayez dans quelques instants ou vérifiez votre clé dans Settings > Secrets.',
    };
  }

  if (status === 404 || /NOT_FOUND|model.*not found/i.test(rawMessage)) {
    return {
      status: 502,
      message: 'Le modèle IA demandé est temporairement indisponible. Réessayez plus tard.',
    };
  }

  return {
    status: 502,
    message: 'L’assistant IA est momentanément indisponible. Veuillez réessayer.',
  };
}

export async function generateBusinessAnalysis({
  systemInstruction,
  history,
  userMessage,
  mode,
}: GenerateAnalysisParams): Promise<string> {
  const ai = getGeminiClient();

  // Build stateless multi-turn input steps (keeps store: false so end-user data isn't retained)
  const trimmedHistory = history.slice(-12);
  const inputSteps = [
    ...trimmedHistory.map((m) =>
      m.role === 'user'
        ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: m.content }] }
        : { type: 'model_output' as const, content: [{ type: 'text' as const, text: m.content }] },
    ),
    { type: 'user_input' as const, content: [{ type: 'text' as const, text: userMessage }] },
  ];

  const thinkingLevel = mode === 'approfondie' ? 'medium' : 'low';

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        input: inputSteps.length === 1 ? userMessage : inputSteps,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: thinkingLevel },
        store: false,
      });

      const text = interaction.output_text?.trim();
      if (!text) {
        throw new Error('Réponse vide retournée par le modèle IA.');
      }
      return text;
    } catch (error) {
      lastError = error;
      if (attempt === 0 && isRetryableError(error)) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw error;
    }
  }

  throw lastError ?? new Error('Erreur inconnue lors de la génération IA.');
}

export interface GenerateStructuredParams {
  systemInstruction: string;
  prompt: string;
  schema: Record<string, unknown>;
}

export async function generateStructuredMarketingJson<T = Record<string, unknown>>({
  systemInstruction,
  prompt,
  schema,
}: GenerateStructuredParams): Promise<T> {
  const ai = getGeminiClient();

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: schema as never,
        },
        store: false,
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        throw new Error('Réponse vide retournée par le modèle IA.');
      }
      // Clean optional markdown code fence just in case
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
      return JSON.parse(cleaned) as T;
    } catch (error) {
      lastError = error;
      if (attempt === 0 && isRetryableError(error)) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw error;
    }
  }

  throw lastError ?? new Error('Erreur lors de la génération structurée IA.');
}

