import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { GoogleGenAI, Modality, ThinkingLevel, Type } from '@google/genai';
import type {
  AnySecretSlotId,
  BuiltInSecretSlotId,
  CustomApiFormat,
  CustomProviderRecord,
  CustomSecretSlotId,
  ModelProviderId,
  ProviderCapability,
  SecretSlotStatus,
} from '../src/shared/types.ts';

export { Modality };

export interface StructuredCallOptions<T> {
  provider: ModelProviderId;
  model: string;
  systemInstruction: string;
  prompt: string;
  responseSchema?: Record<string, unknown>;
  expectJson?: boolean;
  parse?: (raw: string) => T;
  signal?: AbortSignal;
}

export interface ModelInvocationResult<T = string> {
  data: T;
  rawText: string;
  provider: ModelProviderId;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
}

export const BUILTIN_SECRET_SLOTS: Array<{ envVar: BuiltInSecretSlotId; label: string }> = [
  { envVar: 'GEMINI_API_KEY', label: 'GEMINI_API_KEY (Google Gemini & Live Voice)' },
  { envVar: 'OPENAI_API_KEY', label: 'OPENAI_API_KEY (OpenAI GPT Models)' },
  { envVar: 'ANTHROPIC_API_KEY', label: 'ANTHROPIC_API_KEY (Anthropic Claude)' },
  { envVar: 'OLLAMA_BASE_URL', label: 'OLLAMA_BASE_URL (Ollama Server URL)' },
];

export const SECRET_SLOTS: Array<{ envVar: CustomSecretSlotId; label: string }> = [
  { envVar: 'CUSTOM_API_KEY', label: 'CUSTOM_API_KEY (Primary Custom Secret)' },
  { envVar: 'CUSTOM_API_KEY_1', label: 'CUSTOM_API_KEY_1 (Custom Slot 1)' },
  { envVar: 'CUSTOM_API_KEY_2', label: 'CUSTOM_API_KEY_2 (Custom Slot 2)' },
  { envVar: 'CUSTOM_API_KEY_3', label: 'CUSTOM_API_KEY_3 (Custom Slot 3)' },
  { envVar: 'OPENROUTER_API_KEY', label: 'OPENROUTER_API_KEY (OpenRouter)' },
  { envVar: 'GROQ_API_KEY', label: 'GROQ_API_KEY (Groq)' },
  { envVar: 'DEEPSEEK_API_KEY', label: 'DEEPSEEK_API_KEY (DeepSeek)' },
  { envVar: 'TOGETHER_API_KEY', label: 'TOGETHER_API_KEY (Together AI)' },
  { envVar: 'MISTRAL_API_KEY', label: 'MISTRAL_API_KEY (Mistral AI)' },
  { envVar: 'XAI_API_KEY', label: 'XAI_API_KEY (xAI Grok)' },
  { envVar: 'FIREWORKS_API_KEY', label: 'FIREWORKS_API_KEY (Fireworks AI)' },
  { envVar: 'PERPLEXITY_API_KEY', label: 'PERPLEXITY_API_KEY (Perplexity)' },
  { envVar: 'NONE', label: 'No Auth Header (Public / Authless HTTPS API)' },
];

const ALLOWED_SECRET_SLOT_SET = new Set<CustomSecretSlotId>(SECRET_SLOTS.map((s) => s.envVar));
const ALL_WRITABLE_SECRET_SLOTS = new Set<AnySecretSlotId>([
  ...BUILTIN_SECRET_SLOTS.map((s) => s.envVar),
  ...SECRET_SLOTS.filter((s) => s.envVar !== 'NONE').map((s) => s.envVar),
]);
const ALLOWED_AUTH_HEADERS = new Set<CustomProviderRecord['authHeaderName']>([
  'Authorization',
  'x-api-key',
  'api-key',
]);
const ALLOWED_FORMATS = new Set<CustomApiFormat>([
  'openai_compatible',
  'anthropic_compatible',
  'custom_json',
]);
const SAFE_MODEL_ID_RE = /^[a-zA-Z0-9._:/\-+@]{1,120}$/;

export const PROVIDER_CATALOG: Array<Omit<ProviderCapability, 'configured'>> = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    models: [
      {
        id: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen (Executive Reasoning)',
        inputPer1MUsd: 0.30,
        outputPer1MUsd: 2.50,
        tier: 'standard',
      },
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite (High-Throughput Specialist)',
        inputPer1MUsd: 0.075,
        outputPer1MUsd: 0.30,
        tier: 'fast',
      },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    models: [
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o Mini',
        inputPer1MUsd: 0.15,
        outputPer1MUsd: 0.60,
        tier: 'fast',
      },
      {
        id: 'gpt-4.1-mini',
        label: 'GPT-4.1 Mini',
        inputPer1MUsd: 0.40,
        outputPer1MUsd: 1.60,
        tier: 'standard',
      },
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    models: [
      {
        id: 'claude-3-5-haiku-latest',
        label: 'Claude 3.5 Haiku',
        inputPer1MUsd: 0.80,
        outputPer1MUsd: 4.00,
        tier: 'fast',
      },
    ],
  },
  {
    id: 'local',
    name: 'Local Runtime (Ollama)',
    models: [
      {
        id: 'llama3.2',
        label: 'Llama 3.2 (Local)',
        inputPer1MUsd: 0,
        outputPer1MUsd: 0,
        tier: 'fast',
      },
    ],
  },
];

// Runtime registry of user-added and env-seeded custom providers
const customProviders = new Map<`custom_${string}`, CustomProviderRecord>();
// User-added custom model IDs for built-in providers (openai, anthropic, local, gemini)
const extraBuiltInModels = new Map<string, string[]>();
// Write-only in-app API secrets persisted safely in SQLite/Durable Object (never returned raw to clients)
const runtimeSecrets = new Map<string, string>();

// Optional global failover policy configured from orchestrator governance
let globalFallbackConfig: {
  enabled: boolean;
  provider: ModelProviderId | '';
  model: string;
} = {
  enabled: false,
  provider: '',
  model: '',
};

export function setGlobalFallbackConfig(cfg: {
  enabled: boolean;
  provider: ModelProviderId | '';
  model: string;
}): void {
  globalFallbackConfig = {
    enabled: Boolean(cfg.enabled),
    provider: cfg.provider || '',
    model: (cfg.model || '').trim().slice(0, 120),
  };
}

function getSecretSourceAndValue(slot: string): {
  value: string | undefined;
  source: 'env' | 'vault' | 'none';
} {
  const envVal = process.env[slot]?.trim();
  if (envVal) return { value: envVal, source: 'env' };
  if (slot === 'GEMINI_API_KEY') {
    const apiKeyEnv = process.env.API_KEY?.trim();
    if (apiKeyEnv) return { value: apiKeyEnv, source: 'env' };
  }
  const vaultVal = runtimeSecrets.get(slot)?.trim();
  if (vaultVal) return { value: vaultVal, source: 'vault' };
  return { value: undefined, source: 'none' };
}

function getSecretValue(slot: string): string | undefined {
  return getSecretSourceAndValue(slot).value;
}

function getGeminiApiKey(): string | undefined {
  return getSecretValue('GEMINI_API_KEY');
}

export function resolveSecretSlot(slot: CustomSecretSlotId): string | undefined {
  if (slot === 'NONE') return undefined;
  if (!ALLOWED_SECRET_SLOT_SET.has(slot)) return undefined;
  return getSecretValue(slot);
}

export function isValidWritableSecretSlot(slot: string): slot is AnySecretSlotId {
  return ALL_WRITABLE_SECRET_SLOTS.has(slot as AnySecretSlotId);
}

export function setRuntimeSecret(slot: string, rawValue: string): SecretSlotStatus {
  if (!isValidWritableSecretSlot(slot)) {
    throw new Error(`Unsupported API key slot: ${slot}`);
  }
  const trimmed = rawValue.trim();
  if (trimmed.length < 4 || trimmed.length > 512) {
    throw new Error('API key / URL must be between 4 and 512 characters.');
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new Error('API key cannot contain newline characters.');
  }
  if (slot === 'OLLAMA_BASE_URL') {
    validateSafeOllamaBaseUrl(trimmed);
  }
  runtimeSecrets.set(slot, trimmed);
  seedEnvCustomProviders();
  return getSecretSlotStatuses().find((s) => s.envVar === slot)!;
}

export function deleteRuntimeSecret(slot: string): boolean {
  if (!isValidWritableSecretSlot(slot)) {
    throw new Error(`Unsupported API key slot: ${slot}`);
  }
  const existed = runtimeSecrets.delete(slot);
  // Remove auto-seeded providers whose secret was cleared and not backed by env
  for (const [id, cp] of customProviders.entries()) {
    if (cp.fromEnv && cp.authEnvVar === slot && !resolveSecretSlot(cp.authEnvVar)) {
      customProviders.delete(id);
    }
  }
  return existed;
}

function maskSecretPreview(slot: string, value: string): string {
  if (slot === 'OLLAMA_BASE_URL') {
    try {
      return new URL(value).origin;
    } catch {
      return value.slice(0, 32);
    }
  }
  if (value.length <= 8) return '••••';
  return `••••${value.slice(-4)}`;
}

export function getSecretSlotStatuses(): SecretSlotStatus[] {
  const combined = [...BUILTIN_SECRET_SLOTS, ...SECRET_SLOTS];
  return combined.map((slot) => {
    if (slot.envVar === 'NONE') {
      return {
        envVar: slot.envVar,
        label: slot.label,
        configured: true,
        source: 'none' as const,
      };
    }
    const { value, source } = getSecretSourceAndValue(slot.envVar);
    return {
      envVar: slot.envVar,
      label: slot.label,
      configured: Boolean(value),
      source,
      maskedPreview: value ? maskSecretPreview(slot.envVar, value) : undefined,
    };
  });
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local fc00::/7
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // Link-local fe80::/10
  }
  if (lower.startsWith('ff')) return true; // Multicast
  const mappedPrefix = '::ffff:';
  if (lower.startsWith(mappedPrefix)) {
    const v4 = lower.slice(mappedPrefix.length);
    if (net.isIPv4(v4)) return isPrivateOrReservedIpv4(v4);
  }
  return false;
}

function isBlockedIp(address: string): boolean {
  const ipVersion = net.isIP(address);
  if (ipVersion === 4) return isPrivateOrReservedIpv4(address);
  if (ipVersion === 6) return isPrivateOrReservedIpv6(address);
  return true;
}

export function validateSafeCustomBaseUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Custom API Base URL must be a valid HTTPS URL (e.g., https://openrouter.ai/api/v1).');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Custom API Base URL must use https:// for encrypted credential transit.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Do not embed credentials inside the Base URL. Bind a server secret slot instead.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Private, loopback, or internal metadata hostnames are not permitted.');
  }

  if (net.isIP(host) !== 0 && isBlockedIp(host)) {
    throw new Error('Private, loopback, or link-local IP addresses are not permitted.');
  }

  return parsed;
}

async function assertSafeResolvedDestination(url: URL): Promise<void> {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host) !== 0) {
    if (isBlockedIp(host)) {
      throw new Error('Blocked private or internal IP destination.');
    }
    return;
  }

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch (err: unknown) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    // Edge runtimes (e.g., Cloudflare Workers) lack raw dns.lookup and enforce SSRF isolation in fetch().
    if (code === 'ERR_NOT_IMPLEMENTED' || msg.includes('not implemented')) {
      return;
    }
    throw err;
  }
  if (!records || records.length === 0) {
    throw new Error(`Could not resolve custom API hostname: ${host}`);
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new Error('Custom API hostname resolved to a disallowed private or internal IP address.');
    }
  }
}

/**
 * Executes an outbound HTTP request while rejecting 3xx redirects safely across both Node and Cloudflare Workers.
 */
export async function fetchWithoutRedirects(url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, { ...init, redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`HTTP redirects are blocked for security (status ${res.status}).`);
  }
  return res;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const parsed = validateSafeCustomBaseUrl(rawUrl);
  await assertSafeResolvedDestination(parsed);
  return parsed;
}

function seedEnvCustomProviders(): void {
  const envBase = process.env.CUSTOM_API_BASE_URL?.trim();
  if (envBase) {
    try {
      const safe = validateSafeCustomBaseUrl(envBase);
      const rawModels = (process.env.CUSTOM_API_MODEL?.trim() || 'gpt-4o-mini')
        .split(',')
        .map((m) => m.trim())
        .filter((m) => SAFE_MODEL_ID_RE.test(m));
      const rawFormat = process.env.CUSTOM_API_FORMAT?.trim() as CustomApiFormat | undefined;
      const apiFormat: CustomApiFormat =
        rawFormat && ALLOWED_FORMATS.has(rawFormat) ? rawFormat : 'openai_compatible';
      customProviders.set('custom_env_default', {
        id: 'custom_env_default',
        name: (process.env.CUSTOM_API_NAME?.trim() || 'Custom API (.env)').slice(0, 60),
        baseUrl: safe.toString().replace(/\/+$/, ''),
        apiFormat,
        authEnvVar: getSecretValue('CUSTOM_API_KEY') ? 'CUSTOM_API_KEY' : 'NONE',
        authHeaderName: apiFormat === 'anthropic_compatible' ? 'x-api-key' : 'Authorization',
        authScheme: apiFormat === 'anthropic_compatible' ? 'raw' : 'Bearer',
        models: rawModels.length > 0 ? rawModels : ['default-model'],
        inputPer1MUsd: 0.25,
        outputPer1MUsd: 1.0,
        createdAt: new Date().toISOString(),
        fromEnv: true,
      });
    } catch {
      // Ignore invalid env URL cleanly
    }
  }

  // Auto-seed well-known OpenAI-compatible cloud providers if their server secret is set
  const autoSeeds: Array<{
    id: `custom_${string}`;
    envVar: CustomSecretSlotId;
    name: string;
    baseUrl: string;
    models: string[];
    inRate: number;
    outRate: number;
  }> = [
    {
      id: 'custom_openrouter',
      envVar: 'OPENROUTER_API_KEY',
      name: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      models: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-haiku', 'deepseek/deepseek-chat', 'meta-llama/llama-3.3-70b-instruct'],
      inRate: 0.20,
      outRate: 0.80,
    },
    {
      id: 'custom_groq',
      envVar: 'GROQ_API_KEY',
      name: 'Groq Cloud',
      baseUrl: 'https://api.groq.com/openai/v1',
      models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768'],
      inRate: 0.08,
      outRate: 0.24,
    },
    {
      id: 'custom_deepseek',
      envVar: 'DEEPSEEK_API_KEY',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      models: ['deepseek-chat', 'deepseek-reasoner'],
      inRate: 0.14,
      outRate: 0.28,
    },
    {
      id: 'custom_together',
      envVar: 'TOGETHER_API_KEY',
      name: 'Together AI',
      baseUrl: 'https://api.together.xyz/v1',
      models: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen2.5-72B-Instruct-Turbo'],
      inRate: 0.20,
      outRate: 0.60,
    },
    {
      id: 'custom_mistral',
      envVar: 'MISTRAL_API_KEY',
      name: 'Mistral AI',
      baseUrl: 'https://api.mistral.ai/v1',
      models: ['mistral-small-latest', 'mistral-large-latest'],
      inRate: 0.20,
      outRate: 0.60,
    },
    {
      id: 'custom_xai',
      envVar: 'XAI_API_KEY',
      name: 'xAI Grok',
      baseUrl: 'https://api.x.ai/v1',
      models: ['grok-3-mini', 'grok-2-latest'],
      inRate: 0.30,
      outRate: 0.50,
    },
    {
      id: 'custom_fireworks',
      envVar: 'FIREWORKS_API_KEY',
      name: 'Fireworks AI',
      baseUrl: 'https://api.fireworks.ai/inference/v1',
      models: ['accounts/fireworks/models/llama-v3p3-70b-instruct', 'accounts/fireworks/models/deepseek-v3'],
      inRate: 0.20,
      outRate: 0.80,
    },
    {
      id: 'custom_perplexity',
      envVar: 'PERPLEXITY_API_KEY',
      name: 'Perplexity Sonar',
      baseUrl: 'https://api.perplexity.ai',
      models: ['sonar', 'sonar-pro'],
      inRate: 1.0,
      outRate: 1.0,
    },
  ];

  for (const seed of autoSeeds) {
    if (resolveSecretSlot(seed.envVar) && !customProviders.has(seed.id)) {
      customProviders.set(seed.id, {
        id: seed.id,
        name: seed.name,
        baseUrl: seed.baseUrl,
        apiFormat: 'openai_compatible',
        authEnvVar: seed.envVar,
        authHeaderName: 'Authorization',
        authScheme: 'Bearer',
        models: seed.models,
        inputPer1MUsd: seed.inRate,
        outputPer1MUsd: seed.outRate,
        createdAt: new Date().toISOString(),
        fromEnv: true,
      });
    }
  }
}

seedEnvCustomProviders();

export function registerCustomProvider(input: {
  id?: string;
  name: string;
  baseUrl: string;
  apiFormat: CustomApiFormat;
  authEnvVar: CustomSecretSlotId;
  authHeaderName?: CustomProviderRecord['authHeaderName'];
  authScheme?: CustomProviderRecord['authScheme'];
  models: string[];
  inputPer1MUsd?: number;
  outputPer1MUsd?: number;
}): CustomProviderRecord {
  const name = input.name.trim().slice(0, 60);
  if (name.length < 2) {
    throw new Error('Provider name must be at least 2 characters.');
  }

  const safeUrl = validateSafeCustomBaseUrl(input.baseUrl);

  if (!ALLOWED_FORMATS.has(input.apiFormat)) {
    throw new Error('Invalid API protocol format.');
  }

  if (!ALLOWED_SECRET_SLOT_SET.has(input.authEnvVar)) {
    throw new Error('Selected server secret slot is not in the permitted list.');
  }

  const authHeaderName: CustomProviderRecord['authHeaderName'] =
    input.authHeaderName && ALLOWED_AUTH_HEADERS.has(input.authHeaderName)
      ? input.authHeaderName
      : input.apiFormat === 'anthropic_compatible'
        ? 'x-api-key'
        : 'Authorization';

  const authScheme: CustomProviderRecord['authScheme'] =
    input.authScheme === 'raw' || authHeaderName !== 'Authorization' ? 'raw' : 'Bearer';

  const cleanedModels = Array.from(
    new Set(
      input.models
        .map((m) => m.trim())
        .filter((m) => m.length > 0 && SAFE_MODEL_ID_RE.test(m))
    )
  ).slice(0, 60);

  if (cleanedModels.length === 0) {
    throw new Error('Provide at least 1 valid model ID (letters, numbers, ".", "_", "-", "/", ":").');
  }

  const inputPer1MUsd =
    typeof input.inputPer1MUsd === 'number' && Number.isFinite(input.inputPer1MUsd)
      ? Math.min(500, Math.max(0, Number(input.inputPer1MUsd)))
      : 0.20;
  const outputPer1MUsd =
    typeof input.outputPer1MUsd === 'number' && Number.isFinite(input.outputPer1MUsd)
      ? Math.min(500, Math.max(0, Number(input.outputPer1MUsd)))
      : 0.80;

  let targetId: `custom_${string}`;
  if (input.id && /^custom_[a-zA-Z0-9_\-]{2,40}$/.test(input.id)) {
    targetId = input.id as `custom_${string}`;
  } else {
    if (customProviders.size >= 16) {
      throw new Error('Maximum of 16 custom AI providers reached. Remove an unused one first.');
    }
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 20);
    const suffix = crypto.randomBytes(3).toString('hex');
    targetId = `custom_${slug || 'api'}_${suffix}`;
  }

  const record: CustomProviderRecord = {
    id: targetId,
    name,
    baseUrl: safeUrl.toString().replace(/\/+$/, ''),
    apiFormat: input.apiFormat,
    authEnvVar: input.authEnvVar,
    authHeaderName,
    authScheme,
    models: cleanedModels,
    inputPer1MUsd,
    outputPer1MUsd,
    createdAt: customProviders.get(targetId)?.createdAt ?? new Date().toISOString(),
    fromEnv: false,
  };

  customProviders.set(targetId, record);
  return record;
}

export function exportCustomProviderState(): {
  customProviders: CustomProviderRecord[];
  extraBuiltInModels: Record<string, string[]>;
  runtimeSecrets: Record<string, string>;
} {
  return {
    customProviders: Array.from(customProviders.values()).filter((p) => !p.fromEnv),
    extraBuiltInModels: Object.fromEntries(extraBuiltInModels.entries()),
    runtimeSecrets: Object.fromEntries(runtimeSecrets.entries()),
  };
}

export function hydrateCustomProviderState(state: {
  customProviders?: CustomProviderRecord[];
  extraBuiltInModels?: Record<string, string[]>;
  runtimeSecrets?: Record<string, string>;
}): void {
  if (state.runtimeSecrets && typeof state.runtimeSecrets === 'object') {
    for (const [slot, val] of Object.entries(state.runtimeSecrets)) {
      if (isValidWritableSecretSlot(slot) && typeof val === 'string' && val.trim().length >= 4) {
        runtimeSecrets.set(slot, val.trim());
      }
    }
    seedEnvCustomProviders();
  }
  if (Array.isArray(state.customProviders)) {
    for (const cp of state.customProviders) {
      if (cp?.id?.startsWith('custom_') && cp.baseUrl && Array.isArray(cp.models) && cp.models.length > 0) {
        try {
          validateSafeCustomBaseUrl(cp.baseUrl);
          customProviders.set(cp.id, { ...cp, fromEnv: false });
        } catch {
          // Skip invalid persisted custom provider URL
        }
      }
    }
  }
  if (state.extraBuiltInModels && typeof state.extraBuiltInModels === 'object') {
    for (const [provId, list] of Object.entries(state.extraBuiltInModels)) {
      if (Array.isArray(list)) {
        const clean = list.filter((m) => typeof m === 'string' && SAFE_MODEL_ID_RE.test(m));
        if (clean.length > 0) extraBuiltInModels.set(provId, clean.slice(0, 40));
      }
    }
  }
}

export function removeCustomProvider(id: string): boolean {
  if (!id.startsWith('custom_')) return false;
  return customProviders.delete(id as `custom_${string}`);
}

export function getCustomProvider(id: ModelProviderId): CustomProviderRecord | undefined {
  if (!id.startsWith('custom_')) return undefined;
  return customProviders.get(id as `custom_${string}`);
}

export function isValidProviderId(provider: string): provider is ModelProviderId {
  if (provider === 'gemini' || provider === 'openai' || provider === 'anthropic' || provider === 'local') {
    return true;
  }
  return provider.startsWith('custom_') && customProviders.has(provider as `custom_${string}`);
}

export function addModelsToProvider(
  providerId: ModelProviderId,
  rawModels: string[]
): { added: string[]; total: number } {
  const validModels = Array.from(
    new Set(
      rawModels
        .map((m) => m.trim())
        .filter((m) => m.length > 0 && SAFE_MODEL_ID_RE.test(m))
    )
  );
  if (validModels.length === 0) {
    throw new Error(
      'Enter a valid model ID (letters, numbers, ".", "_", "-", "/", ":", "+", "@").'
    );
  }

  if (providerId.startsWith('custom_')) {
    const cp = getCustomProvider(providerId);
    if (!cp) {
      throw new Error(`Provider "${providerId}" not found.`);
    }
    const existing = new Set(cp.models);
    const added: string[] = [];
    for (const m of validModels) {
      if (!existing.has(m) && cp.models.length < 60) {
        cp.models.push(m);
        existing.add(m);
        added.push(m);
      }
    }
    return { added, total: cp.models.length };
  }

  const builtIn = PROVIDER_CATALOG.find((p) => p.id === providerId);
  if (!builtIn) {
    throw new Error(`Provider "${providerId}" not found.`);
  }
  const currentExtra = extraBuiltInModels.get(providerId) ?? [];
  const existing = new Set([...builtIn.models.map((m) => m.id), ...currentExtra]);
  const added: string[] = [];
  for (const m of validModels) {
    if (!existing.has(m) && currentExtra.length < 40) {
      currentExtra.push(m);
      existing.add(m);
      added.push(m);
    }
  }
  extraBuiltInModels.set(providerId, currentExtra);
  return { added, total: builtIn.models.length + currentExtra.length };
}

export function removeModelFromProvider(
  providerId: ModelProviderId,
  modelId: string
): boolean {
  const clean = modelId.trim();
  if (!clean) return false;

  if (providerId.startsWith('custom_')) {
    const cp = getCustomProvider(providerId);
    if (!cp) return false;
    if (cp.models.length <= 1) {
      throw new Error('A provider must keep at least 1 model.');
    }
    const next = cp.models.filter((m) => m !== clean);
    if (next.length === cp.models.length) return false;
    cp.models = next;
    return true;
  }

  const currentExtra = extraBuiltInModels.get(providerId) ?? [];
  const next = currentExtra.filter((m) => m !== clean);
  if (next.length === currentExtra.length) return false;
  extraBuiltInModels.set(providerId, next);
  return true;
}

export async function fetchRemoteModelsForProvider(
  providerId: ModelProviderId
): Promise<string[]> {
  if (providerId.startsWith('custom_')) {
    const cp = getCustomProvider(providerId);
    if (!cp) throw new Error('Custom provider not found.');
    if (cp.apiFormat === 'custom_json') {
      throw new Error('Model auto-discovery is supported for OpenAI-compatible endpoints. Add model IDs manually for generic JSON APIs.');
    }
    const safeBase = validateSafeCustomBaseUrl(cp.baseUrl);
    const baseStr = safeBase
      .toString()
      .replace(/\/+$/, '')
      .replace(/\/(chat\/completions|messages)$/, '');
    const modelsUrl = new URL(`${baseStr}/models`);
    await assertSafeResolvedDestination(modelsUrl);

    const headers = buildCustomAuthHeaders(cp);
    const res = await fetchWithoutRedirects(modelsUrl.toString(), {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Could not fetch models (${res.status}): ${errBody.slice(0, 160)}`);
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };
    const list = (json.data ?? json.models ?? [])
      .map((item) => (typeof item.id === 'string' ? item.id : typeof (item as { name?: string }).name === 'string' ? (item as { name?: string }).name! : ''))
      .map((id) => id.trim())
      .filter((id) => id.length > 0 && SAFE_MODEL_ID_RE.test(id));
    return Array.from(new Set(list)).sort().slice(0, 350);
  }

  if (providerId === 'openai') {
    const key = getSecretValue('OPENAI_API_KEY');
    if (!key) throw new Error('OPENAI_API_KEY is not configured. Add it in Workflows → AI Engine → API Keys.');
    const res = await fetchWithoutRedirects('https://api.openai.com/v1/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`OpenAI models request failed (${res.status}).`);
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    return Array.from(
      new Set(
        (json.data ?? [])
          .map((d) => (d.id ?? '').trim())
          .filter((id) => id.length > 0 && SAFE_MODEL_ID_RE.test(id))
      )
    )
      .sort()
      .slice(0, 200);
  }

  if (providerId === 'local') {
    const baseRaw = getSecretValue('OLLAMA_BASE_URL');
    if (!baseRaw) throw new Error('OLLAMA_BASE_URL is not configured. Add it in Workflows → AI Engine → API Keys.');
    const baseUrl = validateSafeOllamaBaseUrl(baseRaw);
    const res = await fetchWithoutRedirects(new URL('/api/tags', baseUrl).toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Ollama tags request failed (${res.status}).`);
    const json = (await res.json()) as { models?: Array<{ name?: string }> };
    return Array.from(
      new Set(
        (json.models ?? [])
          .map((m) => (m.name ?? '').trim())
          .filter((id) => id.length > 0 && SAFE_MODEL_ID_RE.test(id))
      )
    ).slice(0, 100);
  }

  return (PROVIDER_CATALOG.find((p) => p.id === providerId)?.models ?? []).map((m) => m.id);
}

export function getProviderCapabilities(): ProviderCapability[] {
  const builtIn: ProviderCapability[] = PROVIDER_CATALOG.map((p) => {
    let configured = false;
    if (p.id === 'gemini') configured = Boolean(getGeminiApiKey());
    if (p.id === 'openai') configured = Boolean(getSecretValue('OPENAI_API_KEY'));
    if (p.id === 'anthropic') configured = Boolean(getSecretValue('ANTHROPIC_API_KEY'));
    if (p.id === 'local') configured = Boolean(getSecretValue('OLLAMA_BASE_URL'));
    const extras = (extraBuiltInModels.get(p.id) ?? []).map((id) => ({
      id,
      label: `${id} (Custom)`,
      inputPer1MUsd: p.id === 'local' ? 0 : 0.30,
      outputPer1MUsd: p.id === 'local' ? 0 : 1.50,
      tier: 'standard' as const,
    }));
    return { ...p, configured, models: [...p.models, ...extras] };
  });

  const customCaps: ProviderCapability[] = Array.from(customProviders.values()).map((cp) => {
    const configured =
      cp.authEnvVar === 'NONE' ? true : Boolean(resolveSecretSlot(cp.authEnvVar));
    return {
      id: cp.id,
      name: cp.name,
      configured,
      isCustom: true,
      baseUrl: cp.baseUrl,
      apiFormat: cp.apiFormat,
      authEnvVar: cp.authEnvVar,
      authHeaderName: cp.authHeaderName,
      authScheme: cp.authScheme,
      fromEnv: cp.fromEnv,
      models: cp.models.map((m, idx) => ({
        id: m,
        label: `${m} (${cp.name})`,
        inputPer1MUsd: cp.inputPer1MUsd,
        outputPer1MUsd: cp.outputPer1MUsd,
        tier: idx === 0 ? 'standard' : 'fast',
      })),
    };
  });

  return [...builtIn, ...customCaps];
}

export function isProviderConfigured(provider: ModelProviderId): boolean {
  if (provider === 'gemini') return Boolean(getGeminiApiKey());
  if (provider === 'openai') return Boolean(getSecretValue('OPENAI_API_KEY'));
  if (provider === 'anthropic') return Boolean(getSecretValue('ANTHROPIC_API_KEY'));
  if (provider === 'local') return Boolean(getSecretValue('OLLAMA_BASE_URL'));
  const custom = getCustomProvider(provider);
  if (!custom) return false;
  return custom.authEnvVar === 'NONE' ? true : Boolean(resolveSecretSlot(custom.authEnvVar));
}

export function assertProviderConfigured(provider: ModelProviderId): void {
  if (provider === 'gemini' && !getGeminiApiKey()) {
    throw new Error(
      'GEMINI_API_KEY is not configured yet. Open API Keys (Workflows → AI Engine) to add your Gemini key or connect a Custom API.'
    );
  }
  if (provider === 'openai' && !getSecretValue('OPENAI_API_KEY')) {
    throw new Error(
      'OPENAI_API_KEY is not configured yet. Open API Keys (Workflows → AI Engine) to add your OpenAI key or choose another provider.'
    );
  }
  if (provider === 'anthropic' && !getSecretValue('ANTHROPIC_API_KEY')) {
    throw new Error(
      'ANTHROPIC_API_KEY is not configured yet. Open API Keys (Workflows → AI Engine) to add your Anthropic key or choose another provider.'
    );
  }
  if (provider === 'local' && !getSecretValue('OLLAMA_BASE_URL')) {
    throw new Error(
      'OLLAMA_BASE_URL is not configured yet. Open API Keys (Workflows → AI Engine) to add your Ollama URL or choose another provider.'
    );
  }
  if (provider.startsWith('custom_')) {
    const cp = getCustomProvider(provider);
    if (!cp) {
      throw new Error(`Custom AI provider "${provider}" was not found. Re-add it in Workflows & Governance -> AI Engine.`);
    }
    if (cp.authEnvVar !== 'NONE' && !resolveSecretSlot(cp.authEnvVar)) {
      throw new Error(
        `Server secret ${cp.authEnvVar} is not set for "${cp.name}". Open API Keys & Settings to add ${cp.authEnvVar}, or choose a configured secret slot.`
      );
    }
  }
}

function getPricing(provider: ModelProviderId, model: string): { inRate: number; outRate: number } {
  const custom = getCustomProvider(provider);
  if (custom) {
    return { inRate: custom.inputPer1MUsd, outRate: custom.outputPer1MUsd };
  }
  const entry = PROVIDER_CATALOG.find((p) => p.id === provider)?.models.find((m) => m.id === model);
  if (entry) {
    return { inRate: entry.inputPer1MUsd, outRate: entry.outputPer1MUsd };
  }
  return { inRate: 0.30, outRate: 2.50 };
}

export function estimateUsdCost(
  provider: ModelProviderId,
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const { inRate, outRate } = getPricing(provider, model);
  const cost = (promptTokens / 1_000_000) * inRate + (completionTokens / 1_000_000) * outRate;
  return Number(cost.toFixed(6));
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured yet. Open API Keys & Settings in the top bar to add GEMINI_API_KEY or switch to OpenRouter/Custom API.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function validateSafeOllamaBaseUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('OLLAMA_BASE_URL must use http or https protocol.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    throw new Error('Disallowed metadata host in OLLAMA_BASE_URL.');
  }
  return parsed;
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /503|502|500|429|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|high demand|overloaded|timeout|ECONNRESET|fetch failed/i.test(
    msg
  );
}

function formatFriendlyError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (isTransientError(err)) {
    return new Error(
      'AI model is temporarily busy due to high demand or rate limiting. Automatic retry & fallback were attempted — please try again in a few seconds.'
    );
  }
  return err instanceof Error ? err : new Error(msg);
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      if (!isTransientError(err) || attempt === maxAttempts) {
        throw err;
      }
      const isRateLimit = /429|rate limit|RESOURCE_EXHAUSTED/i.test(
        err instanceof Error ? err.message : String(err)
      );
      const baseMs = isRateLimit ? 1400 : 750;
      const delayMs = baseMs * attempt + Math.floor(Math.random() * 350);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastError;
}

/**
 * Strips reasoning tags, code fences, and trailing commas before parsing JSON from diverse LLM providers.
 */
export function extractCleanJsonText(raw: string): string {
  const withoutThoughts = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, ' ')
    .trim();
  const fenced = withoutThoughts.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? withoutThoughts).trim();
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const sliced =
    firstBrace !== -1 && lastBrace > firstBrace
      ? candidate.slice(firstBrace, lastBrace + 1)
      : candidate;
  return sliced.replace(/,\s*([}\]])/g, '$1');
}

export function parseJsonLenient<T>(raw: string): T {
  const cleaned = extractCleanJsonText(raw);
  return JSON.parse(cleaned) as T;
}

function buildCustomAuthHeaders(cp: CustomProviderRecord): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'orbit-hq-custom-client/1.0',
  };
  if (cp.authEnvVar !== 'NONE') {
    const secret = resolveSecretSlot(cp.authEnvVar);
    if (!secret) {
      throw new Error(
        `Server secret ${cp.authEnvVar} is not configured for "${cp.name}". Open API Keys & Settings to add it.`
      );
    }
    headers[cp.authHeaderName] = cp.authScheme === 'Bearer' ? `Bearer ${secret}` : secret;
  }
  if (cp.apiFormat === 'anthropic_compatible') {
    headers['anthropic-version'] = '2023-06-01';
  }
  return headers;
}

function resolveCustomEndpointUrl(cp: CustomProviderRecord): URL {
  const parsed = validateSafeCustomBaseUrl(cp.baseUrl);
  const cleanHref = parsed.toString().replace(/\/+$/, '');
  if (cp.apiFormat === 'openai_compatible') {
    if (cleanHref.endsWith('/chat/completions')) return new URL(cleanHref);
    return new URL(`${cleanHref}/chat/completions`);
  }
  if (cp.apiFormat === 'anthropic_compatible') {
    if (cleanHref.endsWith('/messages')) return new URL(cleanHref);
    return new URL(`${cleanHref}/messages`);
  }
  return new URL(cleanHref);
}

async function callCustomProviderMessages(params: {
  cp: CustomProviderRecord;
  model: string;
  systemInstruction: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  expectJson?: boolean;
}): Promise<{ rawText: string; promptTokens: number; completionTokens: number; totalTokens: number }> {
  const endpoint = resolveCustomEndpointUrl(params.cp);
  await assertSafeResolvedDestination(endpoint);
  const headers = buildCustomAuthHeaders(params.cp);

  const systemText = params.expectJson
    ? `${params.systemInstruction}\n\nCRITICAL: Respond with a single valid JSON object ONLY. Do not include markdown fences or commentary outside the JSON.`
    : params.systemInstruction;

  if (params.cp.apiFormat === 'openai_compatible') {
    const oaMessages = [
      { role: 'system', content: systemText },
      ...params.messages,
    ];

    const json = await withRetry(async () => {
      const doFetch = async (includeJsonMode: boolean) =>
        fetchWithoutRedirects(endpoint.toString(), {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({
            model: params.model,
            messages: oaMessages,
            ...(includeJsonMode ? { response_format: { type: 'json_object' } } : {}),
          }),
        });

      let res = await doFetch(Boolean(params.expectJson));
      if (!res.ok && res.status === 400 && params.expectJson) {
        // Retry without response_format for providers that do not support json_object mode
        res = await doFetch(false);
      }

      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`${params.cp.name} request failed (${res.status}): ${errBody.slice(0, 220)}`);
      }

      return (await res.json()) as {
        choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> }; text?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
    }, 3);
    const msgContent = json.choices?.[0]?.message?.content;
    const rawText = (
      typeof msgContent === 'string'
        ? msgContent
        : Array.isArray(msgContent)
          ? msgContent.map((part) => part.text ?? '').join('')
          : json.choices?.[0]?.text ?? ''
    ).trim();

    if (!rawText) {
      throw new Error(`${params.cp.name} returned an empty response.`);
    }

    const promptTokens = json.usage?.prompt_tokens ?? 0;
    const completionTokens = json.usage?.completion_tokens ?? 0;
    const totalTokens = json.usage?.total_tokens ?? promptTokens + completionTokens;
    return { rawText, promptTokens, completionTokens, totalTokens };
  }

  if (params.cp.apiFormat === 'anthropic_compatible') {
    const res = await fetchWithoutRedirects(endpoint.toString(), {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        model: params.model,
        max_tokens: 2048,
        system: systemText,
        messages: params.messages,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`${params.cp.name} request failed (${res.status}): ${errBody.slice(0, 220)}`);
    }
    const json = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const rawText = (json.content?.find((c) => c.type === 'text')?.text ?? '').trim();
    if (!rawText) {
      throw new Error(`${params.cp.name} returned an empty response.`);
    }
    const promptTokens = json.usage?.input_tokens ?? 0;
    const completionTokens = json.usage?.output_tokens ?? 0;
    return {
      rawText,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
    };
  }

  // Generic Custom JSON REST API
  const lastUserPrompt = params.messages[params.messages.length - 1]?.content ?? '';
  const res = await fetchWithoutRedirects(endpoint.toString(), {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      model: params.model,
      system: systemText,
      prompt: lastUserPrompt,
      messages: [
        { role: 'system', content: systemText },
        ...params.messages,
      ],
      expectJson: Boolean(params.expectJson),
    }),
  });
  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`${params.cp.name} custom API failed (${res.status}): ${errBody.slice(0, 220)}`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const rawText = (await res.text()).trim();
    if (!rawText) throw new Error(`${params.cp.name} returned an empty response.`);
    return { rawText, promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }

  const json = (await res.json()) as Record<string, unknown>;
  const choices = json.choices as Array<{ message?: { content?: string }; text?: string }> | undefined;
  const nestedData = json.data as Record<string, unknown> | undefined;
  const nestedMsg = json.message as Record<string, unknown> | undefined;

  const candidate =
    json.text ??
    json.content ??
    json.output ??
    json.response ??
    json.reply ??
    nestedMsg?.content ??
    choices?.[0]?.message?.content ??
    choices?.[0]?.text ??
    nestedData?.text ??
    nestedData?.content;

  const rawText = (typeof candidate === 'string' ? candidate : JSON.stringify(candidate ?? '')).trim();
  if (!rawText) {
    throw new Error(`${params.cp.name} JSON response did not contain a text/content/output field.`);
  }

  const usage = json.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
  const promptTokens = usage?.prompt_tokens ?? 0;
  const completionTokens = usage?.completion_tokens ?? 0;
  const totalTokens = usage?.total_tokens ?? promptTokens + completionTokens;
  return { rawText, promptTokens, completionTokens, totalTokens };
}

export async function testCustomProviderConnection(providerId: `custom_${string}`): Promise<{
  ok: boolean;
  latencyMs: number;
  model: string;
  sampleReply: string;
}> {
  const cp = getCustomProvider(providerId);
  if (!cp) {
    throw new Error('Custom provider not found.');
  }
  const started = Date.now();
  const model = cp.models[0] ?? 'default-model';
  const result = await callCustomProviderMessages({
    cp,
    model,
    systemInstruction: 'You are a connectivity test responder. Reply with 1 short confirmation sentence.',
    messages: [{ role: 'user', content: 'Say "Connected to ORBIT HQ" and nothing else.' }],
    expectJson: false,
  });
  return {
    ok: true,
    latencyMs: Date.now() - started,
    model,
    sampleReply: result.rawText.slice(0, 160),
  };
}

async function invokeModelCore<T = string>(
  options: StructuredCallOptions<T>
): Promise<ModelInvocationResult<T>> {
  const started = Date.now();

  if (options.provider.startsWith('custom_')) {
    const cp = getCustomProvider(options.provider);
    if (!cp) {
      throw new Error(`Custom provider "${options.provider}" is not registered.`);
    }
    const targetModel = options.model.trim() || cp.models[0] || 'default-model';
    const result = await withRetry(
      () =>
        callCustomProviderMessages({
          cp,
          model: targetModel,
          systemInstruction: options.systemInstruction,
          messages: [{ role: 'user', content: options.prompt }],
          expectJson: options.expectJson,
        }),
      2
    );
    const preparedText = options.expectJson ? extractCleanJsonText(result.rawText) : result.rawText;
    return {
      data: options.parse ? options.parse(preparedText) : (result.rawText as unknown as T),
      rawText: result.rawText,
      provider: cp.id,
      model: targetModel,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      totalTokens: result.totalTokens,
      estimatedCostUsd: estimateUsdCost(cp.id, targetModel, result.promptTokens, result.completionTokens),
      latencyMs: Date.now() - started,
    };
  }

  if (options.provider === 'openai') {
    const key = getSecretValue('OPENAI_API_KEY');
    if (!key) {
      throw new Error('OPENAI_API_KEY is not configured. Open API Keys (Workflows → AI Engine) to add it.');
    }
    const json = await withRetry(async () => {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          model: options.model,
          messages: [
            { role: 'system', content: options.systemInstruction },
            { role: 'user', content: options.prompt },
          ],
          ...(options.expectJson ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`OpenAI request failed (${res.status}): ${errBody.slice(0, 200)}`);
      }
      return (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
    }, 2);
    const rawText = (json.choices?.[0]?.message?.content ?? '').trim();
    const promptTokens = json.usage?.prompt_tokens ?? 0;
    const completionTokens = json.usage?.completion_tokens ?? 0;
    const totalTokens = json.usage?.total_tokens ?? promptTokens + completionTokens;
    const preparedText = options.expectJson ? extractCleanJsonText(rawText) : rawText;
    return {
      data: options.parse ? options.parse(preparedText) : (rawText as unknown as T),
      rawText,
      provider: 'openai',
      model: options.model,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd: estimateUsdCost('openai', options.model, promptTokens, completionTokens),
      latencyMs: Date.now() - started,
    };
  }

  if (options.provider === 'anthropic') {
    const key = getSecretValue('ANTHROPIC_API_KEY');
    if (!key) {
      throw new Error('ANTHROPIC_API_KEY is not configured. Open API Keys (Workflows → AI Engine) to add it.');
    }
    const json = await withRetry(async () => {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          model: options.model,
          max_tokens: 1024,
          system: options.expectJson
            ? `${options.systemInstruction}\nRespond with valid JSON ONLY.`
            : options.systemInstruction,
          messages: [{ role: 'user', content: options.prompt }],
        }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Anthropic request failed (${res.status}): ${errBody.slice(0, 200)}`);
      }
      return (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
    }, 2);
    const rawText = (json.content?.find((c) => c.type === 'text')?.text ?? '').trim();
    const promptTokens = json.usage?.input_tokens ?? 0;
    const completionTokens = json.usage?.output_tokens ?? 0;
    const totalTokens = promptTokens + completionTokens;
    const preparedText = options.expectJson ? extractCleanJsonText(rawText) : rawText;
    return {
      data: options.parse ? options.parse(preparedText) : (rawText as unknown as T),
      rawText,
      provider: 'anthropic',
      model: options.model,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd: estimateUsdCost('anthropic', options.model, promptTokens, completionTokens),
      latencyMs: Date.now() - started,
    };
  }

  if (options.provider === 'local') {
    const baseRaw = getSecretValue('OLLAMA_BASE_URL');
    if (!baseRaw) {
      throw new Error('OLLAMA_BASE_URL is not configured. Open API Keys (Workflows → AI Engine) to add it.');
    }
    const baseUrl = validateSafeOllamaBaseUrl(baseRaw);
    const endpoint = new URL('/api/chat', baseUrl);
    const json = await withRetry(async () => {
      const res = await fetch(endpoint.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          model: options.model,
          stream: false,
          format: options.expectJson ? 'json' : undefined,
          messages: [
            { role: 'system', content: options.systemInstruction },
            { role: 'user', content: options.prompt },
          ],
        }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Ollama request failed (${res.status}): ${errBody.slice(0, 200)}`);
      }
      return (await res.json()) as {
        message?: { content?: string };
        prompt_eval_count?: number;
        eval_count?: number;
      };
    }, 2);
    const rawText = (json.message?.content ?? '').trim();
    const promptTokens = json.prompt_eval_count ?? 0;
    const completionTokens = json.eval_count ?? 0;
    const preparedText = options.expectJson ? extractCleanJsonText(rawText) : rawText;
    return {
      data: options.parse ? options.parse(preparedText) : (rawText as unknown as T),
      rawText,
      provider: 'local',
      model: options.model,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - started,
    };
  }

  // Default: Google Gemini via official @google/genai SDK with automatic transient/404 failover
  const ai = createGeminiClient();
  const requestedGeminiModel = (options.model || '').trim();
  const primaryModel =
    !requestedGeminiModel || requestedGeminiModel === 'gemini-3.1-flash-lite'
      ? requestedGeminiModel === 'gemini-3.1-flash-lite'
        ? 'gemini-3.5-flash-lite'
        : 'gemini-4-hydrogen'
      : requestedGeminiModel;
  const fallbackModel =
    primaryModel === 'gemini-4-hydrogen' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';

  const isGemini4Model = (m: string) =>
    m === 'gemini-4-hydrogen' ||
    m === 'gemini-4-neon' ||
    m === 'gemini-4-argon' ||
    m === 'gemini-4-carbon';

  const buildConfig = (targetModel: string): Record<string, unknown> => {
    const cfg: Record<string, unknown> = {
      systemInstruction: options.systemInstruction,
    };
    if (isGemini4Model(targetModel)) {
      cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
    if (options.expectJson) {
      cfg.responseMimeType = 'application/json';
      if (options.responseSchema) {
        cfg.responseSchema = options.responseSchema;
      }
    }
    return cfg;
  };

  let usedModel = primaryModel;
  let response;
  try {
    response = await withRetry(
      () =>
        ai.models.generateContent({
          model: primaryModel,
          contents: options.prompt,
          config: buildConfig(primaryModel),
        }),
      2
    );
  } catch (primaryErr: unknown) {
    const errMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr ?? '');
    const isModelError = /404|NOT_FOUND|not found|unsupported model/i.test(errMsg);
    if (!isTransientError(primaryErr) && !isModelError) {
      throw primaryErr;
    }
    usedModel = fallbackModel;
    try {
      response = await withRetry(
        () =>
          ai.models.generateContent({
            model: fallbackModel,
            contents: options.prompt,
            config: buildConfig(fallbackModel),
          }),
        2
      );
    } catch (fallbackErr: unknown) {
      throw formatFriendlyError(fallbackErr);
    }
  }

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Model returned an empty response.');
  }

  const usage = response.usageMetadata;
  const promptTokens = usage?.promptTokenCount ?? 0;
  const completionTokens = usage?.candidatesTokenCount ?? 0;
  const totalTokens = usage?.totalTokenCount ?? promptTokens + completionTokens;
  const latencyMs = Date.now() - started;

  const data = options.parse ? options.parse(rawText) : (rawText as unknown as T);

  return {
    data,
    rawText,
    provider: 'gemini',
    model: usedModel,
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostUsd: estimateUsdCost('gemini', usedModel, promptTokens, completionTokens),
    latencyMs,
  };
}

export async function invokeModel<T = string>(
  options: StructuredCallOptions<T>
): Promise<ModelInvocationResult<T>> {
  try {
    return await invokeModelCore(options);
  } catch (primaryErr: unknown) {
    if (
      globalFallbackConfig.enabled &&
      globalFallbackConfig.provider &&
      globalFallbackConfig.provider !== options.provider &&
      isProviderConfigured(globalFallbackConfig.provider)
    ) {
      const fbCap = getProviderCapabilities().find((p) => p.id === globalFallbackConfig.provider);
      const fbModel = globalFallbackConfig.model || fbCap?.models[0]?.id || 'gemini-4-hydrogen';
      return invokeModelCore({
        ...options,
        provider: globalFallbackConfig.provider,
        model: fbModel,
      });
    }
    throw primaryErr;
  }
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  text: string;
}

export interface MultiTurnChatOptions {
  provider: ModelProviderId;
  model: string;
  systemInstruction: string;
  history: ChatTurnInput[];
  message: string;
}

async function invokeChatModelCore(
  options: MultiTurnChatOptions
): Promise<ModelInvocationResult<string>> {
  const started = Date.now();
  const recentHistory = options.history.slice(-14);

  if (options.provider.startsWith('custom_')) {
    const cp = getCustomProvider(options.provider);
    if (!cp) {
      throw new Error(`Custom provider "${options.provider}" is not registered.`);
    }
    const targetModel = options.model.trim() || cp.models[0] || 'default-model';
    const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
      ...recentHistory.map((h) => ({ role: h.role, content: h.text })),
      { role: 'user', content: options.message },
    ];
    const result = await withRetry(
      () =>
        callCustomProviderMessages({
          cp,
          model: targetModel,
          systemInstruction: options.systemInstruction,
          messages,
          expectJson: false,
        }),
      2
    );
    return {
      data: result.rawText,
      rawText: result.rawText,
      provider: cp.id,
      model: targetModel,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      totalTokens: result.totalTokens,
      estimatedCostUsd: estimateUsdCost(cp.id, targetModel, result.promptTokens, result.completionTokens),
      latencyMs: Date.now() - started,
    };
  }

  if (options.provider === 'openai') {
    const key = getSecretValue('OPENAI_API_KEY');
    if (!key) {
      throw new Error('OPENAI_API_KEY is not configured. Open API Keys (Workflows → AI Engine) to add it.');
    }
    const messages = [
      { role: 'system', content: options.systemInstruction },
      ...recentHistory.map((h) => ({ role: h.role, content: h.text })),
      { role: 'user', content: options.message },
    ];
    const json = await withRetry(async () => {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({ model: options.model, messages }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`OpenAI chat failed (${res.status}): ${errBody.slice(0, 200)}`);
      }
      return (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
    }, 2);
    const rawText = (json.choices?.[0]?.message?.content ?? '').trim();
    const promptTokens = json.usage?.prompt_tokens ?? 0;
    const completionTokens = json.usage?.completion_tokens ?? 0;
    return {
      data: rawText,
      rawText,
      provider: 'openai',
      model: options.model,
      promptTokens,
      completionTokens,
      totalTokens: json.usage?.total_tokens ?? promptTokens + completionTokens,
      estimatedCostUsd: estimateUsdCost('openai', options.model, promptTokens, completionTokens),
      latencyMs: Date.now() - started,
    };
  }

  if (options.provider === 'anthropic') {
    const key = getSecretValue('ANTHROPIC_API_KEY');
    if (!key) {
      throw new Error('ANTHROPIC_API_KEY is not configured. Open API Keys (Workflows → AI Engine) to add it.');
    }
    const messages = [
      ...recentHistory.map((h) => ({ role: h.role, content: h.text })),
      { role: 'user', content: options.message },
    ];
    const json = await withRetry(async () => {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          model: options.model,
          max_tokens: 1024,
          system: options.systemInstruction,
          messages,
        }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Anthropic chat failed (${res.status}): ${errBody.slice(0, 200)}`);
      }
      return (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
    }, 2);
    const rawText = (json.content?.find((c) => c.type === 'text')?.text ?? '').trim();
    const promptTokens = json.usage?.input_tokens ?? 0;
    const completionTokens = json.usage?.output_tokens ?? 0;
    return {
      data: rawText,
      rawText,
      provider: 'anthropic',
      model: options.model,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      estimatedCostUsd: estimateUsdCost('anthropic', options.model, promptTokens, completionTokens),
      latencyMs: Date.now() - started,
    };
  }

  if (options.provider === 'local') {
    const baseRaw = getSecretValue('OLLAMA_BASE_URL');
    if (!baseRaw) {
      throw new Error('OLLAMA_BASE_URL is not configured. Open API Keys (Workflows → AI Engine) to add it.');
    }
    const baseUrl = validateSafeOllamaBaseUrl(baseRaw);
    const endpoint = new URL('/api/chat', baseUrl);
    const json = await withRetry(async () => {
      const res = await fetch(endpoint.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          model: options.model,
          stream: false,
          messages: [
            { role: 'system', content: options.systemInstruction },
            ...recentHistory.map((h) => ({ role: h.role, content: h.text })),
            { role: 'user', content: options.message },
          ],
        }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Ollama chat failed (${res.status}): ${errBody.slice(0, 200)}`);
      }
      return (await res.json()) as {
        message?: { content?: string };
        prompt_eval_count?: number;
        eval_count?: number;
      };
    }, 2);
    const rawText = (json.message?.content ?? '').trim();
    const promptTokens = json.prompt_eval_count ?? 0;
    const completionTokens = json.eval_count ?? 0;
    return {
      data: rawText,
      rawText,
      provider: 'local',
      model: options.model,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - started,
    };
  }

  // Default: Google Gemini multi-turn conversation via @google/genai with automatic transient/404 failover
  const ai = createGeminiClient();
  const requestedChatModel = (options.model || '').trim();
  const primaryModel =
    !requestedChatModel || requestedChatModel === 'gemini-3.1-flash-lite'
      ? requestedChatModel === 'gemini-3.1-flash-lite'
        ? 'gemini-3.5-flash-lite'
        : 'gemini-4-hydrogen'
      : requestedChatModel;
  const fallbackModel =
    primaryModel === 'gemini-4-hydrogen' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';

  const contents = [
    ...recentHistory.map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [{ text: options.message }],
    },
  ];

  const isGemini4ChatModel = (m: string) =>
    m === 'gemini-4-hydrogen' ||
    m === 'gemini-4-neon' ||
    m === 'gemini-4-argon' ||
    m === 'gemini-4-carbon';

  const buildChatConfig = (targetModel: string): Record<string, unknown> => {
    const cfg: Record<string, unknown> = {
      systemInstruction: options.systemInstruction,
    };
    if (isGemini4ChatModel(targetModel)) {
      cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
    return cfg;
  };

  let usedModel = primaryModel;
  let response;
  try {
    response = await withRetry(
      () =>
        ai.models.generateContent({
          model: primaryModel,
          contents,
          config: buildChatConfig(primaryModel),
        }),
      2
    );
  } catch (primaryErr: unknown) {
    const errMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr ?? '');
    const isModelError = /404|NOT_FOUND|not found|unsupported model/i.test(errMsg);
    if (!isTransientError(primaryErr) && !isModelError) {
      throw primaryErr;
    }
    usedModel = fallbackModel;
    try {
      response = await withRetry(
        () =>
          ai.models.generateContent({
            model: fallbackModel,
            contents,
            config: buildChatConfig(fallbackModel),
          }),
        2
      );
    } catch (fallbackErr: unknown) {
      throw formatFriendlyError(fallbackErr);
    }
  }

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Agent returned an empty response.');
  }

  const usage = response.usageMetadata;
  const promptTokens = usage?.promptTokenCount ?? 0;
  const completionTokens = usage?.candidatesTokenCount ?? 0;
  const totalTokens = usage?.totalTokenCount ?? promptTokens + completionTokens;

  return {
    data: rawText,
    rawText,
    provider: 'gemini',
    model: usedModel,
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostUsd: estimateUsdCost('gemini', usedModel, promptTokens, completionTokens),
    latencyMs: Date.now() - started,
  };
}

export async function invokeChatModel(
  options: MultiTurnChatOptions
): Promise<ModelInvocationResult<string>> {
  try {
    return await invokeChatModelCore(options);
  } catch (primaryErr: unknown) {
    if (
      globalFallbackConfig.enabled &&
      globalFallbackConfig.provider &&
      globalFallbackConfig.provider !== options.provider &&
      isProviderConfigured(globalFallbackConfig.provider)
    ) {
      const fbCap = getProviderCapabilities().find((p) => p.id === globalFallbackConfig.provider);
      const fbModel = globalFallbackConfig.model || fbCap?.models[0]?.id || 'gemini-4-hydrogen';
      return invokeChatModelCore({
        ...options,
        provider: globalFallbackConfig.provider,
        model: fbModel,
      });
    }
    throw primaryErr;
  }
}

let cachedTtsClient: GoogleGenAI | null = null;
let cachedTtsKey: string | null = null;

function getTtsGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Open Settings > Secrets in AI Studio and add GEMINI_API_KEY to enable Gemini AI voice replies.'
    );
  }
  if (!cachedTtsClient || cachedTtsKey !== apiKey) {
    cachedTtsKey = apiKey;
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsClient;
}

let cachedLiveClient: GoogleGenAI | null = null;
let cachedLiveClientKey = '';

export function getLiveGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  if (!cachedLiveClient || cachedLiveClientKey !== apiKey) {
    cachedLiveClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedLiveClientKey = apiKey;
  }
  return cachedLiveClient;
}

const VOICE_ROSTER = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'] as const;

export function pickVoiceForEmployee(employeeId: string, _name?: string): string {
  if (employeeId === 'emp-ceo-01') return 'Kore';
  let hash = 0;
  for (let i = 0; i < employeeId.length; i++) {
    hash = (hash * 31 + employeeId.charCodeAt(i)) >>> 0;
  }
  return VOICE_ROSTER[hash % VOICE_ROSTER.length];
}

export async function generateAgentSpeech(params: {
  employeeId: string;
  role: string;
  text: string;
}): Promise<{ audioBase64: string; mimeType: string; voiceName: string }> {
  const ttsAi = getTtsGeminiClient();
  const voiceName = pickVoiceForEmployee(params.employeeId);
  const clipped = params.text.replace(/[*#`_]+/g, '').trim().slice(0, 900);

  let response;
  try {
    response = await withRetry(
      () =>
        ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: clipped,
                  speechMetadata: {
                    style: `Clear, articulate, warm corporate ${params.role}`,
                  },
                } as unknown as { text: string },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
      3
    );
  } catch (err: unknown) {
    throw formatFriendlyError(err);
  }

  const inlinePart = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  const audioBase64 = inlinePart?.data;
  if (!audioBase64) {
    throw new Error('Voice synthesis returned no audio data.');
  }

  const rawMime = (inlinePart?.mimeType ?? 'audio/wav').toLowerCase();
  if (rawMime.includes('pcm') || rawMime.includes('l16')) {
    const rateMatch = rawMime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    const pcmBuf = Buffer.from(audioBase64, 'base64');
    const wavBuf = wrapPcm16AsWav(pcmBuf, sampleRate, 1);
    return {
      audioBase64: wavBuf.toString('base64'),
      mimeType: 'audio/wav',
      voiceName,
    };
  }

  return {
    audioBase64,
    mimeType: inlinePart?.mimeType || 'audio/wav',
    voiceName,
  };
}

export function wrapPcm16AsWav(pcmData: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]);
}

export interface AgentToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type ToolRunnerFn = (toolName: string, args: Record<string, unknown>) => Promise<string> | string;

async function readOpenAiSseStream(
  res: Response,
  onDelta: (delta: string) => void
): Promise<{ rawText: string; promptTokens: number; completionTokens: number; totalTokens: number }> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Streaming response body unavailable.');
  const decoder = new TextDecoder();
  let buffer = '';
  let rawText = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;
      try {
        const evt = JSON.parse(dataStr) as {
          choices?: Array<{ delta?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        const delta = evt.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          rawText += delta;
          onDelta(delta);
        }
        if (evt.usage) {
          promptTokens = evt.usage.prompt_tokens ?? promptTokens;
          completionTokens = evt.usage.completion_tokens ?? completionTokens;
          totalTokens = evt.usage.total_tokens ?? promptTokens + completionTokens;
        }
      } catch {
        // Ignore partial or non-JSON keepalive frames
      }
    }
  }
  return { rawText: rawText.trim(), promptTokens, completionTokens, totalTokens };
}

export async function invokeChatModelStream(
  options: MultiTurnChatOptions & { onDelta: (delta: string) => void }
): Promise<ModelInvocationResult<string>> {
  const started = Date.now();
  const recentHistory = options.history.slice(-14);

  if (options.provider === 'gemini') {
    try {
      const ai = createGeminiClient();
      const reqModel = (options.model || '').trim() || 'gemini-4-hydrogen';
      const primaryModel = reqModel === 'gemini-3.1-flash-lite' ? 'gemini-3.5-flash-lite' : reqModel;
      const contents = [
        ...recentHistory.map((turn) => ({
          role: turn.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: turn.text }],
        })),
        { role: 'user', parts: [{ text: options.message }] },
      ];
      const cfg: Record<string, unknown> = { systemInstruction: options.systemInstruction };
      if (/^gemini-4-(hydrogen|neon|argon|carbon)$/.test(primaryModel)) {
        cfg.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }

      const stream = await ai.models.generateContentStream({
        model: primaryModel,
        contents,
        config: cfg,
      });

      let rawText = '';
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;
      for await (const chunk of stream) {
        const delta = chunk.text ?? '';
        if (delta) {
          rawText += delta;
          options.onDelta(delta);
        }
        if (chunk.usageMetadata) {
          promptTokens = chunk.usageMetadata.promptTokenCount ?? promptTokens;
          completionTokens = chunk.usageMetadata.candidatesTokenCount ?? completionTokens;
          totalTokens = chunk.usageMetadata.totalTokenCount ?? promptTokens + completionTokens;
        }
      }
      const trimmed = rawText.trim();
      if (!trimmed) throw new Error('Agent returned an empty response.');
      return {
        data: trimmed,
        rawText: trimmed,
        provider: 'gemini',
        model: primaryModel,
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd: estimateUsdCost('gemini', primaryModel, promptTokens, completionTokens),
        latencyMs: Date.now() - started,
      };
    } catch {
      const fallback = await invokeChatModel(options);
      options.onDelta(fallback.data);
      return fallback;
    }
  }

  if (options.provider === 'openai') {
    const key = getSecretValue('OPENAI_API_KEY');
    if (key) {
      try {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({
            model: options.model,
            stream: true,
            stream_options: { include_usage: true },
            messages: [
              { role: 'system', content: options.systemInstruction },
              ...recentHistory.map((h) => ({ role: h.role, content: h.text })),
              { role: 'user', content: options.message },
            ],
          }),
        });
        if (res.ok) {
          const parsed = await readOpenAiSseStream(res, options.onDelta);
          if (parsed.rawText) {
            return {
              data: parsed.rawText,
              rawText: parsed.rawText,
              provider: 'openai',
              model: options.model,
              promptTokens: parsed.promptTokens,
              completionTokens: parsed.completionTokens,
              totalTokens: parsed.totalTokens,
              estimatedCostUsd: estimateUsdCost(
                'openai',
                options.model,
                parsed.promptTokens,
                parsed.completionTokens
              ),
              latencyMs: Date.now() - started,
            };
          }
        }
      } catch {
        // Fallback to non-stream invokeChatModel
      }
    }
  }

  if (options.provider.startsWith('custom_')) {
    const cp = getCustomProvider(options.provider);
    if (cp && cp.apiFormat === 'openai_compatible') {
      try {
        const endpoint = resolveCustomEndpointUrl(cp);
        await assertSafeResolvedDestination(endpoint);
        const headers = buildCustomAuthHeaders(cp);
        const targetModel = options.model.trim() || cp.models[0] || 'default-model';
        const res = await fetchWithoutRedirects(endpoint.toString(), {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({
            model: targetModel,
            stream: true,
            messages: [
              { role: 'system', content: options.systemInstruction },
              ...recentHistory.map((h) => ({ role: h.role, content: h.text })),
              { role: 'user', content: options.message },
            ],
          }),
        });
        if (res.ok && (res.headers.get('content-type') || '').includes('text/event-stream')) {
          const parsed = await readOpenAiSseStream(res, options.onDelta);
          if (parsed.rawText) {
            return {
              data: parsed.rawText,
              rawText: parsed.rawText,
              provider: cp.id,
              model: targetModel,
              promptTokens: parsed.promptTokens,
              completionTokens: parsed.completionTokens,
              totalTokens: parsed.totalTokens,
              estimatedCostUsd: estimateUsdCost(
                cp.id,
                targetModel,
                parsed.promptTokens,
                parsed.completionTokens
              ),
              latencyMs: Date.now() - started,
            };
          }
        }
      } catch {
        // Fallback cleanly to non-stream
      }
    }
  }

  const res = await invokeChatModel(options);
  options.onDelta(res.data);
  return res;
}

export async function invokeModelStream(
  options: StructuredCallOptions<string> & { onDelta: (delta: string) => void }
): Promise<ModelInvocationResult<string>> {
  return invokeChatModelStream({
    provider: options.provider,
    model: options.model,
    systemInstruction: options.systemInstruction,
    history: [],
    message: options.prompt,
    onDelta: options.onDelta,
  });
}

/**
 * Multi-step real LLM tool-calling loop (up to maxHops tool rounds).
 * Supports Gemini functionDeclarations and OpenAI-compatible tool_calls;
 * falls back cleanly to standard invokeModel when a provider/model doesn't support tools.
 */
export async function invokeModelWithTools(params: {
  provider: ModelProviderId;
  model: string;
  systemInstruction: string;
  prompt: string;
  tools: AgentToolDef[];
  runTool: ToolRunnerFn;
  maxHops?: number;
}): Promise<ModelInvocationResult<string>> {
  const started = Date.now();
  const maxHops = Math.min(4, Math.max(1, params.maxHops ?? 3));

  if (params.provider === 'gemini' && params.tools.length > 0) {
    try {
      const ai = createGeminiClient();
      const reqModel = (params.model || '').trim() || 'gemini-4-hydrogen';
      const primaryModel = reqModel === 'gemini-3.1-flash-lite' ? 'gemini-3.5-flash-lite' : reqModel;

      const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [
        { role: 'user', parts: [{ text: params.prompt }] },
      ];
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;

      for (let hop = 0; hop < maxHops + 1; hop++) {
        const res = await withRetry(
          () =>
            ai.models.generateContent({
              model: primaryModel,
              contents: contents as unknown as string,
              config: {
                systemInstruction: params.systemInstruction,
                ...(hop < maxHops
                  ? {
                      tools: [
                        {
                          functionDeclarations: params.tools.map((t) => ({
                            name: t.name,
                            description: t.description,
                            parameters: t.parameters,
                          })),
                        },
                      ],
                    }
                  : {}),
              },
            }),
          2
        );

        promptTokens += res.usageMetadata?.promptTokenCount ?? 0;
        completionTokens += res.usageMetadata?.candidatesTokenCount ?? 0;
        totalTokens += res.usageMetadata?.totalTokenCount ?? 0;

        const calls = res.functionCalls;
        if (!calls || calls.length === 0 || hop === maxHops) {
          const text = (res.text ?? '').trim();
          if (!text) break;
          return {
            data: text,
            rawText: text,
            provider: 'gemini',
            model: primaryModel,
            promptTokens,
            completionTokens,
            totalTokens: totalTokens || promptTokens + completionTokens,
            estimatedCostUsd: estimateUsdCost('gemini', primaryModel, promptTokens, completionTokens),
            latencyMs: Date.now() - started,
          };
        }

        const modelParts = res.candidates?.[0]?.content?.parts ?? [];
        if (modelParts.length > 0) {
          contents.push({ role: 'model', parts: modelParts as Array<Record<string, unknown>> });
        }

        const fnRespParts: Array<Record<string, unknown>> = [];
        for (const call of calls) {
          const toolName = call.name ?? '';
          const args = (call.args ?? {}) as Record<string, unknown>;
          const toolOut = await params.runTool(toolName, args);
          fnRespParts.push({
            functionResponse: {
              name: toolName,
              response: { result: toolOut },
            },
          });
        }
        contents.push({ role: 'user', parts: fnRespParts });
      }
    } catch {
      // Fall through cleanly to single-shot invokeModel
    }
  }

  if (
    (params.provider === 'openai' ||
      (params.provider.startsWith('custom_') &&
        getCustomProvider(params.provider)?.apiFormat === 'openai_compatible')) &&
    params.tools.length > 0
  ) {
    try {
      const cp = params.provider.startsWith('custom_') ? getCustomProvider(params.provider) : undefined;
      const endpoint = cp
        ? resolveCustomEndpointUrl(cp)
        : new URL('https://api.openai.com/v1/chat/completions');
      if (cp) await assertSafeResolvedDestination(endpoint);
      const headers = cp
        ? buildCustomAuthHeaders(cp)
        : {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${getSecretValue('OPENAI_API_KEY') ?? ''}`,
          };

      const messages: Array<Record<string, unknown>> = [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.prompt },
      ];
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;

      for (let hop = 0; hop < maxHops + 1; hop++) {
        const res = await fetchWithoutRedirects(endpoint.toString(), {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({
            model: params.model,
            messages,
            ...(hop < maxHops
              ? {
                  tools: params.tools.map((t) => ({
                    type: 'function',
                    function: {
                      name: t.name,
                      description: t.description,
                      parameters: t.parameters,
                    },
                  })),
                }
              : {}),
          }),
        });
        if (!res.ok) break;
        const json = (await res.json()) as {
          choices?: Array<{
            message?: {
              content?: string | null;
              tool_calls?: Array<{
                id: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        promptTokens += json.usage?.prompt_tokens ?? 0;
        completionTokens += json.usage?.completion_tokens ?? 0;
        totalTokens += json.usage?.total_tokens ?? 0;

        const msg = json.choices?.[0]?.message;
        const toolCalls = msg?.tool_calls;
        if (!toolCalls || toolCalls.length === 0 || hop === maxHops) {
          const text = (msg?.content ?? '').trim();
          if (!text) break;
          return {
            data: text,
            rawText: text,
            provider: params.provider,
            model: params.model,
            promptTokens,
            completionTokens,
            totalTokens: totalTokens || promptTokens + completionTokens,
            estimatedCostUsd: estimateUsdCost(params.provider, params.model, promptTokens, completionTokens),
            latencyMs: Date.now() - started,
          };
        }

        messages.push({
          role: 'assistant',
          content: msg?.content ?? null,
          tool_calls: toolCalls,
        });
        for (const tc of toolCalls) {
          const fnName = tc.function?.name ?? '';
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(tc.function?.arguments || '{}') as Record<string, unknown>;
          } catch {
            parsedArgs = {};
          }
          const out = await params.runTool(fnName, parsedArgs);
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: out,
          });
        }
      }
    } catch {
      // Fall through cleanly to single-shot invokeModel
    }
  }

  return invokeModel<string>({
    provider: params.provider,
    model: params.model,
    systemInstruction: params.systemInstruction,
    prompt: params.prompt,
  });
}

export { Type };
