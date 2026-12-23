import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

export const config = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',
  instanceId: process.env.INSTANCE_ID || `api-${process.pid}`,
  nodeEnv: process.env.NODE_ENV || 'development',

  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-live-dev-secret-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',

  admin: {
    email: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
    password: process.env.ADMIN_PASSWORD || 'Admin@12345',
    name: process.env.ADMIN_NAME || 'Match Admin',
  },

  dbPath: process.env.DB_PATH
    ? path.resolve(rootDir, process.env.DB_PATH)
    : path.join(rootDir, 'data', 'krikbuzz.db'),

  redisUrl: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  disableRedis: process.env.DISABLE_REDIS === 'true',

  simulator: {
    enabled: process.env.SIMULATOR_ENABLED !== 'false',
    intervalMs: Math.max(500, Number(process.env.SIMULATOR_INTERVAL_MS || 2500)),
    overs: Math.max(2, Number(process.env.SIMULATOR_OVERS || 5)),
  },

  llm: {
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct:free',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  },

  chat: {
    rateLimitCount: 5,
    rateLimitWindowMs: 10_000,
    maxLength: 400,
  },

  corsOrigin: process.env.CORS_ORIGIN || '*',
  frontendDistDir: path.resolve(rootDir, '..', 'frontend', 'dist'),
};

export function getActiveLlmProvider() {
  if (config.llm.geminiApiKey) return { name: 'gemini', model: config.llm.geminiModel };
  if (config.llm.groqApiKey) return { name: 'groq', model: config.llm.groqModel };
  if (config.llm.openrouterApiKey) return { name: 'openrouter', model: config.llm.openrouterModel };
  if (config.llm.openaiApiKey) return { name: 'openai', model: config.llm.openaiModel };
  return { name: 'grounded-local', model: 'deterministic-v1' };
}
