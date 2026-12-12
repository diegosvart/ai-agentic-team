import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config } from './contracts';

/** Raiz del repo (ai-agentic-team): server/src -> ../../.. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** VAULT_DIR absoluta, o relativa a la raiz del repo. Por defecto <repo>/vault. */
export function resolveVaultDir(value: string | undefined): string {
  const v = value?.trim();
  if (!v) return resolve(REPO_ROOT, 'vault');
  return isAbsolute(v) ? v : resolve(REPO_ROOT, v);
}

/** VAULT_OWNER en minusculas (p. ej. tu nombre). Si falta o no es valido, el rol neutro 'dueno'. */
export function ownerId(value: string | undefined): string {
  const v = value?.trim().toLowerCase() ?? '';
  return /^[a-z][a-z0-9-]{0,40}$/.test(v) && v !== 'agente' ? v : 'dueno';
}

/** VAULT_TZ si es una zona IANA valida; si no, America/Santiago con un aviso, para no botar el servidor. */
export function vaultTimeZone(value: string | undefined, warn: (msg: string) => void = console.warn): string {
  const fallback = 'America/Santiago';
  const v = value?.trim();
  if (!v) return fallback;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v });
    return v;
  } catch {
    warn(`VAULT_TZ «${v}» no es una zona horaria válida; se usa ${fallback}.`);
    return fallback;
  }
}

function positiveOrNull(value: string | undefined): number | null {
  const n = Number.parseFloat(value ?? '');
  return Number.isFinite(n) && n > 0 ? n : null;
}

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function str(value: string | undefined, fallback: string): string {
  const v = value?.trim();
  return v ? v : fallback;
}

/** El frontend en desarrollo (Vite). En produccion el servidor sirve la web desde su mismo origen. */
export const DEFAULT_CORS_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const hasKey = Boolean(env.ANTHROPIC_API_KEY?.trim());
  const forcedMock = env.LLM_MODE?.trim().toLowerCase() === 'mock';
  return {
    port: int(env.PORT, 8787),
    dbPath: str(env.DB_PATH, './data/agentic-office.db'),
    llmMode: hasKey && !forcedMock ? 'live' : 'mock',
    models: {
      opus: str(env.MODEL_OPUS, 'claude-opus-5-5'),
      sonnet: str(env.MODEL_SONNET, 'claude-sonnet-5-5'),
    },
    mockStepDelayMs: int(env.MOCK_STEP_DELAY_MS, 900),
    corsOrigins: str(env.CORS_ORIGINS, DEFAULT_CORS_ORIGINS)
      .split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean),
    vaultDir: resolveVaultDir(env.VAULT_DIR),
    vaultTz: vaultTimeZone(env.VAULT_TZ),
    vaultOwner: ownerId(env.VAULT_OWNER),
    sinNoticiasHoras: positiveOrNull(env.VAULT_SIN_NOTICIAS_HORAS),
    vaultAllowRemote: env.VAULT_ALLOW_REMOTE?.trim() === '1',
  };
}
