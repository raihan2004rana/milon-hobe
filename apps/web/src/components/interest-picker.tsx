'use client';

import { PROFILE_LIMITS, type InterestItem } from '@milon-hobe/shared';

interface InterestPickerProps {
  catalog: InterestItem[];
  selected: string[];
  onChange: (next: string[]) => void;
}

function formatCategory(category: string): string {
  return category
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' & ');
}

export function InterestPicker({ catalog, selected, onChange }: InterestPickerProps) {
  const grouped = catalog.reduce<Record<string, InterestItem[]>>((acc, item) => {
    const bucket = acc[item.category] ?? [];
    bucket.push(item);
    acc[item.category] = bucket;
    return acc;
  }, {});

  function toggle(slug: string) {
    if (selected.includes(slug)) {
      onChange(selected.filter((item) => item !== slug));
      return;
    }
    if (selected.length >= PROFILE_LIMITS.maxInterests) {
      return;
    }
    onChange([...selected, slug]);
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs text-text-secondary">
        Optional — selected {selected.length} of {PROFILE_LIMITS.maxInterests}
      </p>
      {Object.entries(grouped).map(([category, items]) => (
        <fieldset key={category} className="flex flex-col gap-2">
          <legend className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
            {formatCategory(category)}
          </legend>
          <div className="flex flex-wrap gap-2">
            {items.map((item) => {
              const isSelected = selected.includes(item.slug);
              const disabled = !isSelected && selected.length >= PROFILE_LIMITS.maxInterests;
              return (
                <button
                  key={item.slug}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={disabled}
                  onClick={() => toggle(item.slug)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    isSelected
                      ? 'border-accent-violet-dark bg-accent-violet-dark text-white'
                      : 'border-border-subtle bg-bg-primary text-text-primary hover:bg-bg-secondary'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
