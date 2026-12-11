import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  DownloadCloud,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { ModelPickerField } from './ModelPickerField.tsx';
import type {
  AnySecretSlotId,
  CustomApiFormat,
  CustomSecretSlotId,
  DepartmentConfig,
  DepartmentId,
  EmployeeRecord,
  GovernancePolicy,
  ModelProviderId,
  ProviderCapability,
  SecretSlotStatus,
} from '../shared/types.ts';

interface CustomApiEnginePanelProps {
  providers: ProviderCapability[];
  secretSlots: SecretSlotStatus[];
  governance: GovernancePolicy;
  employees: EmployeeRecord[];
  departments: DepartmentConfig[];
  onSaveCustomProvider: (params: {
    id?: string;
    name: string;
    baseUrl: string;
    apiFormat: CustomApiFormat;
    authEnvVar: CustomSecretSlotId;
    authHeaderName?: 'Authorization' | 'x-api-key' | 'api-key';
    authScheme?: 'Bearer' | 'raw';
    models: string[];
    inputPer1MUsd?: number;
    outputPer1MUsd?: number;
  }) => Promise<unknown>;
  onDeleteCustomProvider: (providerId: string) => Promise<void>;
  onTestCustomProvider: (providerId: string) => Promise<{
    latencyMs: number;
    model: string;
    sampleReply: string;
  }>;
  onApplyProviderToWorkspace: (params: {
    provider: ModelProviderId;
    model: string;
    specialistModel?: string;
    scope: 'all' | DepartmentId;
  }) => Promise<number>;
  onAddProviderModels: (providerId: ModelProviderId, models: string[]) => Promise<string[]>;
  onRemoveProviderModel: (providerId: ModelProviderId, model: string) => Promise<void>;
  onFetchProviderModels: (providerId: ModelProviderId) => Promise<string[]>;
  onSaveSecretSlot: (slot: AnySecretSlotId, value: string) => Promise<void>;
  onDeleteSecretSlot: (slot: AnySecretSlotId) => Promise<void>;
  onUpdateGovernance: (patch: Partial<GovernancePolicy>) => Promise<void>;
}

interface ProviderPreset {
  label: string;
  name: string;
  baseUrl: string;
  apiFormat: CustomApiFormat;
  authEnvVar: CustomSecretSlotId;
  authHeaderName: 'Authorization' | 'x-api-key' | 'api-key';
  authScheme: 'Bearer' | 'raw';
  models: string;
  inRate: string;
  outRate: string;
}

const CUSTOM_PRESETS: ProviderPreset[] = [
  {
    label: 'OpenRouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'OPENROUTER_API_KEY',
    authHeaderName: 'Authorization',
    authScheme: 'Bearer',
    models: 'openai/gpt-4o-mini, deepseek/deepseek-chat, meta-llama/llama-3.3-70b-instruct',
    inRate: '0.20',
    outRate: '0.80',
  },
  {
    label: 'Groq',
    name: 'Groq Cloud',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'GROQ_API_KEY',
    authHeaderName: 'Authorization',
    authScheme: 'Bearer',
    models: 'llama-3.3-70b-versatile, llama-3.1-8b-instant',
    inRate: '0.08',
    outRate: '0.24',
  },
  {
    label: 'DeepSeek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'DEEPSEEK_API_KEY',
    authHeaderName: 'Authorization',
    authScheme: 'Bearer',
    models: 'deepseek-chat, deepseek-reasoner',
    inRate: '0.14',
    outRate: '0.28',
  },
  {
    label: 'Together AI',
    name: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'TOGETHER_API_KEY',
    authHeaderName: 'Authorization',
    authScheme: 'Bearer',
    models: 'meta-llama/Llama-3.3-70B-Instruct-Turbo, Qwen/Qwen2.5-72B-Instruct-Turbo',
    inRate: '0.20',
    outRate: '0.60',
  },
  {
    label: 'Mistral',
    name: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'MISTRAL_API_KEY',
    authHeaderName: 'Authorization',
    authScheme: 'Bearer',
    models: 'mistral-small-latest, mistral-large-latest',
    inRate: '0.20',
    outRate: '0.60',
  },
  {
    label: 'xAI Grok',
    name: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'XAI_API_KEY',
    authHeaderName: 'Authorization',
    authScheme: 'Bearer',
    models: 'grok-3-mini, grok-2-latest',
    inRate: '0.30',
    outRate: '0.50',
  },
  {
    label: 'Fireworks',
    name: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'FIREWORKS_API_KEY',
    authHeaderName: 'Authorization',
    authScheme: 'Bearer',
    models: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    inRate: '0.20',
    outRate: '0.80',
  },
  {
    label: 'Custom HTTPS',
    name: 'My Custom LLM API',
    baseUrl: 'https://api.example.com/v1',
    apiFormat: 'openai_compatible',
    authEnvVar: 'CUSTOM_API_KEY',
    authHeaderName: 'Authorization',
    authScheme: 'Bearer',
    models: 'custom-model-v1',
    inRate: '0.20',
    outRate: '0.80',
  },
];

export function CustomApiEnginePanel({
  providers,
  secretSlots,
  governance,
  employees,
  departments,
  onSaveCustomProvider,
  onDeleteCustomProvider,
  onTestCustomProvider,
  onApplyProviderToWorkspace,
  onAddProviderModels,
  onRemoveProviderModel,
  onFetchProviderModels,
  onSaveSecretSlot,
  onDeleteSecretSlot,
  onUpdateGovernance,
}: CustomApiEnginePanelProps) {
  // In-app API Key Settings Vault state
  const [selectedSecretSlot, setSelectedSecretSlot] = useState<AnySecretSlotId>('GEMINI_API_KEY');
  const [secretInput, setSecretInput] = useState('');
  const [showSecretInput, setShowSecretInput] = useState(false);
  const [savingSecret, setSavingSecret] = useState(false);
  const [secretNotice, setSecretNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  // Full-project engine switcher state
  const [applyProvider, setApplyProvider] = useState<ModelProviderId>(governance.defaultProvider);
  const [applyModel, setApplyModel] = useState(governance.defaultExecutiveModel);
  const [applyScope, setApplyScope] = useState<'all' | DepartmentId>('all');
  const [applyingAll, setApplyingAll] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState<string | null>(null);

  // Automatic failover state
  const [fallbackEnabled, setFallbackEnabled] = useState(Boolean(governance.autoFallbackEnabled));
  const [fallbackProvider, setFallbackProvider] = useState<ModelProviderId | ''>(
    governance.fallbackProvider ?? ''
  );
  const [fallbackModel, setFallbackModel] = useState(governance.fallbackModel ?? '');
  const [savingFallback, setSavingFallback] = useState(false);

  // Add Custom API Provider form state
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiFormat, setApiFormat] = useState<CustomApiFormat>('openai_compatible');
  const [authEnvVar, setAuthEnvVar] = useState<CustomSecretSlotId>('CUSTOM_API_KEY');
  const [authHeaderName, setAuthHeaderName] = useState<'Authorization' | 'x-api-key' | 'api-key'>(
    'Authorization'
  );
  const [authScheme, setAuthScheme] = useState<'Bearer' | 'raw'>('Bearer');
  const [modelsText, setModelsText] = useState('');
  const [inRate, setInRate] = useState('0.20');
  const [outRate, setOutRate] = useState('0.80');
  const [savingCustom, setSavingCustom] = useState(false);
  const [formNotice, setFormNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Per-provider test results, manual model inputs, and live model discovery
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});
  const [newModelDrafts, setNewModelDrafts] = useState<Record<string, string>>({});
  const [addingModelFor, setAddingModelFor] = useState<string | null>(null);
  const [fetchingModelsFor, setFetchingModelsFor] = useState<string | null>(null);
  const [fetchedCatalog, setFetchedCatalog] = useState<Record<string, string[]>>({});
  const [catalogSearch, setCatalogSearch] = useState<Record<string, string>>({});
  const [catalogError, setCatalogError] = useState<Record<string, string>>({});

  useEffect(() => {
    setApplyProvider(governance.defaultProvider);
    setApplyModel(governance.defaultExecutiveModel);
    setFallbackEnabled(Boolean(governance.autoFallbackEnabled));
    setFallbackProvider(governance.fallbackProvider ?? '');
    setFallbackModel(governance.fallbackModel ?? '');
  }, [
    governance.defaultProvider,
    governance.defaultExecutiveModel,
    governance.autoFallbackEnabled,
    governance.fallbackProvider,
    governance.fallbackModel,
  ]);

  const activeApplyCap = useMemo(
    () => providers.find((p) => p.id === applyProvider) ?? providers[0],
    [providers, applyProvider]
  );

  const activeFallbackCap = useMemo(
    () => providers.find((p) => p.id === fallbackProvider) ?? undefined,
    [providers, fallbackProvider]
  );

  const workerCountOnDefault = useMemo(
    () => employees.filter((e) => e.modelProvider === governance.defaultProvider).length,
    [employees, governance.defaultProvider]
  );

  const activeDefaultProvName =
    providers.find((p) => p.id === governance.defaultProvider)?.name ?? governance.defaultProvider;

  const selectedSlotInfo = useMemo(
    () => secretSlots.find((s) => s.envVar === authEnvVar),
    [secretSlots, authEnvVar]
  );

  const writableSecretSlots = useMemo(
    () => secretSlots.filter((s) => s.envVar !== 'NONE'),
    [secretSlots]
  );

  const customBindableSlots = useMemo(
    () =>
      secretSlots.filter(
        (s) =>
          s.envVar !== 'GEMINI_API_KEY' &&
          s.envVar !== 'OPENAI_API_KEY' &&
          s.envVar !== 'ANTHROPIC_API_KEY' &&
          s.envVar !== 'OLLAMA_BASE_URL'
      ),
    [secretSlots]
  );

  const jumpToApiKeySettings = (slot: AnySecretSlotId) => {
    setSelectedSecretSlot(slot);
    setSecretNotice(null);
    document.getElementById('orbit-api-keys-settings')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  const handleSaveSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secretInput.trim() || savingSecret) return;
    setSavingSecret(true);
    setSecretNotice(null);
    try {
      await onSaveSecretSlot(selectedSecretSlot, secretInput.trim());
      setSecretInput('');
      setSecretNotice({
        tone: 'ok',
        text: `${selectedSecretSlot} saved on server! Select your model below and click Apply.`,
      });
    } catch (err: unknown) {
      setSecretNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to save API key.',
      });
    } finally {
      setSavingSecret(false);
    }
  };

  const applyPreset = (preset: ProviderPreset) => {
    setName(preset.name);
    setBaseUrl(preset.baseUrl);
    setApiFormat(preset.apiFormat);
    setAuthEnvVar(preset.authEnvVar);
    setAuthHeaderName(preset.authHeaderName);
    setAuthScheme(preset.authScheme);
    setModelsText(preset.models);
    setInRate(preset.inRate);
    setOutRate(preset.outRate);
    setFormNotice(null);
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCustom) return;
    setFormNotice(null);
    const parsedModels = modelsText
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!name.trim() || !baseUrl.trim() || parsedModels.length === 0) {
      setFormNotice({
        tone: 'err',
        text: 'Enter a provider name, HTTPS base URL, and at least one model ID.',
      });
      return;
    }

    setSavingCustom(true);
    try {
      await onSaveCustomProvider({
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        apiFormat,
        authEnvVar,
        authHeaderName,
        authScheme,
        models: parsedModels,
        inputPer1MUsd: Number(inRate) || 0,
        outputPer1MUsd: Number(outRate) || 0,
      });
      setFormNotice({
        tone: 'ok',
        text: `"${name.trim()}" registered! You can now add more models, test it, or apply it to all 104 AI workers.`,
      });
      setName('');
      setBaseUrl('');
      setModelsText('');
    } catch (err: unknown) {
      setFormNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to save custom API provider.',
      });
    } finally {
      setSavingCustom(false);
    }
  };

  const handleApplyToWorkspace = async (
    targetProvider: ModelProviderId,
    targetModel: string,
    scope: 'all' | DepartmentId
  ) => {
    const cleanModel = targetModel.trim();
    if (applyingAll || !cleanModel) return;
    setApplyingAll(true);
    setApplyFeedback(null);
    try {
      // Auto-register the custom model ID on this provider if it isn't in its saved list yet
      const cap = providers.find((p) => p.id === targetProvider);
      if (cap && !cap.models.some((m) => m.id === cleanModel)) {
        await onAddProviderModels(targetProvider, [cleanModel]).catch(() => {});
      }

      const count = await onApplyProviderToWorkspace({
        provider: targetProvider,
        model: cleanModel,
        scope,
      });
      const pName = cap?.name ?? targetProvider;
      setApplyFeedback(
        scope === 'all'
          ? `Full project switched! All ${count} AI workers & default engine now run on ${pName} (${cleanModel}).`
          : `Updated ${count} AI workers in ${scope.toUpperCase()} to ${pName} (${cleanModel}).`
      );
    } catch {
      // Error banner is handled globally by useOrbitOffice
    } finally {
      setApplyingAll(false);
    }
  };

  const handleSaveFallback = async () => {
    setSavingFallback(true);
    try {
      const cleanFallbackModel = fallbackModel.trim();
      if (fallbackEnabled && fallbackProvider && cleanFallbackModel) {
        const cap = providers.find((p) => p.id === fallbackProvider);
        if (cap && !cap.models.some((m) => m.id === cleanFallbackModel)) {
          await onAddProviderModels(fallbackProvider, [cleanFallbackModel]).catch(() => {});
        }
      }
      await onUpdateGovernance({
        autoFallbackEnabled: fallbackEnabled,
        fallbackProvider: fallbackEnabled ? fallbackProvider : '',
        fallbackModel: fallbackEnabled ? cleanFallbackModel : '',
      });
    } finally {
      setSavingFallback(false);
    }
  };

  const handleTest = async (providerId: string) => {
    setTestingId(providerId);
    try {
      const res = await onTestCustomProvider(providerId);
      setTestResults((prev) => ({
        ...prev,
        [providerId]: {
          ok: true,
          text: `Connected (${res.latencyMs}ms · ${res.model}): "${res.sampleReply}"`,
        },
      }));
    } catch (err: unknown) {
      setTestResults((prev) => ({
        ...prev,
        [providerId]: {
          ok: false,
          text: err instanceof Error ? err.message : 'Connection failed.',
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleAddInlineModels = async (providerId: ModelProviderId) => {
    const raw = (newModelDrafts[providerId] ?? '').trim();
    if (!raw || addingModelFor === providerId) return;
    const models = raw
      .split(/[,\n]+/)
      .map((m) => m.trim())
      .filter(Boolean);
    if (models.length === 0) return;

    setAddingModelFor(providerId);
    try {
      await onAddProviderModels(providerId, models);
      setNewModelDrafts((prev) => ({ ...prev, [providerId]: '' }));
      // If user is currently targeting this provider, immediately select the newly added model
      if (applyProvider === providerId) {
        setApplyModel(models[0]);
      }
    } finally {
      setAddingModelFor(null);
    }
  };

  const handleFetchCatalog = async (providerId: ModelProviderId) => {
    setFetchingModelsFor(providerId);
    setCatalogError((prev) => ({ ...prev, [providerId]: '' }));
    try {
      const models = await onFetchProviderModels(providerId);
      setFetchedCatalog((prev) => ({ ...prev, [providerId]: models }));
    } catch (err: unknown) {
      setCatalogError((prev) => ({
        ...prev,
        [providerId]: err instanceof Error ? err.message : 'Unable to fetch models.',
      }));
    } finally {
      setFetchingModelsFor(null);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Section 0: Direct In-App API Keys & Settings Vault */}
      <div
        id="orbit-api-keys-settings"
        className="bg-[#141820] border border-[#7CA2F0]/35 rounded-xl p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <h2 className="font-display text-sm sm:text-base font-semibold text-white inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#C9A461] shrink-0" />
              <span>API Keys & Settings (Gemini / OpenAI / Custom)</span>
            </h2>
            <p className="text-xs text-zinc-400">
              Add your API keys right here — stored encrypted-in-database on the server and never
              exposed back to browsers.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-md bg-[#0A0C10] border border-white/[0.08] text-[11px] font-mono text-zinc-300">
            {writableSecretSlots.filter((s) => s.configured).length} / {writableSecretSlots.length}{' '}
            Configured
          </span>
        </div>

        {/* Quick Slot Chips */}
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              'GEMINI_API_KEY',
              'OPENAI_API_KEY',
              'ANTHROPIC_API_KEY',
              'OPENROUTER_API_KEY',
              'GROQ_API_KEY',
              'DEEPSEEK_API_KEY',
              'CUSTOM_API_KEY',
            ] as AnySecretSlotId[]
          ).map((slotId) => {
            const info = writableSecretSlots.find((s) => s.envVar === slotId);
            const active = selectedSecretSlot === slotId;
            return (
              <button
                key={slotId}
                type="button"
                onClick={() => {
                  setSelectedSecretSlot(slotId);
                  setSecretNotice(null);
                }}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11px] font-mono inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[#F3F4F6] text-[#0A0C10] border-white font-semibold'
                    : info?.configured
                      ? 'bg-emerald-500/12 text-emerald-200 border-emerald-500/30 hover:bg-emerald-500/20'
                      : 'bg-[#0A0C10] text-zinc-300 border-white/[0.1] hover:border-white/[0.25]'
                }`}
              >
                <span>{slotId}</span>
                {info?.configured && <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSaveSecret} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <label className="md:col-span-4 block space-y-1">
            <span className="text-[11px] text-zinc-400">Secret Key Slot</span>
            <select
              value={selectedSecretSlot}
              onChange={(e) => setSelectedSecretSlot(e.target.value as AnySecretSlotId)}
              aria-label="Select API key slot"
              className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 font-mono text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
            >
              {writableSecretSlots.map((slot) => (
                <option key={slot.envVar} value={slot.envVar}>
                  {slot.label} {slot.configured ? '✓' : ''}
                </option>
              ))}
            </select>
          </label>

          <div className="md:col-span-5 block space-y-1">
            <span className="text-[11px] text-zinc-400">
              {selectedSecretSlot === 'OLLAMA_BASE_URL' ? 'HTTPS / Local URL' : 'Paste Secret API Key'}
            </span>
            <div className="relative flex items-center">
              <input
                type={showSecretInput ? 'text' : 'password'}
                value={secretInput}
                onChange={(e) => setSecretInput(e.target.value)}
                placeholder={
                  selectedSecretSlot === 'GEMINI_API_KEY'
                    ? 'AIza...'
                    : selectedSecretSlot === 'OLLAMA_BASE_URL'
                      ? 'https://your-ollama-tunnel.example.com'
                      : 'sk-...'
                }
                autoComplete="off"
                className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg pl-3 pr-10 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
              />
              <button
                type="button"
                onClick={() => setShowSecretInput((v) => !v)}
                aria-label={showSecretInput ? 'Hide API key' : 'Show API key'}
                className="absolute right-2 p-1.5 text-zinc-400 hover:text-zinc-200"
              >
                {showSecretInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="md:col-span-3 flex gap-2">
            <button
              type="submit"
              disabled={savingSecret || secretInput.trim().length < 4}
              className="flex-1 min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-lg bg-[#F3F4F6] hover:bg-white disabled:opacity-45 text-[#0A0C10] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              {savingSecret ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
              <span>Save Key</span>
            </button>
          </div>
        </form>

        {secretNotice && (
          <div
            className={`p-3 rounded-lg text-xs border ${
              secretNotice.tone === 'ok'
                ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-500/12 border-rose-500/30 text-rose-200'
            }`}
          >
            {secretNotice.text}
          </div>
        )}

        {/* Active Configured Secrets Summary */}
        {writableSecretSlots.some((s) => s.configured) && (
          <div className="flex flex-wrap gap-2 pt-1">
            {writableSecretSlots
              .filter((s) => s.configured)
              .map((s) => (
                <div
                  key={s.envVar}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#0A0C10] border border-emerald-500/30 text-[11px]"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="font-mono text-zinc-100">{s.envVar}</span>
                  {s.maskedPreview && <span className="font-mono text-zinc-400">{s.maskedPreview}</span>}
                  <span className="text-[10px] text-zinc-500">
                    ({s.source === 'env' ? 'Env' : 'Vault'})
                  </span>
                  {s.source === 'vault' && (
                    <button
                      type="button"
                      onClick={() => void onDeleteSecretSlot(s.envVar)}
                      title={`Remove ${s.envVar}`}
                      className="text-zinc-500 hover:text-rose-300 p-0.5"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
          </div>
        )}
      </div>

      {/* Top Row: Full-Project Engine Switcher + Automatic Failover */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        {/* Left: Workspace-Wide Active Engine Switcher */}
        <div className="lg:col-span-7 bg-[#141820] border border-[#C9A461]/30 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <h2 className="font-display text-sm sm:text-base font-semibold text-white inline-flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#C9A461] shrink-0" />
                <span>Full-Project AI Engine (All 104 Workers)</span>
              </h2>
              <p className="text-xs text-zinc-400">
                Choose a saved model OR tap the pencil icon to type any custom model ID (e.g.
                OpenRouter <span className="font-mono text-zinc-300">deepseek/deepseek-r1:free</span>).
              </p>
            </div>
            <div className="px-2.5 py-1.5 rounded-lg bg-[#0A0C10] border border-white/[0.08] text-[11px] font-mono text-emerald-300 shrink-0 max-w-full truncate">
              Active: {activeDefaultProvName} · {governance.defaultExecutiveModel} ({workerCountOnDefault}/{employees.length})
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Target AI Provider</span>
              <select
                value={applyProvider}
                onChange={(e) => {
                  const next = e.target.value as ModelProviderId;
                  setApplyProvider(next);
                  const first = providers.find((p) => p.id === next)?.models[0]?.id;
                  if (first) setApplyModel(first);
                }}
                className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.configured ? '(Ready)' : '(Secret Needed)'}
                  </option>
                ))}
              </select>
            </label>

            <div className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Model ID (Select or Type Any)</span>
              <ModelPickerField
                providerCap={activeApplyCap}
                value={applyModel}
                onChange={setApplyModel}
                ariaLabel="Target model ID"
                placeholder="e.g., deepseek/deepseek-r1:free"
                className="min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              />
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Apply Scope</span>
              <select
                value={applyScope}
                onChange={(e) => setApplyScope(e.target.value as 'all' | DepartmentId)}
                className="w-full min-h-[44px] sm:min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                <option value="all">Full Project (All 104 Workers)</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    Only {d.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <button
              type="button"
              disabled={applyingAll || !activeApplyCap?.configured || !applyModel.trim()}
              onClick={() => void handleApplyToWorkspace(applyProvider, applyModel, applyScope)}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[#C9A461] hover:bg-[#D8B472] disabled:opacity-45 text-[#0A0C10] text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              {applyingAll ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Zap className="w-4 h-4" />
              )}
              <span>
                {applyScope === 'all'
                  ? 'Run Full Project on Selected API'
                  : `Apply to ${applyScope.toUpperCase()} Team`}
              </span>
            </button>
            {!activeApplyCap?.configured && (
              <p className="text-[11px] text-amber-300 flex flex-wrap items-center gap-1.5">
                <span>Missing key:</span>
                <code className="font-mono bg-amber-500/15 px-1.5 py-0.5 rounded">
                  {activeApplyCap?.authEnvVar ||
                    (activeApplyCap?.id === 'openai'
                      ? 'OPENAI_API_KEY'
                      : activeApplyCap?.id === 'anthropic'
                        ? 'ANTHROPIC_API_KEY'
                        : activeApplyCap?.id === 'local'
                          ? 'OLLAMA_BASE_URL'
                          : 'GEMINI_API_KEY')}
                </code>
                <button
                  type="button"
                  onClick={() =>
                    jumpToApiKeySettings(
                      (activeApplyCap?.authEnvVar && activeApplyCap.authEnvVar !== 'NONE'
                        ? activeApplyCap.authEnvVar
                        : activeApplyCap?.id === 'openai'
                          ? 'OPENAI_API_KEY'
                          : activeApplyCap?.id === 'anthropic'
                            ? 'ANTHROPIC_API_KEY'
                            : activeApplyCap?.id === 'local'
                              ? 'OLLAMA_BASE_URL'
                              : 'GEMINI_API_KEY') as AnySecretSlotId
                    )
                  }
                  className="underline text-[#C9A461] hover:text-white font-medium"
                >
                  Set Key Above ↑
                </button>
              </p>
            )}
          </div>

          {applyFeedback && (
            <div className="p-3 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{applyFeedback}</span>
            </div>
          )}
        </div>

        {/* Right: Automatic Cross-Provider Failover */}
        <div className="lg:col-span-5 bg-[#141820] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-3.5">
          <div className="space-y-1">
            <h3 className="font-display text-sm font-semibold text-zinc-100 inline-flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-emerald-400" />
              <span>Zero-Downtime Auto Failover</span>
            </h3>
            <p className="text-xs text-zinc-400">
              If your primary API hits high demand (503) or rate limits (429), automatically route
              workers to a backup provider.
            </p>
          </div>

          <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-[#0A0C10] border border-white/[0.08] cursor-pointer min-h-[42px]">
            <span className="text-xs text-zinc-200">Enable automatic backup API failover</span>
            <input
              type="checkbox"
              checked={fallbackEnabled}
              onChange={(e) => setFallbackEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#C9A461] shrink-0"
            />
          </label>

          {fallbackEnabled && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={fallbackProvider}
                onChange={(e) => {
                  const next = e.target.value as ModelProviderId | '';
                  setFallbackProvider(next);
                  const first = providers.find((p) => p.id === next)?.models[0]?.id ?? '';
                  setFallbackModel(first);
                }}
                aria-label="Backup provider"
                className="min-h-[42px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-100"
              >
                <option value="">Select backup API...</option>
                {providers
                  .filter((p) => p.configured)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>

              <ModelPickerField
                providerCap={activeFallbackCap}
                value={fallbackModel}
                onChange={setFallbackModel}
                disabled={!activeFallbackCap}
                ariaLabel="Backup model"
                placeholder="Type backup model ID..."
                className="min-h-[42px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-100 disabled:opacity-45"
              />
            </div>
          )}

          <button
            type="button"
            disabled={savingFallback || (fallbackEnabled && (!fallbackProvider || !fallbackModel.trim()))}
            onClick={() => void handleSaveFallback()}
            className="w-full min-h-[40px] rounded-lg bg-[#1B202B] hover:bg-[#232938] disabled:opacity-45 border border-white/[0.08] text-xs font-medium text-zinc-100 transition-colors"
          >
            {savingFallback ? 'Saving Failover...' : 'Save Failover Policy'}
          </button>
        </div>
      </div>

      {/* Bottom Row: Add Any Custom API Form + Connected Providers Directory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Add Custom API Form */}
        <form
          onSubmit={handleSaveCustom}
          className="lg:col-span-5 bg-[#141820] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-4"
        >
          <div className="space-y-1">
            <h3 className="font-display text-sm font-semibold text-zinc-100 inline-flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#7CA2F0]" />
              <span>Add Any Custom AI API Provider</span>
            </h3>
            <p className="text-xs text-zinc-400">
              Connect OpenRouter, Groq, DeepSeek, Together, Mistral, xAI Grok, Fireworks, or any
              HTTPS OpenAI/Anthropic/JSON AI endpoint.
            </p>
          </div>

          {/* Quick-Fill Presets */}
          <div className="flex flex-wrap gap-1.5">
            {CUSTOM_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset)}
                className="min-h-[32px] px-2.5 py-1 rounded-md bg-[#1B202B] hover:bg-[#242B3A] border border-white/[0.07] text-[11px] text-zinc-300 hover:text-white inline-flex items-center gap-1 transition-colors"
              >
                <Sparkles className="w-3 h-3 text-[#C9A461]" />
                <span>{preset.label}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Provider Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                placeholder="e.g., DeepSeek Cloud"
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">API Protocol Format</span>
              <select
                value={apiFormat}
                onChange={(e) => {
                  const fmt = e.target.value as CustomApiFormat;
                  setApiFormat(fmt);
                  if (fmt === 'anthropic_compatible') {
                    setAuthHeaderName('x-api-key');
                    setAuthScheme('raw');
                  } else {
                    setAuthHeaderName('Authorization');
                    setAuthScheme('Bearer');
                  }
                }}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-[#C9A461]/75"
              >
                <option value="openai_compatible">OpenAI-Compatible (/chat/completions)</option>
                <option value="anthropic_compatible">Anthropic-Compatible (/messages)</option>
                <option value="custom_json">Generic Custom JSON POST API</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">HTTPS API Base URL</span>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://openrouter.ai/api/v1"
              className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 font-mono text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Model IDs (comma-separated)</span>
            <input
              type="text"
              value={modelsText}
              onChange={(e) => setModelsText(e.target.value)}
              placeholder="deepseek/deepseek-r1:free, anthropic/claude-3.7-sonnet"
              className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 font-mono text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/75"
            />
          </label>

          {/* Secure Server-Side Secret Slot Binding */}
          <div className="p-3 rounded-lg bg-[#0A0C10] border border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#C9A461]" />
                <span>Server Secret Binding</span>
              </span>
              <span
                className={`text-[11px] font-medium ${
                  selectedSlotInfo?.configured ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {selectedSlotInfo?.configured ? 'Ready on Server' : 'Key Not Set Yet'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={authEnvVar}
                onChange={(e) => setAuthEnvVar(e.target.value as CustomSecretSlotId)}
                aria-label="Server secret variable"
                className="w-full min-h-[42px] bg-[#141820] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-100"
              >
                {customBindableSlots.map((slot) => (
                  <option key={slot.envVar} value={slot.envVar}>
                    {slot.envVar} {slot.configured ? '✓' : '(not set)'}
                  </option>
                ))}
              </select>

              <select
                value={`${authHeaderName}:${authScheme}`}
                onChange={(e) => {
                  const [hdr, sch] = e.target.value.split(':');
                  setAuthHeaderName(hdr as 'Authorization' | 'x-api-key' | 'api-key');
                  setAuthScheme(sch as 'Bearer' | 'raw');
                }}
                aria-label="Auth header style"
                disabled={authEnvVar === 'NONE'}
                className="w-full min-h-[42px] bg-[#141820] border border-white/[0.1] rounded-lg px-2.5 text-base sm:text-xs text-zinc-100 disabled:opacity-45"
              >
                <option value="Authorization:Bearer">Header: Authorization: Bearer</option>
                <option value="x-api-key:raw">Header: x-api-key</option>
                <option value="api-key:raw">Header: api-key</option>
              </select>
            </div>

            <p className="text-[11px] text-zinc-400 leading-relaxed flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                API keys stay strictly on the server.{' '}
                {authEnvVar !== 'NONE' && (
                  <>
                    Paste <code className="font-mono text-zinc-200">{authEnvVar}</code> in the{' '}
                    <button
                      type="button"
                      onClick={() => jumpToApiKeySettings(authEnvVar)}
                      className="underline text-[#C9A461] hover:text-white font-semibold"
                    >
                      API Keys & Settings
                    </button>{' '}
                    box at the top of this page.
                  </>
                )}
              </span>
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Input $/1M tokens</span>
              <input
                type="number"
                step="0.01"
                min="0"
                max="500"
                value={inRate}
                onChange={(e) => setInRate(e.target.value)}
                className="w-full min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 font-mono text-xs text-zinc-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Output $/1M tokens</span>
              <input
                type="number"
                step="0.01"
                min="0"
                max="500"
                value={outRate}
                onChange={(e) => setOutRate(e.target.value)}
                className="w-full min-h-[40px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-3 font-mono text-xs text-zinc-100"
              />
            </label>
          </div>

          {formNotice && (
            <div
              className={`p-3 rounded-lg text-xs border ${
                formNotice.tone === 'ok'
                  ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-500/12 border-rose-500/30 text-rose-200'
              }`}
            >
              {formNotice.text}
            </div>
          )}

          <button
            type="submit"
            disabled={savingCustom}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0A0C10] bg-[#F3F4F6] hover:bg-white disabled:opacity-40 rounded-lg transition-colors"
          >
            {savingCustom ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            <span>{savingCustom ? 'Registering...' : 'Add Custom AI Provider'}</span>
          </button>
        </form>

        {/* Registered Providers List with Custom Model Adder & Live Catalog Discovery */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-zinc-200">
              All AI Providers & Custom Models ({providers.length})
            </h3>
            <span className="text-[11px] text-zinc-400">
              {providers.filter((p) => p.configured).length} ready
            </span>
          </div>

          <div className="space-y-3">
            {providers.map((p) => {
              const isDefault = governance.defaultProvider === p.id;
              const testRes = testResults[p.id];
              const assignedCount = employees.filter((e) => e.modelProvider === p.id).length;
              const canFetchLive =
                p.configured &&
                (p.id === 'openai' ||
                  p.id === 'local' ||
                  (p.isCustom && p.apiFormat !== 'custom_json'));
              const liveList = fetchedCatalog[p.id];
              const searchQ = (catalogSearch[p.id] ?? '').trim().toLowerCase();
              const filteredLive = liveList
                ? liveList
                    .filter((m) => (!searchQ ? true : m.toLowerCase().includes(searchQ)))
                    .slice(0, 30)
                : [];
              const existingSet = new Set(p.models.map((m) => m.id));

              return (
                <div
                  key={p.id}
                  className={`bg-[#141820] border rounded-xl p-3.5 sm:p-4 space-y-3 ${
                    isDefault ? 'border-[#C9A461]/55' : 'border-white/[0.08]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-semibold text-zinc-100 truncate">{p.name}</h4>
                        {p.isCustom && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#7CA2F0]/15 text-[#9EC0FF] border border-[#7CA2F0]/30">
                            CUSTOM
                          </span>
                        )}
                        {isDefault && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#C9A461]/15 text-[#F2D399] border border-[#C9A461]/35">
                            WORKSPACE DEFAULT
                          </span>
                        )}
                      </div>
                      {p.baseUrl && (
                        <p className="text-[11px] font-mono text-zinc-400 break-all">{p.baseUrl}</p>
                      )}
                      <p className="text-[11px] text-zinc-400">
                        <span className={p.configured ? 'text-emerald-400' : 'text-amber-300'}>
                          {p.configured ? 'Connected' : 'Secret Required'}
                        </span>
                        {p.authEnvVar && (
                          <>
                            {' · '}
                            <span className="font-mono text-zinc-300">{p.authEnvVar}</span>
                          </>
                        )}
                        {' · '}
                        <span className="font-mono tabular-nums">{assignedCount} workers</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      {canFetchLive && (
                        <button
                          type="button"
                          disabled={fetchingModelsFor === p.id}
                          onClick={() => void handleFetchCatalog(p.id)}
                          title="Load live available models from this API"
                          className="min-h-[34px] px-2.5 py-1 rounded-md bg-[#1B202B] hover:bg-[#242B3A] border border-white/[0.08] text-[11px] text-[#9EC0FF] inline-flex items-center gap-1 transition-colors"
                        >
                          {fetchingModelsFor === p.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <DownloadCloud className="w-3 h-3" />
                          )}
                          <span>Browse Models</span>
                        </button>
                      )}
                      {p.isCustom && (
                        <button
                          type="button"
                          disabled={testingId === p.id || !p.configured}
                          onClick={() => void handleTest(p.id)}
                          title="Test live connection"
                          className="min-h-[34px] px-2.5 py-1 rounded-md bg-[#1B202B] hover:bg-[#242B3A] disabled:opacity-40 border border-white/[0.08] text-[11px] text-zinc-200 inline-flex items-center gap-1"
                        >
                          {testingId === p.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Activity className="w-3 h-3 text-emerald-400" />
                          )}
                          <span>Test</span>
                        </button>
                      )}
                      {p.isCustom && !p.fromEnv && (
                        <button
                          type="button"
                          onClick={() => void onDeleteCustomProvider(p.id)}
                          title="Remove custom provider"
                          aria-label={`Remove ${p.name}`}
                          className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md bg-[#1B202B]/80 text-zinc-400 hover:text-[#D9535F] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Interactive Model Chips (tap to select, × to remove) */}
                  <div className="flex flex-wrap gap-1.5">
                    {p.models.map((m) => {
                      const isActiveSelection =
                        applyProvider === p.id && applyModel === m.id;
                      const canRemove =
                        (p.isCustom && p.models.length > 1) ||
                        (!p.isCustom && m.label.includes('(Custom)'));
                      return (
                        <div
                          key={m.id}
                          className={`inline-flex items-center rounded-lg border text-[11px] font-mono overflow-hidden ${
                            isActiveSelection
                              ? 'bg-[#C9A461]/20 border-[#C9A461]/60 text-[#F6DFB0]'
                              : 'bg-[#0A0C10] border-white/[0.08] text-zinc-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setApplyProvider(p.id);
                              setApplyModel(m.id);
                            }}
                            title="Select this model in the Full-Project Engine switcher"
                            className="px-2 py-1 hover:text-white transition-colors truncate max-w-[230px]"
                          >
                            {m.id}
                          </button>
                          {canRemove && (
                            <button
                              type="button"
                              onClick={() => void onRemoveProviderModel(p.id, m.id)}
                              title={`Remove ${m.id}`}
                              aria-label={`Remove ${m.id}`}
                              className="px-1.5 py-1 text-zinc-500 hover:text-rose-400 hover:bg-white/[0.05] border-l border-white/[0.06]"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Inline Manual Custom Model Adder for THIS Provider */}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newModelDrafts[p.id] ?? ''}
                      onChange={(e) =>
                        setNewModelDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddInlineModels(p.id);
                        }
                      }}
                      placeholder={`Add any model ID for ${p.name} (e.g. deepseek/deepseek-r1:free)...`}
                      spellCheck={false}
                      className="flex-1 min-w-0 min-h-[38px] bg-[#0A0C10] border border-white/[0.1] rounded-lg px-2.5 font-mono text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#C9A461]/70"
                    />
                    <button
                      type="button"
                      disabled={
                        addingModelFor === p.id || !(newModelDrafts[p.id] ?? '').trim()
                      }
                      onClick={() => void handleAddInlineModels(p.id)}
                      className="min-h-[38px] px-3 rounded-lg bg-[#1F2533] hover:bg-[#2A3245] disabled:opacity-40 border border-white/[0.08] text-xs font-medium text-zinc-100 inline-flex items-center gap-1 shrink-0 transition-colors"
                    >
                      {addingModelFor === p.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5 text-[#C9A461]" />
                      )}
                      <span>Add Model</span>
                    </button>
                  </div>

                  {/* Live Catalog Picker (when user taps "Browse Models") */}
                  {catalogError[p.id] && (
                    <p className="text-[11px] text-rose-300">{catalogError[p.id]}</p>
                  )}
                  {liveList && (
                    <div className="p-2.5 rounded-lg bg-[#0A0C10] border border-white/[0.08] space-y-2">
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={catalogSearch[p.id] ?? ''}
                            onChange={(e) =>
                              setCatalogSearch((prev) => ({ ...prev, [p.id]: e.target.value }))
                            }
                            placeholder={`Search ${liveList.length} live models (e.g., free, claude, qwen)...`}
                            className="w-full min-h-[36px] bg-[#141820] border border-white/[0.1] rounded-lg pl-8 pr-2.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setFetchedCatalog((prev) => {
                              const next = { ...prev };
                              delete next[p.id];
                              return next;
                            })
                          }
                          aria-label="Close live model browser"
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-[#141820] text-zinc-400 hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="max-h-44 overflow-y-auto divide-y divide-white/[0.05]">
                        {filteredLive.length === 0 ? (
                          <p className="text-[11px] text-zinc-500 py-2 text-center">
                            No matching models found. You can still type any model ID above.
                          </p>
                        ) : (
                          filteredLive.map((modelId) => {
                            const alreadyAdded = existingSet.has(modelId);
                            return (
                              <div
                                key={modelId}
                                className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                              >
                                <span className="font-mono text-zinc-200 truncate">{modelId}</span>
                                <button
                                  type="button"
                                  disabled={alreadyAdded}
                                  onClick={() => {
                                    void onAddProviderModels(p.id, [modelId]);
                                    setApplyProvider(p.id);
                                    setApplyModel(modelId);
                                  }}
                                  className="min-h-[28px] px-2 rounded bg-[#1B2230] hover:bg-[#263044] disabled:opacity-45 text-zinc-100 shrink-0"
                                >
                                  {alreadyAdded ? 'Added' : '+ Add'}
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}

                  {testRes && (
                    <div
                      className={`p-2.5 rounded-lg text-[11px] border ${
                        testRes.ok
                          ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                          : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                      }`}
                    >
                      {testRes.text}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
