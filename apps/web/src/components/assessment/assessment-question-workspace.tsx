'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AssessmentAttemptDetailResponse,
  AssessmentProgressDto,
  AssessmentQuestionDto,
  AuthSummaryResponse,
  CurrentQuestionnaireResponse,
  SavedAssessmentAnswerDto,
} from '@milon-hobe/shared';
import { DiscoverHeader } from '@/components/discover/discover-header';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { PersonalityConsentPanel } from './personality-consent-panel';
import {
  answerDtoToDraft,
  describePersonalityError,
  draftMatchesSavedAnswer,
  EMPTY_ANSWER_DRAFT,
  getDimensionMeta,
  LIKERT_LABELS,
  parseAbandonAttemptResponse,
  parseAttemptDetail,
  parseAttemptProgress,
  parseCompleteAttemptResponse,
  parseCurrentQuestionnaire,
  parseSubmitAnswerResponse,
  validateAnswerDraft,
  type AnswerDraft,
  type PersonalityConsentSnapshot,
} from './personality-utils';

interface AssessmentQuestionWorkspaceProps {
  attemptId: string;
}

export function AssessmentQuestionWorkspace({ attemptId }: AssessmentQuestionWorkspaceProps) {
  const router = useRouter();
  const [user, setUser] = useState<AuthSummaryResponse | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [consentDenied, setConsentDenied] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const [detail, setDetail] = useState<AssessmentAttemptDetailResponse | null>(null);
  const [questionnaire, setQuestionnaire] = useState<CurrentQuestionnaireResponse | null>(null);
  const [progress, setProgress] = useState<AssessmentProgressDto | null>(null);
  const [savedByQuestionId, setSavedByQuestionId] = useState<
    Record<string, SavedAssessmentAnswerDto>
  >({});
  const [drafts, setDrafts] = useState<Record<string, AnswerDraft>>({});

  const [currentIndex, setCurrentIndex] = useState(0);
  const [reviewMode, setReviewMode] = useState(false);

  const [savingQuestionId, setSavingQuestionId] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const [abandoning, setAbandoning] = useState(false);
  const [confirmAbandonOpen, setConfirmAbandonOpen] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );

  const completeInFlightRef = useRef(false);
  const saveInFlightRef = useRef(false);

  const loadAttempt = useCallback(async () => {
    setInitialLoading(true);
    setLoadError(null);
    setConsentDenied(false);
    try {
      const me = await apiRequest<AuthSummaryResponse>('/auth/me');
      setUser(me);
      setAuthRequired(false);

      const encodedId = encodeURIComponent(attemptId);
      const [detailRaw, qRaw, progressRaw] = await Promise.all([
        apiRequest<unknown>(`/personality/assessment/attempts/${encodedId}`),
        apiRequest<unknown>(`/personality/assessment/attempts/${encodedId}/questionnaire`),
        apiRequest<unknown>(`/personality/assessment/attempts/${encodedId}/progress`),
      ]);

      const parsedDetail = parseAttemptDetail(detailRaw);
      const parsedQ = parseCurrentQuestionnaire(qRaw);
      const parsedProgress = parseAttemptProgress(progressRaw);

      setDetail(parsedDetail);
      setQuestionnaire(parsedQ);
      setProgress(parsedProgress.progress);

      const savedMap: Record<string, SavedAssessmentAnswerDto> = {};
      const draftMap: Record<string, AnswerDraft> = {};
      for (const ans of parsedDetail.answers) {
        savedMap[ans.questionId] = ans;
        draftMap[ans.questionId] = answerDtoToDraft(ans);
      }
      setSavedByQuestionId(savedMap);
      setDrafts(draftMap);

      // Focus the first unanswered question when resuming an in-progress attempt.
      if (parsedDetail.attempt.status === 'IN_PROGRESS') {
        const firstUnanswered = parsedQ.questions.findIndex((q) => !savedMap[q.id]);
        if (firstUnanswered >= 0) {
          setCurrentIndex(firstUnanswered);
        } else {
          setReviewMode(true);
        }
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 401) {
        setAuthRequired(true);
        setUser(null);
      } else if (err instanceof ApiClientError && err.statusCode === 403) {
        setConsentDenied(true);
      } else {
        setLoadError(describePersonalityError(err));
      }
    } finally {
      setInitialLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void loadAttempt();
  }, [loadAttempt]);

  const questions = useMemo(() => questionnaire?.questions ?? [], [questionnaire]);
  const activeQuestion: AssessmentQuestionDto | undefined = questions[currentIndex];
  const activeDraft: AnswerDraft = activeQuestion
    ? (drafts[activeQuestion.id] ?? { ...EMPTY_ANSWER_DRAFT, selectedOptionIds: [] })
    : EMPTY_ANSWER_DRAFT;
  const activeSaved = activeQuestion ? savedByQuestionId[activeQuestion.id] : undefined;

  const updateDraft = useCallback((questionId: string, next: AnswerDraft) => {
    setDrafts((prev) => ({ ...prev, [questionId]: next }));
    setValidationError(null);
    setFeedback(null);
  }, []);

  const toggleMultiChoice = useCallback(
    (question: AssessmentQuestionDto, optionId: string) => {
      const current = drafts[question.id]?.selectedOptionIds ?? [];
      if (current.includes(optionId)) {
        updateDraft(question.id, {
          ...EMPTY_ANSWER_DRAFT,
          selectedOptionIds: current.filter((id) => id !== optionId),
        });
        return;
      }
      const effectiveMax = Math.min(question.maxSelections, question.options.length);
      if (current.length >= effectiveMax) {
        setValidationError(`You can select up to ${effectiveMax} options.`);
        return;
      }
      updateDraft(question.id, {
        ...EMPTY_ANSWER_DRAFT,
        selectedOptionIds: [...current, optionId],
      });
    },
    [drafts, updateDraft],
  );

  const saveCurrentQuestion = useCallback(
    async (advanceAfterSave: boolean) => {
      if (!activeQuestion || detail?.attempt.status !== 'IN_PROGRESS' || saveInFlightRef.current) {
        return;
      }

      const checked = validateAnswerDraft(activeQuestion, activeDraft);
      if (!checked.ok) {
        // Optional unanswered question may advance without calling the API.
        if (!activeQuestion.isRequired && advanceAfterSave && !activeSaved) {
          if (currentIndex < questions.length - 1) {
            setCurrentIndex((idx) => idx + 1);
          } else {
            setReviewMode(true);
          }
          setValidationError(null);
          return;
        }
        setValidationError(checked.error);
        return;
      }

      // Skip redundant network call when unchanged.
      if (draftMatchesSavedAnswer(activeQuestion, activeDraft, activeSaved)) {
        if (advanceAfterSave) {
          if (currentIndex < questions.length - 1) {
            setCurrentIndex((idx) => idx + 1);
          } else {
            setReviewMode(true);
          }
        }
        setFeedback({ kind: 'success', message: 'Answer is already saved.' });
        return;
      }

      saveInFlightRef.current = true;
      setSavingQuestionId(activeQuestion.id);
      setValidationError(null);
      setFeedback(null);

      try {
        const raw = await apiRequest<unknown>(
          `/personality/assessment/attempts/${encodeURIComponent(attemptId)}/answers`,
          {
            method: 'POST',
            body: JSON.stringify(checked.payload),
          },
        );
        const savedRes = parseSubmitAnswerResponse(raw);
        setSavedByQuestionId((prev) => ({
          ...prev,
          [savedRes.answer.questionId]: savedRes.answer,
        }));
        setDrafts((prev) => ({
          ...prev,
          [savedRes.answer.questionId]: answerDtoToDraft(savedRes.answer),
        }));
        setProgress(savedRes.progress);
        setFeedback({
          kind: 'success',
          message: savedRes.changeStatus === 'UPDATED' ? 'Answer updated.' : 'Answer saved.',
        });

        if (advanceAfterSave) {
          if (currentIndex < questions.length - 1) {
            setCurrentIndex((idx) => idx + 1);
          } else {
            setReviewMode(true);
          }
        }
      } catch (err) {
        if (err instanceof ApiClientError && err.statusCode === 403) {
          setConsentDenied(true);
        } else if (err instanceof ApiClientError && err.statusCode === 401) {
          setAuthRequired(true);
          setUser(null);
        } else {
          setFeedback({ kind: 'error', message: describePersonalityError(err) });
        }
      } finally {
        saveInFlightRef.current = false;
        setSavingQuestionId(null);
      }
    },
    [
      activeDraft,
      activeQuestion,
      activeSaved,
      attemptId,
      currentIndex,
      detail?.attempt.status,
      questions.length,
    ],
  );

  const handleComplete = useCallback(async () => {
    if (!progress?.readyToComplete || completeInFlightRef.current || completing) {
      return;
    }
    completeInFlightRef.current = true;
    setCompleting(true);
    setFeedback(null);

    try {
      const raw = await apiRequest<unknown>(
        `/personality/assessment/attempts/${encodeURIComponent(attemptId)}/complete`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      const completed = parseCompleteAttemptResponse(raw);
      router.push(`/assessment/${encodeURIComponent(completed.attemptId)}/result`);
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 403) {
        setConsentDenied(true);
      } else {
        setFeedback({ kind: 'error', message: describePersonalityError(err) });
      }
    } finally {
      completeInFlightRef.current = false;
      setCompleting(false);
    }
  }, [attemptId, completing, progress?.readyToComplete, router]);

  const handleAbandon = useCallback(async () => {
    if (abandoning) {
      return;
    }
    setAbandoning(true);
    setFeedback(null);
    try {
      const raw = await apiRequest<unknown>(
        `/personality/assessment/attempts/${encodeURIComponent(attemptId)}/abandon`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      parseAbandonAttemptResponse(raw);
      setConfirmAbandonOpen(false);
      router.push('/assessment');
    } catch (err) {
      setFeedback({ kind: 'error', message: describePersonalityError(err) });
    } finally {
      setAbandoning(false);
    }
  }, [abandoning, attemptId, router]);

  const handleConsentsChange = useCallback(
    (snapshot: PersonalityConsentSnapshot) => {
      if (consentDenied && snapshot.assessmentConsentGranted) {
        void loadAttempt();
      }
    },
    [consentDenied, loadAttempt],
  );

  const handleSignOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Clear local UI state regardless.
    } finally {
      setUser(null);
      setAuthRequired(true);
      setSigningOut(false);
    }
  }, []);

  const formatSavedPreview = (q: AssessmentQuestionDto, ans: SavedAssessmentAnswerDto): string => {
    if (q.questionType === 'LIKERT_5') {
      const match = LIKERT_LABELS.find((item) => item.value === ans.likertValue);
      return match ? `${ans.likertValue}/5 — ${match.label}` : 'Answered';
    }
    if (q.questionType === 'SINGLE_CHOICE') {
      return q.options.find((opt) => opt.id === ans.selectedOptionId)?.label ?? 'Selected';
    }
    const labels = ans.selectedOptionIds
      .map((id) => q.options.find((opt) => opt.id === id)?.label)
      .filter((label): label is string => Boolean(label));
    return labels.length > 0 ? labels.join(', ') : 'Selected';
  };

  return (
    <div className="min-h-screen bg-bg-secondary">
      <DiscoverHeader
        user={user}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
        activePath="/assessment"
      />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/assessment"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-text-secondary hover:text-text-primary"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
            Back to overview
          </Link>

          {progress ? (
            <span className="inline-flex items-center rounded-full border border-border-subtle bg-bg-primary px-3 py-1 text-xs font-medium tabular-nums text-text-primary">
              {progress.answeredRequiredCount}/{progress.requiredCount} required ·{' '}
              {progress.completionPercent}%
            </span>
          ) : null}
        </div>

        {initialLoading ? (
          <div
            className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center"
            role="status"
          >
            <div className="mx-auto mb-3 h-10 w-10 animate-pulse rounded-full bg-[#F5F2FD]" />
            <p className="text-sm text-text-secondary">Loading your assessment...</p>
          </div>
        ) : authRequired ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h1 className="text-xl font-semibold text-text-primary">Sign in required</h1>
            <p className="mt-2 text-sm text-text-secondary">
              Please sign in to resume your private assessment.
            </p>
            <Link
              href={`/login?next=${encodeURIComponent(`/assessment/${attemptId}`)}`}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95"
            >
              Sign in
            </Link>
          </section>
        ) : consentDenied ? (
          <div className="flex flex-col gap-4">
            <div
              role="alert"
              className="rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] px-4 py-3 text-sm text-[#8F3764]"
            >
              Active Personality Assessment Data Use consent is required to view or update this
              attempt.
            </div>
            <PersonalityConsentPanel
              showAssessmentConsent
              showAiConsent={false}
              onConsentsChange={handleConsentsChange}
            />
          </div>
        ) : loadError ? (
          <section className="rounded-2xl border border-[#F2C8DC] bg-[#FDF4F8] p-6 text-center">
            <p className="text-sm font-medium text-[#8F3764]">{loadError}</p>
            <div className="mt-4 flex justify-center gap-3">
              <button
                type="button"
                onClick={() => void loadAttempt()}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#E5B3CB] bg-bg-primary px-4 py-2 text-xs font-medium text-[#8F3764]"
              >
                Retry
              </button>
              <Link
                href="/assessment"
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-bg-primary px-4 py-2 text-xs font-medium text-text-primary"
              >
                Return to assessment home
              </Link>
            </div>
          </section>
        ) : detail?.attempt.status === 'COMPLETED' ? (
          <section className="rounded-2xl border border-[#BCE2CE] bg-[#F1FAF5] p-8 text-center">
            <h1 className="text-xl font-semibold text-[#1E6B47]">Assessment completed</h1>
            <p className="mt-2 text-sm text-[#2B6E4E]">
              This attempt has already been completed and is locked to preserve your reflection
              history.
            </p>
            <Link
              href={`/assessment/${encodeURIComponent(attemptId)}/result`}
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95"
            >
              View your reflection result
            </Link>
          </section>
        ) : detail?.attempt.status === 'ABANDONED' ? (
          <section className="rounded-2xl border border-border-subtle bg-bg-primary p-8 text-center">
            <h1 className="text-xl font-semibold text-text-primary">Attempt closed</h1>
            <p className="mt-2 text-sm text-text-secondary">
              This assessment attempt was abandoned and can no longer be edited.
            </p>
            <Link
              href="/assessment"
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95"
            >
              Return to overview
            </Link>
          </section>
        ) : (
          <>
            {progress ? (
              <section
                aria-label="Assessment progress"
                className="rounded-2xl border border-border-subtle bg-bg-primary p-4 sm:p-5"
              >
                <div className="mb-2 flex items-center justify-between text-xs font-medium text-text-secondary">
                  <span>
                    Progress ({progress.answeredCount} of {progress.totalCount} total answered)
                  </span>
                  <span className="tabular-nums text-text-primary">
                    {progress.completionPercent}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Required assessment completion"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress.completionPercent}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-bg-secondary"
                >
                  <div
                    className="h-full rounded-full bg-accent-violet transition-all duration-300"
                    style={{ width: `${progress.completionPercent}%` }}
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {questions.map((q, idx) => {
                    const isSaved = Boolean(savedByQuestionId[q.id]);
                    const isCurrent = !reviewMode && idx === currentIndex;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          setReviewMode(false);
                          setCurrentIndex(idx);
                          setValidationError(null);
                          setFeedback(null);
                        }}
                        aria-label={`Question ${idx + 1}${isSaved ? ', answered' : q.isRequired ? ', required unanswered' : ', optional unanswered'}`}
                        aria-current={isCurrent ? 'step' : undefined}
                        className={`inline-flex h-10 min-w-[40px] items-center justify-center rounded-lg border px-2 text-xs font-medium transition-colors ${
                          isCurrent
                            ? 'border-accent-violet bg-accent-violet-dark text-white'
                            : isSaved
                              ? 'border-[#BCE2CE] bg-[#F1FAF5] text-[#1E6B47]'
                              : 'border-border-subtle bg-bg-secondary text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      setReviewMode(true);
                      setValidationError(null);
                      setFeedback(null);
                    }}
                    aria-current={reviewMode ? 'step' : undefined}
                    className={`inline-flex h-10 items-center justify-center rounded-lg border px-3 text-xs font-medium transition-colors ${
                      reviewMode
                        ? 'border-accent-violet bg-accent-violet-dark text-white'
                        : 'border-border-subtle bg-bg-secondary text-text-primary hover:bg-[#F5F2FD]'
                    }`}
                  >
                    Review
                  </button>
                </div>
              </section>
            ) : null}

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

            {reviewMode ? (
              <section
                aria-label="Review your answers"
                className="flex flex-col gap-5 rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_16px_rgba(36,35,51,0.04)] sm:p-7"
              >
                <div>
                  <h1
                    className="text-xl font-semibold text-text-primary sm:text-2xl"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Review before completing
                  </h1>
                  <p className="mt-1 text-sm text-text-secondary">
                    {progress?.readyToComplete
                      ? 'All required questions are answered. You can revise any answer or complete your reflection now.'
                      : `${progress?.remainingRequiredCount ?? 0} required ${(progress?.remainingRequiredCount ?? 0) === 1 ? 'question remains' : 'questions remain'} before you can complete this reflection.`}
                  </p>
                </div>

                <ul className="flex flex-col gap-2.5">
                  {questions.map((q, idx) => {
                    const ans = savedByQuestionId[q.id];
                    return (
                      <li
                        key={q.id}
                        className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-bg-secondary p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-text-secondary">
                            Question {idx + 1} · {getDimensionMeta(q.dimensionKey).label} ·{' '}
                            {q.isRequired ? 'Required' : 'Optional'}
                          </p>
                          <p className="mt-0.5 text-sm font-medium text-text-primary">{q.prompt}</p>
                          <p className="mt-1 text-xs text-text-secondary">
                            {ans ? formatSavedPreview(q, ans) : 'Not answered yet'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setReviewMode(false);
                            setCurrentIndex(idx);
                            setValidationError(null);
                          }}
                          className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-2 text-xs font-medium text-text-primary hover:bg-[#F5F2FD]"
                        >
                          {ans ? 'Edit' : 'Answer'}
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
                  <button
                    type="button"
                    disabled={abandoning || completing}
                    onClick={() => setConfirmAbandonOpen(true)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-sm font-medium text-[#8F3764] hover:bg-[#FDF4F8] disabled:opacity-60"
                  >
                    Abandon attempt
                  </button>

                  <button
                    type="button"
                    disabled={!progress?.readyToComplete || completing || abandoning}
                    onClick={() => void handleComplete()}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-6 py-2.5 text-sm font-medium text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {completing ? 'Completing...' : 'Complete assessment'}
                  </button>
                </div>
              </section>
            ) : activeQuestion ? (
              <section
                aria-label={`Question ${currentIndex + 1} of ${questions.length}`}
                className="flex flex-col gap-5 rounded-2xl border border-border-subtle bg-bg-primary p-5 shadow-[0_2px_16px_rgba(36,35,51,0.04)] sm:p-7"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center rounded-full border border-[#DCD4F4] bg-[#F5F2FD] px-3 py-1 text-xs font-medium text-[#5B41B4]">
                    {getDimensionMeta(activeQuestion.dimensionKey).label}
                  </span>
                  <span className="text-xs font-medium text-text-secondary">
                    Question {currentIndex + 1} of {questions.length} ·{' '}
                    {activeQuestion.isRequired ? 'Required' : 'Optional'}
                  </span>
                </div>

                <h1
                  className="text-lg font-semibold leading-snug text-text-primary sm:text-xl"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {activeQuestion.prompt}
                </h1>

                {activeQuestion.questionType === 'LIKERT_5' ? (
                  <fieldset className="flex flex-col gap-2.5">
                    <legend className="sr-only">{activeQuestion.prompt}</legend>
                    {LIKERT_LABELS.map((item) => {
                      const selected = activeDraft.likertValue === item.value;
                      return (
                        <label
                          key={item.value}
                          className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm transition-colors ${
                            selected
                              ? 'border-accent-violet bg-[#F5F2FD] font-medium text-[#4D36A1]'
                              : 'border-border-subtle bg-bg-secondary text-text-primary hover:border-[#CFC6EE]'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`q-${activeQuestion.id}`}
                            value={item.value}
                            checked={selected}
                            onChange={() =>
                              updateDraft(activeQuestion.id, {
                                ...EMPTY_ANSWER_DRAFT,
                                likertValue: item.value,
                              })
                            }
                            className="h-4 w-4 accent-[#6547BE]"
                          />
                          <span>
                            {item.value}. {item.label}
                          </span>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : null}

                {activeQuestion.questionType === 'SINGLE_CHOICE' ? (
                  <fieldset className="flex flex-col gap-2.5">
                    <legend className="sr-only">{activeQuestion.prompt}</legend>
                    {activeQuestion.options.map((opt) => {
                      const selected = activeDraft.selectedOptionId === opt.id;
                      return (
                        <label
                          key={opt.id}
                          className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm transition-colors ${
                            selected
                              ? 'border-accent-violet bg-[#F5F2FD] font-medium text-[#4D36A1]'
                              : 'border-border-subtle bg-bg-secondary text-text-primary hover:border-[#CFC6EE]'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`q-${activeQuestion.id}`}
                            value={opt.id}
                            checked={selected}
                            onChange={() =>
                              updateDraft(activeQuestion.id, {
                                ...EMPTY_ANSWER_DRAFT,
                                selectedOptionId: opt.id,
                              })
                            }
                            className="h-4 w-4 accent-[#6547BE]"
                          />
                          <span>{opt.label}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : null}

                {activeQuestion.questionType === 'MULTI_CHOICE' ? (
                  <fieldset className="flex flex-col gap-2.5">
                    <legend className="mb-1 text-xs font-medium text-text-secondary">
                      Select between {Math.max(1, activeQuestion.minSelections)} and{' '}
                      {Math.min(activeQuestion.maxSelections, activeQuestion.options.length)}{' '}
                      options ({activeDraft.selectedOptionIds.length} selected)
                    </legend>
                    {activeQuestion.options.map((opt) => {
                      const effectiveMax = Math.min(
                        activeQuestion.maxSelections,
                        activeQuestion.options.length,
                      );
                      const checked = activeDraft.selectedOptionIds.includes(opt.id);
                      const disabled =
                        !checked && activeDraft.selectedOptionIds.length >= effectiveMax;
                      return (
                        <label
                          key={opt.id}
                          className={`flex min-h-[48px] items-center gap-3 rounded-xl border px-4 py-3 text-sm transition-colors ${
                            checked
                              ? 'cursor-pointer border-accent-violet bg-[#F5F2FD] font-medium text-[#4D36A1]'
                              : disabled
                                ? 'cursor-not-allowed border-border-subtle bg-bg-secondary/60 text-text-secondary opacity-70'
                                : 'cursor-pointer border-border-subtle bg-bg-secondary text-text-primary hover:border-[#CFC6EE]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabled}
                            onChange={() => toggleMultiChoice(activeQuestion, opt.id)}
                            className="h-4 w-4 accent-[#6547BE]"
                          />
                          <span>{opt.label}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : null}

                {validationError ? (
                  <p
                    role="alert"
                    className="rounded-lg border border-[#F2C8DC] bg-[#FDF4F8] px-3 py-2 text-xs text-[#8F3764]"
                  >
                    {validationError}
                  </p>
                ) : null}

                <div className="flex flex-col gap-3 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={currentIndex === 0 || savingQuestionId !== null}
                      onClick={() => {
                        setCurrentIndex((idx) => Math.max(0, idx - 1));
                        setValidationError(null);
                        setFeedback(null);
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-4 py-2 text-sm font-medium text-text-primary hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={savingQuestionId !== null}
                      onClick={() => void saveCurrentQuestion(false)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-secondary px-4 py-2 text-sm font-medium text-text-primary hover:bg-[#F5F2FD] disabled:opacity-60"
                    >
                      {savingQuestionId === activeQuestion.id ? 'Saving...' : 'Save'}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={savingQuestionId !== null}
                    onClick={() => void saveCurrentQuestion(true)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-accent-violet-dark px-5 py-2.5 text-sm font-medium text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {savingQuestionId === activeQuestion.id
                      ? 'Saving...'
                      : currentIndex < questions.length - 1
                        ? 'Save & continue'
                        : 'Save & review'}
                  </button>
                </div>
              </section>
            ) : null}

            {confirmAbandonOpen ? (
              <div
                role="alertdialog"
                aria-label="Confirm abandoning this assessment"
                className="flex flex-col gap-3 rounded-xl border border-[#F2C8DC] bg-[#FDF4F8] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-sm text-[#8F3764]">
                  Abandon this in-progress attempt? You can start a fresh reflection later.
                </p>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    disabled={abandoning}
                    onClick={() => setConfirmAbandonOpen(false)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-subtle bg-bg-primary px-3.5 py-2 text-xs font-medium text-text-primary"
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    disabled={abandoning}
                    onClick={() => void handleAbandon()}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#A13B6C] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-60"
                  >
                    {abandoning ? 'Abandoning...' : 'Confirm abandon'}
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
