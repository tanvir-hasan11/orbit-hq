import { useEffect, useState } from 'react';
import { List, PencilLine } from 'lucide-react';
import type { ProviderCapability } from '../shared/types.ts';

interface ModelPickerFieldProps {
  providerCap: ProviderCapability | undefined;
  value: string;
  onChange: (modelId: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

const CUSTOM_SENTINEL = '__orbit_custom_model_input__';

export function ModelPickerField({
  providerCap,
  value,
  onChange,
  ariaLabel = 'Model ID',
  placeholder = 'e.g., deepseek/deepseek-r1:free',
  className = '',
  disabled = false,
}: ModelPickerFieldProps) {
  const models = providerCap?.models ?? [];
  const matchesPreset = models.some((m) => m.id === value);
  const [customMode, setCustomMode] = useState(!matchesPreset && value.trim().length > 0);

  // Sync mode when switching providers if the new value matches a preset
  useEffect(() => {
    if (models.some((m) => m.id === value)) {
      setCustomMode(false);
    }
  }, [providerCap?.id, value, models]);

  if (customMode) {
    return (
      <div className="flex items-center gap-1.5 min-w-0">
        <input
          type="text"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          aria-label={ariaLabel}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          className={`flex-1 min-w-0 font-mono ${className}`}
        />
        {models.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setCustomMode(false);
              if (!models.some((m) => m.id === value) && models[0]) {
                onChange(models[0].id);
              }
            }}
            title="Choose from saved model list"
            aria-label="Choose from saved model list"
            className="min-h-[40px] min-w-[38px] px-2 rounded-lg bg-[#1B202B] hover:bg-[#252C3B] border border-white/[0.1] text-zinc-300 hover:text-white inline-flex items-center justify-center shrink-0 transition-colors"
          >
            <List className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <select
        value={matchesPreset ? value : models[0]?.id ?? ''}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value === CUSTOM_SENTINEL) {
            setCustomMode(true);
            onChange('');
          } else {
            onChange(e.target.value);
          }
        }}
        aria-label={ariaLabel}
        className={`flex-1 min-w-0 ${className}`}
      >
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label || m.id}
          </option>
        ))}
        <option value={CUSTOM_SENTINEL}>+ Custom Model ID (Type Manually)...</option>
      </select>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setCustomMode(true)}
        title="Type any custom model ID manually"
        aria-label="Type any custom model ID manually"
        className="min-h-[40px] min-w-[38px] px-2 rounded-lg bg-[#1B202B] hover:bg-[#252C3B] border border-white/[0.1] text-[#E8D2A3] hover:text-white inline-flex items-center justify-center shrink-0 transition-colors"
      >
        <PencilLine className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
