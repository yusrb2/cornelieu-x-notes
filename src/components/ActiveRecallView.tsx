import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../i18n';
import { hapticLight, hapticMedium, hapticSuccess } from '../platform/haptics';
import type { CornellNote, RecallConfidence } from '../types/models';
import { renderMarkdown } from '../utils/markdown';
import { BackIcon, CheckIcon, EyeIcon, EyeOffIcon } from './Icons';

export type RecallOutcome = 'clear' | 'mixed' | 'fuzzy';

export interface ActiveRecallViewProps {
  note: CornellNote;
  onUpdateNote: (next: CornellNote) => void;
  onExitRecall: () => void;
  onOpenNoteByTitle?: (title: string) => void;
  onCompleteRecall?: (outcome: RecallOutcome) => void | Promise<void>;
  exitLabel?: string;
}

const HOLD_PEEK_MS = 160;
const MOVE_CANCEL_PX = 10;

export function computeRecallSessionOutcome(note: CornellNote): RecallOutcome {
  let clearCount = 0;
  let fuzzyCount = 0;

  for (const sec of note.sections) {
    if (sec.recallConfidence === 'clear') clearCount += 1;
    if (sec.recallConfidence === 'fuzzy') fuzzyCount += 1;
  }

  if (fuzzyCount === 0) return 'clear';
  if (clearCount === 0) return 'fuzzy';
  return 'mixed';
}

function splitParagraphBlocks(notes: string): string[] {
  const trimmed = notes.trim();
  if (!trimmed) return [''];
  return trimmed.split(/\n{2,}/);
}

export function ActiveRecallView({
  note,
  onUpdateNote,
  onExitRecall,
  onOpenNoteByTitle,
  onCompleteRecall,
  exitLabel,
}: ActiveRecallViewProps) {
  const resolvedExitLabel = exitLabel ?? t('recall.backToNote');
  const [peekingKeys, setPeekingKeys] = useState<Set<string>>(() => new Set());
  const [lockedKeys, setLockedKeys] = useState<Set<string>>(() => new Set());
  const [activeSectionId, setActiveSectionId] = useState<string>(
    () =>
      note.sections.find((s) => s.recallConfidence === 'untested')?.id ??
      note.sections[0]?.id ??
      '',
  );

  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const pointerTrackerRef = useRef<{
    key: string | null;
    downTime: number;
    startX: number;
    startY: number;
    moved: boolean;
    didHold: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  }>({
    key: null,
    downTime: 0,
    startX: 0,
    startY: 0,
    moved: false,
    didHold: false,
    timer: null,
  });

  useEffect(() => {
    const exists = note.sections.some((s) => s.id === activeSectionId);
    if (!exists) {
      setActiveSectionId(note.sections[0]?.id ?? '');
    }
  }, [note.id, note.sections, activeSectionId]);

  useEffect(() => {
    return () => {
      if (pointerTrackerRef.current.timer) {
        clearTimeout(pointerTrackerRef.current.timer);
      }
    };
  }, []);

  const sectionParagraphs = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const sec of note.sections) {
      map.set(sec.id, splitParagraphBlocks(sec.notes));
    }
    return map;
  }, [note.sections]);

  const allVeilKeys = useMemo(() => {
    const keys: string[] = [];
    for (const sec of note.sections) {
      const blocks = sectionParagraphs.get(sec.id) ?? [''];
      blocks.forEach((_, pIdx) => {
        keys.push(`${sec.id}:${pIdx}`);
      });
    }
    if (note.summary.trim()) {
      keys.push('summary');
    }
    return keys;
  }, [note.sections, note.summary, sectionParagraphs]);

  const stats = useMemo(() => {
    let clear = 0;
    let fuzzy = 0;
    for (const sec of note.sections) {
      if (sec.recallConfidence === 'clear') clear += 1;
      if (sec.recallConfidence === 'fuzzy') fuzzy += 1;
    }
    return {
      total: note.sections.length,
      tested: clear + fuzzy,
      clear,
      fuzzy,
    };
  }, [note.sections]);

  const allRevealed =
    allVeilKeys.length > 0 && allVeilKeys.every((k) => lockedKeys.has(k));

  const toggleRevealAll = () => {
    void hapticLight();
    if (allRevealed) {
      setLockedKeys(new Set());
      setPeekingKeys(new Set());
    } else {
      setLockedKeys(new Set(allVeilKeys));
    }
  };

  const toggleLockKey = (key: string) => {
    setLockedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const clearHoldTimer = () => {
    if (pointerTrackerRef.current.timer) {
      clearTimeout(pointerTrackerRef.current.timer);
      pointerTrackerRef.current.timer = null;
    }
  };

  const handleVeilPointerDown = (key: string, e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a')) return;

    clearHoldTimer();
    const downTime = Date.now();
    pointerTrackerRef.current = {
      key,
      downTime,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      didHold: false,
      timer: setTimeout(() => {
        if (pointerTrackerRef.current.key !== key || pointerTrackerRef.current.moved) {
          return;
        }
        pointerTrackerRef.current.didHold = true;
        void hapticLight();
        setPeekingKeys((prev) => {
          const next = new Set(prev);
          next.add(key);
          return next;
        });
      }, HOLD_PEEK_MS),
    };
  };

  const handleVeilPointerMove = (e: PointerEvent) => {
    const tState = pointerTrackerRef.current;
    if (!tState.key) return;
    const dx = Math.abs(e.clientX - tState.startX);
    const dy = Math.abs(e.clientY - tState.startY);
    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
      tState.moved = true;
      clearHoldTimer();
    }
  };

  const handleVeilPointerRelease = (key: string, isTapCandidate: boolean, e?: PointerEvent) => {
    const target = e?.target as HTMLElement | null;
    if (target?.closest('a')) return;

    const tState = pointerTrackerRef.current;
    clearHoldTimer();

    if (tState.key !== key) return;
    const elapsed = Date.now() - tState.downTime;
    const wasHolding = tState.didHold;
    const wasMoved = tState.moved;
    pointerTrackerRef.current.key = null;

    if (wasHolding || peekingKeys.has(key)) {
      setPeekingKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      return;
    }

    if (isTapCandidate && !wasMoved && elapsed < HOLD_PEEK_MS) {
      void hapticLight();
      toggleLockKey(key);
    }
  };

  const handleGradeActiveSection = (confidence: RecallConfidence) => {
    const targetSection =
      note.sections.find((s) => s.id === activeSectionId) ?? note.sections[0];
    if (!targetSection) return;

    if (confidence === 'clear') {
      void hapticSuccess();
    } else {
      void hapticMedium();
    }

    const now = Date.now();
    const updatedSections = note.sections.map((sec) =>
      sec.id === targetSection.id
        ? {
            ...sec,
            recallConfidence: confidence,
            lastRecalledAt: now,
          }
        : sec,
    );

    onUpdateNote({
      ...note,
      sections: updatedSections,
    });

    const currentIdx = updatedSections.findIndex((s) => s.id === targetSection.id);
    const nextUntested =
      updatedSections.slice(currentIdx + 1).find((s) => s.recallConfidence === 'untested') ??
      updatedSections.find((s) => s.id !== targetSection.id && s.recallConfidence === 'untested') ??
      updatedSections[currentIdx + 1] ??
      null;

    if (nextUntested) {
      setActiveSectionId(nextUntested.id);
      requestAnimationFrame(() => {
        sectionRefs.current[nextUntested.id]?.scrollIntoView({
          block: 'center',
          behavior: 'smooth',
        });
      });
    }
  };

  const handleFinishSession = async () => {
    const outcome = computeRecallSessionOutcome(note);
    if (onCompleteRecall) {
      await onCompleteRecall(outcome);
    }
    onExitRecall();
  };

  const activeSectionIdx = Math.max(
    0,
    note.sections.findIndex((s) => s.id === activeSectionId),
  );
  const activeSection = note.sections[activeSectionIdx] ?? note.sections[0];
  const progressPct = stats.total > 0 ? Math.round((stats.tested / stats.total) * 100) : 0;

  return (
    <div
      style={{
        minHeight: 'var(--cx-vh)',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--cx-bg)',
      }}
    >
      {/* Top Bar */}
      <header className="cx-header" style={{ backgroundColor: 'var(--cx-bg)' }}>
        <div
          style={{
            maxWidth: '72ch',
            marginInline: 'auto',
            minHeight: '52px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
          }}
        >
          <button
            type="button"
            className="cx-touch cx-interactive"
            onClick={onExitRecall}
            aria-label={resolvedExitLabel}
            style={{
              border: 'none',
              backgroundColor: 'transparent',
              borderRadius: 'var(--cx-radius-md)',
              paddingInline: '0.45rem',
              gap: '0.35rem',
            }}
          >
            <BackIcon size={20} />
            <span style={{ fontSize: 'var(--cx-text-sm)', fontWeight: 500 }}>
              {resolvedExitLabel}
            </span>
          </button>

          <span className="cx-micro-label" style={{ color: 'var(--cx-accent)' }}>
            {t('recall.testedProgress', { tested: stats.tested, total: stats.total })}
          </span>
        </div>
      </header>

      {/* Main Retrieval Practice Stream (Continuous Edge-to-Edge Paper Sheet) */}
      <main
        style={{
          flex: '1 1 auto',
          width: '100%',
          maxWidth: '72ch',
          marginInline: 'auto',
          paddingTop: '1.1rem',
          paddingLeft: 'max(1rem, var(--cx-safe-left))',
          paddingRight: 'max(1rem, var(--cx-safe-right))',
          paddingBottom: 'calc(8.5rem + var(--cx-safe-bottom))',
        }}
      >
        <div
          style={{
            paddingBottom: '0.9rem',
            borderBottom: '1px solid var(--cx-border)',
          }}
        >
          <h1
            className="cx-heading"
            style={{
              margin: 0,
              fontSize: 'var(--cx-title-size)',
              fontWeight: 600,
              color: 'var(--cx-ink)',
            }}
          >
            {note.title.trim() || t('common.untitledNote')}
          </h1>
          {note.subject.trim() && (
            <div
              style={{
                marginTop: '3px',
                fontSize: 'var(--cx-text-sm)',
                color: 'var(--cx-ink-secondary)',
              }}
            >
              {note.subject}
            </div>
          )}

          <div
            style={{
              marginTop: '0.85rem',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.5rem',
            }}
          >
            <p
              className="cx-prose"
              style={{
                margin: 0,
                fontSize: 'var(--cx-text-xs)',
                color: 'var(--cx-ink-muted)',
              }}
            >
              {t('recall.prompt')}
            </p>
            <button
              type="button"
              className="cx-micro-label cx-interactive"
              onClick={toggleRevealAll}
              style={{
                minHeight: '36px',
                padding: '0 8px',
                border: '1px solid var(--cx-border)',
                borderRadius: 'var(--cx-radius-sm)',
                backgroundColor: 'transparent',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                color: 'var(--cx-ink-secondary)',
              }}
            >
              {allRevealed ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
              <span>{allRevealed ? t('recall.hideAll') : t('recall.revealAll')}</span>
            </button>
          </div>
        </div>

        {/* Section Prompts with Granular Per-Paragraph Interactive Veils */}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {note.sections.map((section, idx) => {
            const confidence = section.recallConfidence;
            const isSelected = activeSection?.id === section.id;
            const paragraphs = sectionParagraphs.get(section.id) ?? [''];

            return (
              <section
                key={section.id}
                ref={(el) => {
                  sectionRefs.current[section.id] = el;
                }}
                aria-label={t('recall.sectionAria', { num: idx + 1 })}
                onClick={() => setActiveSectionId(section.id)}
                style={{
                  paddingBlock: '1.1rem',
                  paddingLeft: isSelected ? '0.75rem' : 0,
                  borderLeft: isSelected ? '2px solid var(--cx-accent)' : '2px solid transparent',
                  borderBottom: '1px solid var(--cx-border)',
                  transition:
                    'padding-left var(--cx-duration-fast) var(--cx-ease), border-color var(--cx-duration-fast) var(--cx-ease)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                    marginBottom: '0.75rem',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      className="cx-micro-label"
                      style={{
                        color: isSelected ? 'var(--cx-accent)' : 'var(--cx-ink-muted)',
                        marginBottom: '4px',
                      }}
                    >
                      {String(idx + 1).padStart(2, '0')} · {t('editor.cueLabel')}
                    </div>
                    <h2
                      className="cx-heading"
                      style={{
                        margin: 0,
                        fontSize: 'var(--cx-text-lg)',
                        fontWeight: 600,
                        color: section.cue.trim() ? 'var(--cx-ink)' : 'var(--cx-ink-muted)',
                        fontStyle: section.cue.trim() ? 'normal' : 'italic',
                      }}
                    >
                      {section.cue.trim() || t('recall.sectionWithoutCue')}
                    </h2>
                  </div>

                  {confidence !== 'untested' && (
                    <span
                      className="cx-micro-label"
                      style={{
                        flexShrink: 0,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        color:
                          confidence === 'clear'
                            ? 'var(--cx-accent)'
                            : 'var(--cx-ink-secondary)',
                      }}
                    >
                      {confidence === 'clear' && <CheckIcon size={13} />}
                      <span>
                        {confidence === 'clear'
                          ? t('recall.statusClear')
                          : t('recall.statusFuzzy')}
                      </span>
                    </span>
                  )}
                </div>

                {/* Granular Per-Paragraph Interactive Veils */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  {paragraphs.map((para, pIdx) => {
                    const veilKey = `${section.id}:${pIdx}`;
                    const isPeeking = peekingKeys.has(veilKey);
                    const isLocked = lockedKeys.has(veilKey);
                    const isVisible = isPeeking || isLocked;

                    return (
                      <div
                        key={veilKey}
                        role="button"
                        tabIndex={0}
                        aria-expanded={isVisible}
                        onPointerDown={(e) => {
                          setActiveSectionId(section.id);
                          handleVeilPointerDown(veilKey, e);
                        }}
                        onPointerMove={handleVeilPointerMove}
                        onPointerUp={(e) => handleVeilPointerRelease(veilKey, true, e)}
                        onPointerCancel={(e) => handleVeilPointerRelease(veilKey, false, e)}
                        onPointerLeave={(e) => handleVeilPointerRelease(veilKey, false, e)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void hapticLight();
                            toggleLockKey(veilKey);
                          }
                        }}
                        onContextMenu={(e) => e.preventDefault()}
                        className={isVisible ? 'cx-reveal-content' : 'cx-veil cx-interactive'}
                        style={{
                          width: '100%',
                          minHeight: isVisible ? 'auto' : '56px',
                          padding: isVisible ? '0.6rem 0.75rem' : '0.85rem 0.9rem',
                          borderLeft: isVisible
                            ? `2px solid ${isPeeking ? 'var(--cx-accent)' : 'var(--cx-border-strong)'}`
                            : undefined,
                          borderTop: isVisible ? '1px solid var(--cx-border)' : undefined,
                          borderRight: isVisible ? '1px solid var(--cx-border)' : undefined,
                          borderBottom: isVisible ? '1px solid var(--cx-border)' : undefined,
                          backgroundColor: isVisible ? 'var(--cx-surface)' : undefined,
                          touchAction: 'pan-y',
                          userSelect: 'none',
                          WebkitUserSelect: 'none',
                          cursor: 'pointer',
                        }}
                      >
                        {!isVisible ? (
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '0.5rem',
                              color: 'var(--cx-ink-secondary)',
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                fontSize: 'var(--cx-text-sm)',
                                fontWeight: 500,
                              }}
                            >
                              <EyeIcon size={16} />
                              <span>{t('recall.peekAnswer')}</span>
                            </span>
                            <span className="cx-micro-label">{t('recall.holdOrTapHint')}</span>
                          </div>
                        ) : (
                          <div>
                            <div
                              className="cx-micro-label"
                              style={{
                                marginBottom: '0.35rem',
                                color: isPeeking ? 'var(--cx-accent)' : 'var(--cx-ink-muted)',
                              }}
                            >
                              {isPeeking ? t('recall.peekingLabel') : t('recall.lockedLabel')}
                            </div>
                            {renderMarkdown(para, {
                              onOpenNoteLink: onOpenNoteByTitle,
                              emptyFallback: t('recall.emptySectionAnswer'),
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        {/* Summary Closure Test */}
        <section
          aria-label={t('recall.summaryAria')}
          style={{
            marginTop: '1.1rem',
            paddingTop: '1rem',
            borderTop: '1px solid var(--cx-border-strong)',
          }}
        >
          <h2
            className="cx-micro-label"
            style={{
              margin: 0,
              marginBottom: '0.65rem',
              color: 'var(--cx-accent)',
            }}
          >
            {t('recall.summaryHeading')}
          </h2>

          {(() => {
            const summaryKey = 'summary';
            const isPeeking = peekingKeys.has(summaryKey);
            const isLocked = lockedKeys.has(summaryKey);
            const isVisible = isPeeking || isLocked;

            return (
              <div
                role="button"
                tabIndex={0}
                aria-expanded={isVisible}
                onPointerDown={(e) => handleVeilPointerDown(summaryKey, e)}
                onPointerMove={handleVeilPointerMove}
                onPointerUp={(e) => handleVeilPointerRelease(summaryKey, true, e)}
                onPointerCancel={(e) => handleVeilPointerRelease(summaryKey, false, e)}
                onPointerLeave={(e) => handleVeilPointerRelease(summaryKey, false, e)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void hapticLight();
                    toggleLockKey(summaryKey);
                  }
                }}
                onContextMenu={(e) => e.preventDefault()}
                className={isVisible ? 'cx-reveal-content' : 'cx-veil cx-interactive'}
                style={{
                  width: '100%',
                  minHeight: isVisible ? 'auto' : '58px',
                  padding: isVisible ? '0.65rem 0.75rem' : '0.85rem 0.9rem',
                  borderLeft: isVisible
                    ? `2px solid ${isPeeking ? 'var(--cx-accent)' : 'var(--cx-border-strong)'}`
                    : undefined,
                  borderTop: isVisible ? '1px solid var(--cx-border)' : undefined,
                  borderRight: isVisible ? '1px solid var(--cx-border)' : undefined,
                  borderBottom: isVisible ? '1px solid var(--cx-border)' : undefined,
                  backgroundColor: isVisible ? 'var(--cx-surface)' : undefined,
                  touchAction: 'pan-y',
                  userSelect: 'none',
                  WebkitUserSelect: 'none',
                  cursor: 'pointer',
                }}
              >
                {!isVisible ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.5rem',
                      color: 'var(--cx-ink-secondary)',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        fontSize: 'var(--cx-text-sm)',
                        fontWeight: 500,
                      }}
                    >
                      <EyeIcon size={16} />
                      <span>{t('recall.testAndRevealSummary')}</span>
                    </span>
                    <span className="cx-micro-label">{t('recall.holdOrTapHint')}</span>
                  </div>
                ) : (
                  <div>
                    <div
                      className="cx-micro-label"
                      style={{
                        marginBottom: '0.35rem',
                        color: isPeeking ? 'var(--cx-accent)' : 'var(--cx-ink-muted)',
                      }}
                    >
                      {isPeeking ? t('recall.peekingLabel') : t('recall.lockedLabel')}
                    </div>
                    {renderMarkdown(note.summary, {
                      onOpenNoteLink: onOpenNoteByTitle,
                      emptyFallback: t('recall.emptySummary'),
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </section>
      </main>

      {/* Ergonomic Full-Thumb-Zone Bottom Grading Bar + Progress Track */}
      <footer className="cx-recall-grading-bar">
        {/* Progress Bar */}
        <div
          aria-hidden="true"
          style={{
            width: '100%',
            height: '3px',
            backgroundColor: 'var(--cx-border)',
          }}
        >
          <div
            style={{
              width: `${progressPct}%`,
              height: '100%',
              backgroundColor: 'var(--cx-accent)',
              transition: 'width 160ms var(--cx-ease)',
            }}
          />
        </div>

        <div
          style={{
            maxWidth: '72ch',
            marginInline: 'auto',
            padding: '0.55rem max(1rem, var(--cx-safe-right)) 0.65rem max(1rem, var(--cx-safe-left))',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
            }}
          >
            <div className="cx-micro-label">
              <span>
                {String(activeSectionIdx + 1).padStart(2, '0')} /{' '}
                {String(Math.max(1, note.sections.length)).padStart(2, '0')}
              </span>
              <span aria-hidden="true"> · </span>
              <span>{t('recall.summaryClearCount', { count: stats.clear })}</span>
              <span aria-hidden="true"> · </span>
              <span>{t('recall.summaryFuzzyCount', { count: stats.fuzzy })}</span>
            </div>

            <button
              type="button"
              className="cx-micro-label cx-interactive"
              onClick={() => void handleFinishSession()}
              style={{
                minHeight: '32px',
                padding: '0 8px',
                border: '1px solid var(--cx-border)',
                borderRadius: 'var(--cx-radius-sm)',
                backgroundColor: 'transparent',
                color: 'var(--cx-ink)',
              }}
            >
              {t('recall.finishSession')}
            </button>
          </div>

          {activeSection && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '45fr 55fr',
                gap: '8px',
              }}
            >
              <button
                type="button"
                onClick={() => handleGradeActiveSection('fuzzy')}
                aria-pressed={activeSection.recallConfidence === 'fuzzy'}
                style={{
                  minHeight: '52px',
                  padding: '0 0.75rem',
                  borderRadius: 'var(--cx-radius-md)',
                  border: '1px solid var(--cx-border-strong)',
                  backgroundColor:
                    activeSection.recallConfidence === 'fuzzy'
                      ? 'var(--cx-surface-hover)'
                      : 'var(--cx-bg)',
                  color: 'var(--cx-ink)',
                  fontWeight: 600,
                  fontSize: 'var(--cx-text-sm)',
                }}
              >
                {t('recall.markFuzzy')}
              </button>

              <button
                type="button"
                onClick={() => handleGradeActiveSection('clear')}
                aria-pressed={activeSection.recallConfidence === 'clear'}
                style={{
                  minHeight: '52px',
                  padding: '0 0.75rem',
                  borderRadius: 'var(--cx-radius-md)',
                  border: 'none',
                  backgroundColor: 'var(--cx-accent)',
                  color: 'var(--cx-accent-ink)',
                  fontWeight: 600,
                  fontSize: 'var(--cx-text-sm)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
              >
                <CheckIcon size={16} />
                <span>{t('recall.markClear')}</span>
              </button>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
