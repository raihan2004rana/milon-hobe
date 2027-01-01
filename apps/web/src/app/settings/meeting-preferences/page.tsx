'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { MeetingPreferencesDto, MeetingType } from '@milon-hobe/shared';
import { describePhase08Error, meetingTypeOptions } from '@/components/meetings/meetings-utils';
import { apiRequest } from '@/lib/api-client';

export default function MeetingPreferencesPage() {
  const [prefs, setPrefs] = useState<MeetingPreferencesDto>({
    preferredMeetingType: null,
    preferPublicPlace: true,
    preferredLanguage: 'en',
    accessibilityNotes: null,
    generalScheduleNote: null,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  useEffect(() => {
    async function load() {
      try {
        const data = await apiRequest<MeetingPreferencesDto>('/meetings/preferences');
        setPrefs(data);
      } catch (err) {
        setFeedback({ kind: 'error', message: describePhase08Error(err) });
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await apiRequest<MeetingPreferencesDto>('/meetings/preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          preferredMeetingType: prefs.preferredMeetingType,
          preferPublicPlace: prefs.preferPublicPlace,
          preferredLanguage: prefs.preferredLanguage.trim() || 'en',
          accessibilityNotes: prefs.accessibilityNotes?.trim() || null,
          generalScheduleNote: prefs.generalScheduleNote?.trim() || null,
        }),
      });
      setPrefs(updated);
      setFeedback({ kind: 'success', message: 'Meeting preferences saved.' });
    } catch (err) {
      setFeedback({ kind: 'error', message: describePhase08Error(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2
          className="text-xl font-semibold text-text-primary"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Meeting Preferences
        </h2>
        <p className="mt-1 text-sm text-text-secondary">
          Your preferences for optional, consent-based in-person meetings. Never shared publicly.
        </p>
      </div>

      {feedback ? (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.kind === 'error'
              ? 'border-[#F2C8DC] bg-[#FDF4F8] text-[#8F3764]'
              : 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
          }`}
        >
          {feedback.message}
        </div>
      ) : null}

      {loading ? (
        <p className="text-sm text-text-secondary">Loading preferences...</p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="pref-meeting-type" className="text-xs font-medium text-text-primary">
              Preferred meeting setting
            </label>
            <select
              id="pref-meeting-type"
              name="preferredMeetingType"
              value={prefs.preferredMeetingType ?? ''}
              onChange={(e) =>
                setPrefs((prev) => ({
                  ...prev,
                  preferredMeetingType: (e.target.value || null) as MeetingType | null,
                }))
              }
              className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-secondary px-3 text-sm"
            >
              <option value="">No preference</option>
              {meetingTypeOptions().map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <label
            htmlFor="pref-public-place"
            className="flex min-h-[44px] items-center gap-2.5 text-sm text-text-primary"
          >
            <input
              id="pref-public-place"
              name="preferPublicPlace"
              type="checkbox"
              checked={prefs.preferPublicPlace}
              onChange={(e) =>
                setPrefs((prev) => ({ ...prev, preferPublicPlace: e.target.checked }))
              }
              className="h-4 w-4 accent-[#8064D8]"
            />
            <span>Strongly prefer public places for first meetings</span>
          </label>

          <div className="flex flex-col gap-1">
            <label htmlFor="pref-language" className="text-xs font-medium text-text-primary">
              Preferred language code
            </label>
            <input
              id="pref-language"
              name="preferredLanguage"
              type="text"
              maxLength={16}
              value={prefs.preferredLanguage}
              onChange={(e) => setPrefs((prev) => ({ ...prev, preferredLanguage: e.target.value }))}
              className="min-h-[44px] max-w-xs rounded-lg border border-border-subtle bg-bg-secondary px-3 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="pref-accessibility" className="text-xs font-medium text-text-primary">
              Accessibility notes (optional)
            </label>
            <textarea
              id="pref-accessibility"
              name="accessibilityNotes"
              rows={2}
              maxLength={400}
              value={prefs.accessibilityNotes ?? ''}
              onChange={(e) =>
                setPrefs((prev) => ({ ...prev, accessibilityNotes: e.target.value || null }))
              }
              className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="pref-schedule" className="text-xs font-medium text-text-primary">
              General schedule preference (optional)
            </label>
            <textarea
              id="pref-schedule"
              name="generalScheduleNote"
              rows={2}
              maxLength={400}
              value={prefs.generalScheduleNote ?? ''}
              onChange={(e) =>
                setPrefs((prev) => ({ ...prev, generalScheduleNote: e.target.value || null }))
              }
              placeholder="e.g. Weekend afternoons work best."
              className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg bg-accent-violet-dark px-5 text-sm font-medium text-white disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save preferences'}
          </button>
        </form>
      )}
    </div>
  );
}
