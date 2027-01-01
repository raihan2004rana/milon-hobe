'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CURRENT_POLICY_VERSIONS,
  type EmergencyContactDto,
  type EmergencyContactMethod,
} from '@milon-hobe/shared';
import { describePhase08Error } from '@/components/meetings/meetings-utils';
import { apiRequest } from '@/lib/api-client';

export default function EmergencyContactsPage() {
  const [contacts, setContacts] = useState<EmergencyContactDto[]>([]);
  const [label, setLabel] = useState('');
  const [contactMethod, setContactMethod] = useState<EmergencyContactMethod>('EMAIL');
  const [contactValue, setContactValue] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  const loadContacts = useCallback(async () => {
    const rows = await apiRequest<EmergencyContactDto[]>('/emergency-contacts');
    setContacts(rows);
  }, []);

  useEffect(() => {
    async function bootstrap() {
      try {
        await loadContacts();
      } catch (err) {
        setFeedback({ kind: 'error', message: describePhase08Error(err) });
      } finally {
        setLoading(false);
      }
    }
    void bootstrap();
  }, [loadContacts]);

  async function handleAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!consentChecked || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest('/users/me/consents', {
        method: 'POST',
        body: JSON.stringify({
          consentType: 'EMERGENCY_CONTACT_DATA_PROCESSING',
          policyVersion: CURRENT_POLICY_VERSIONS.EMERGENCY_CONTACT_DATA_PROCESSING,
          granted: true,
        }),
      });
      await apiRequest('/emergency-contacts', {
        method: 'POST',
        body: JSON.stringify({
          label: label.trim(),
          contactMethod,
          contactValue: contactValue.trim(),
        }),
      });
      setLabel('');
      setContactValue('');
      setConsentChecked(false);
      await loadContacts();
      setFeedback({ kind: 'success', message: 'Emergency contact saved privately.' });
    } catch (err) {
      setFeedback({ kind: 'error', message: describePhase08Error(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/emergency-contacts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadContacts();
      setFeedback({ kind: 'success', message: 'Emergency contact deleted.' });
    } catch (err) {
      setFeedback({ kind: 'error', message: describePhase08Error(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2
          className="text-xl font-semibold text-text-primary"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Emergency Contacts
        </h2>
        <p className="mt-1 text-sm text-text-secondary">
          Strictly private to your account. Never visible to other users or ordinary moderators.
          Milon Hobe never contacts them or emergency services automatically.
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

      <form
        onSubmit={handleAdd}
        className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-4"
      >
        <h3 className="text-sm font-semibold text-text-primary">Add trusted contact (max 5)</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="ec-label" className="text-xs font-medium text-text-primary">
              Label
            </label>
            <input
              id="ec-label"
              name="label"
              required
              minLength={2}
              maxLength={60}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Sister"
              className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="ec-method" className="text-xs font-medium text-text-primary">
              Method
            </label>
            <select
              id="ec-method"
              name="contactMethod"
              value={contactMethod}
              onChange={(e) => setContactMethod(e.target.value as EmergencyContactMethod)}
              className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-sm"
            >
              <option value="EMAIL">Email</option>
              <option value="PHONE">Phone</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="ec-value" className="text-xs font-medium text-text-primary">
              {contactMethod === 'EMAIL' ? 'Email address' : 'Phone number'}
            </label>
            <input
              id="ec-value"
              name="contactValue"
              required
              minLength={5}
              maxLength={120}
              value={contactValue}
              onChange={(e) => setContactValue(e.target.value)}
              placeholder={contactMethod === 'EMAIL' ? 'name@example.com' : '+1 555 0100'}
              className="min-h-[44px] rounded-lg border border-border-subtle bg-bg-primary px-3 text-sm"
            />
          </div>
        </div>

        <label
          htmlFor="ec-consent"
          className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-text-secondary"
        >
          <input
            id="ec-consent"
            name="emergencyContactConsent"
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
            className="h-4 w-4 accent-[#8064D8]"
          />
          <span>
            I consent to storing this emergency contact privately for manual safety check-in use.
          </span>
        </label>

        <button
          type="submit"
          disabled={busy || !consentChecked}
          className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-lg bg-accent-violet-dark px-5 text-xs font-medium text-white disabled:opacity-50"
        >
          Save contact
        </button>
      </form>

      {loading ? (
        <p className="text-sm text-text-secondary">Loading contacts...</p>
      ) : contacts.length === 0 ? (
        <p className="text-sm text-text-secondary">No emergency contacts saved yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {contacts.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-4 py-3 text-xs"
            >
              <div>
                <p className="font-semibold text-text-primary">{c.label}</p>
                <p className="text-text-secondary">
                  {c.contactMethod} · {c.maskedValue}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete(c.id)}
                className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-3 text-xs font-medium text-[#8F3764]"
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
