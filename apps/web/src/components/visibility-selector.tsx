'use client';

import type { ProfileVisibility } from '@milon-hobe/shared';

interface VisibilitySelectorProps {
  value: ProfileVisibility;
  onChange: (value: ProfileVisibility) => void;
  disabled?: boolean;
}

const OPTIONS: Array<{
  value: ProfileVisibility;
  title: string;
  description: string;
}> = [
  {
    value: 'HIDDEN',
    title: 'Hidden (Recommended default)',
    description:
      'Only you can view your profile via settings. Not discoverable or publicly listed.',
  },
  {
    value: 'SIGNED_IN_ONLY',
    title: 'Signed-in members only',
    description: 'Visible only to authenticated Milon Hobe members with active accounts.',
  },
  {
    value: 'PUBLIC',
    title: 'Public',
    description: 'Visible at your /u/handle page using only the public fields you choose to share.',
  },
];

export function VisibilitySelector({ value, onChange, disabled = false }: VisibilitySelectorProps) {
  return (
    <fieldset className="flex flex-col gap-3" disabled={disabled}>
      <legend className="text-sm font-medium text-text-primary">Profile visibility</legend>
      {OPTIONS.map((option) => {
        const selected = value === option.value;
        return (
          <label
            key={option.value}
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
              selected
                ? 'border-accent-violet bg-bg-secondary'
                : 'border-border-subtle bg-bg-primary hover:bg-bg-secondary'
            }`}
          >
            <input
              type="radio"
              name="profileVisibility"
              value={option.value}
              checked={selected}
              onChange={() => onChange(option.value)}
              className="mt-1"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium text-text-primary">{option.title}</span>
              <span className="text-xs text-text-secondary">{option.description}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
