import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { t } from '../i18n';
import { hapticLight, hapticMedium, hapticSuccess } from '../platform/haptics';
import { notebooksSignal } from '../state/store';
import type { CornellNote } from '../types/models';
import { formatShortDate, formatStatusLabel } from '../utils/format';
import { stripMarkdownForPreview } from '../utils/markdown';
import { PinIcon, PlusIcon, TrashIcon } from './Icons';

interface NoteListViewProps {
  notes: CornellNote[];
  onOpenNote: (id: string) => void;
  onCreateNote: () => void;
  onTogglePin?: (note: CornellNote) => void;
  onMoveToTrash?: (note: CornellNote) => void;
  enablePullToCreate?: boolean;
  topSlot?: ComponentChildren;
  emptyTitle?: string;
  emptyDescription?: string;
  showCreateFab?: boolean;
  renderRowActions?: (note: CornellNote) => ComponentChildren;
  groupPinned?: boolean;
  selectedNoteId?: string | null;
}

const SWIPE_THRESHOLD = 64;
const LEFT_EDGE_GUARD_PX = 24;
const MAX_SWIPE_OFFSET = 112;
const PULL_THRESHOLD = 64;
const MAX_PULL_DISTANCE = 76;

function buildExcerpt(note: CornellNote): string {
  if (note.summary.trim()) {
    return stripMarkdownForPreview(note.summary);
  }
  for (const sec of note.sections) {
    const text = sec.notes.trim() || sec.cue.trim();
    if (text) return stripMarkdownForPreview(text);
  }
  return t('library.noExcerpt');
}

interface SwipeableNoteRowProps {
  note: CornellNote;
  nbName?: string;
  isLast: boolean;
  isSelected: boolean;
  onOpenNote: (id: string) => void;
  onTogglePin?: (note: CornellNote) => void;
  onMoveToTrash?: (note: CornellNote) => void;
  renderRowActions?: (note: CornellNote) => ComponentChildren;
}

function SwipeableNoteRow({
  note,
  nbName,
  isLast,
  isSelected,
  onOpenNote,
  onTogglePin,
  onMoveToTrash,
  renderRowActions,
}: SwipeableNoteRowProps) {
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const gestureRef = useRef<{
    active: boolean;
    locked: 'none' | 'horizontal' | 'vertical';
    startX: number;
    startY: number;
    maxAbsDx: number;
    crossedThreshold: boolean;
  }>({
    active: false,
    locked: 'none',
    startX: 0,
    startY: 0,
    maxAbsDx: 0,
    crossedThreshold: false,
  });

  const excerpt = buildExcerpt(note);
  const canSwipe = Boolean(onTogglePin || onMoveToTrash);

  const handleTouchStart = (e: TouchEvent) => {
    if (!canSwipe) return;
    const touch = e.touches[0];
    if (!touch) return;
    // Ignore touches starting within 24px of the left screen edge to avoid Android Back gesture conflict
    if (touch.clientX < LEFT_EDGE_GUARD_PX) {
      gestureRef.current.active = false;
      return;
    }
    gestureRef.current = {
      active: true,
      locked: 'none',
      startX: touch.clientX,
      startY: touch.clientY,
      maxAbsDx: 0,
      crossedThreshold: false,
    };
  };

  const handleTouchMove = (e: TouchEvent) => {
    const g = gestureRef.current;
    if (!g.active) return;
    const touch = e.touches[0];
    if (!touch) return;

    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;

    if (g.locked === 'none') {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        g.locked = 'vertical';
        g.active = false;
        return;
      }
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        g.locked = 'horizontal';
        setDragging(true);
      } else {
        return;
      }
    }

    if (g.locked !== 'horizontal') return;

    let clamped = dx;
    if (!onTogglePin && clamped > 0) clamped = 0;
    if (!onMoveToTrash && clamped < 0) clamped = 0;
    clamped = Math.max(-MAX_SWIPE_OFFSET, Math.min(MAX_SWIPE_OFFSET, clamped));

    g.maxAbsDx = Math.max(g.maxAbsDx, Math.abs(clamped));
    const nowCrossed = Math.abs(clamped) >= SWIPE_THRESHOLD;
    if (nowCrossed && !g.crossedThreshold) {
      g.crossedThreshold = true;
      void hapticLight();
    } else if (!nowCrossed && g.crossedThreshold) {
      g.crossedThreshold = false;
    }

    setDragX(clamped);
  };

  const finishSwipe = () => {
    const g = gestureRef.current;
    if (!g.active && !dragging) return;
    g.active = false;
    setDragging(false);

    if (dragX >= SWIPE_THRESHOLD && onTogglePin) {
      void hapticMedium();
      setDragX(0);
      onTogglePin(note);
      return;
    }

    if (dragX <= -SWIPE_THRESHOLD && onMoveToTrash) {
      void hapticMedium();
      setDragX(0);
      onMoveToTrash(note);
      return;
    }

    setDragX(0);
  };

  const showRightReveal = dragX > 4 && Boolean(onTogglePin);
  const showLeftReveal = dragX < -4 && Boolean(onMoveToTrash);

  return (
    <article
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={finishSwipe}
      onTouchCancel={finishSwipe}
      style={{
        position: 'relative',
        overflow: 'hidden',
        touchAction: 'pan-y',
        borderBottom: isLast ? 'none' : '1px solid var(--cx-border)',
      }}
    >
      {/* Swipe Underlay Action Hints */}
      {showRightReveal && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-start',
            paddingLeft: '1rem',
            gap: '6px',
            backgroundColor: 'var(--cx-accent-soft)',
            color: 'var(--cx-accent-on-soft)',
            opacity: Math.min(1, Math.abs(dragX) / SWIPE_THRESHOLD),
          }}
        >
          <PinIcon size={16} filled={!note.pinned} />
          <span className="cx-micro-label" style={{ color: 'var(--cx-accent-on-soft)' }}>
            {note.pinned ? t('library.swipeUnpin') : t('library.swipePin')}
          </span>
        </div>
      )}

      {showLeftReveal && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            paddingRight: '1rem',
            gap: '6px',
            backgroundColor: 'var(--cx-danger-soft)',
            color: 'var(--cx-danger)',
            opacity: Math.min(1, Math.abs(dragX) / SWIPE_THRESHOLD),
          }}
        >
          <span className="cx-micro-label" style={{ color: 'var(--cx-danger)' }}>
            {t('library.swipeTrash')}
          </span>
          <TrashIcon size={16} />
        </div>
      )}

      {/* Foreground Edge-to-Edge Row */}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'stretch',
          justifyContent: 'space-between',
          gap: '0.5rem',
          backgroundColor: isSelected ? 'var(--cx-accent-soft)' : 'var(--cx-bg)',
          transform: `translate3d(${dragX}px, 0, 0)`,
          transition: dragging
            ? 'none'
            : 'transform var(--cx-duration-base) var(--cx-ease), background-color var(--cx-duration-fast) var(--cx-ease)',
        }}
      >
        <button
          type="button"
          className="cx-interactive"
          onClick={() => {
            if (gestureRef.current.maxAbsDx > 8) {
              gestureRef.current.maxAbsDx = 0;
              return;
            }
            onOpenNote(note.id);
          }}
          style={{
            flex: '1 1 auto',
            minWidth: 0,
            minHeight: '64px',
            padding: '0.85rem 0.25rem',
            border: 'none',
            backgroundColor: 'transparent',
            textAlign: 'left',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.3rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              gap: '0.75rem',
            }}
          >
            <h3
              className="cx-heading"
              style={{
                margin: 0,
                fontSize: 'var(--cx-text-lg)',
                fontWeight: 600,
                color: 'var(--cx-ink)',
                minWidth: 0,
              }}
            >
              {note.title.trim() || t('common.untitledNote')}
            </h3>
            <span
              className="cx-micro-label"
              style={{
                flexShrink: 0,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              {note.pinned && (
                <span style={{ color: 'var(--cx-accent)', display: 'inline-flex' }}>
                  <PinIcon size={12} filled />
                </span>
              )}
              <span>{formatShortDate(note.updatedAt)}</span>
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '0.45rem',
            }}
          >
            <span
              className="cx-micro-label"
              style={{
                color:
                  note.status === 'completed' || note.status === 'needs_review'
                    ? 'var(--cx-accent)'
                    : 'var(--cx-ink-muted)',
              }}
            >
              {formatStatusLabel(note.status)}
            </span>

            {note.subject.trim() && (
              <>
                <span aria-hidden="true" style={{ color: 'var(--cx-ink-muted)' }}>·</span>
                <span className="cx-micro-label" style={{ color: 'var(--cx-ink-secondary)' }}>
                  {note.subject}
                </span>
              </>
            )}

            {nbName && (
              <>
                <span aria-hidden="true" style={{ color: 'var(--cx-ink-muted)' }}>·</span>
                <span className="cx-micro-label">{nbName}</span>
              </>
            )}
          </div>

          <p
            className="cx-prose"
            style={{
              margin: 0,
              fontSize: 'var(--cx-text-sm)',
              color: 'var(--cx-ink-secondary)',
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {excerpt}
          </p>

          {note.tags.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.5rem',
                marginTop: '1px',
              }}
            >
              {note.tags.slice(0, 3).map((tag) => (
                <span key={tag} className="cx-micro-label">
                  #{tag}
                </span>
              ))}
              {note.tags.length > 3 && (
                <span className="cx-micro-label">+{note.tags.length - 3}</span>
              )}
            </div>
          )}
        </button>

        {renderRowActions && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            {renderRowActions(note)}
          </div>
        )}
      </div>
    </article>
  );
}

export function NoteListView({
  notes,
  onOpenNote,
  onCreateNote,
  onTogglePin,
  onMoveToTrash,
  enablePullToCreate = false,
  topSlot,
  emptyTitle = t('library.empty.allTitleMobile'),
  emptyDescription = t('library.empty.allDescMobile'),
  showCreateFab = true,
  renderRowActions,
  groupPinned = true,
  selectedNoteId = null,
}: NoteListViewProps) {
  const notebooks = notebooksSignal.value;
  const notebookMap = new Map(notebooks.map((nb) => [nb.id, nb.name]));

  const [pullDistance, setPullDistance] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const pullRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    crossed: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    crossed: false,
  });

  const isAtScrollTop = (): boolean => {
    if (typeof window !== 'undefined' && window.scrollY > 2) return false;
    const scrollParent = containerRef.current?.closest('.cx-list-pane-scroll');
    if (scrollParent && scrollParent.scrollTop > 2) return false;
    return true;
  };

  const handleContainerTouchStart = (e: TouchEvent) => {
    if (!enablePullToCreate || !isAtScrollTop()) return;
    const touch = e.touches[0];
    if (!touch) return;
    pullRef.current = {
      active: true,
      startX: touch.clientX,
      startY: touch.clientY,
      crossed: false,
    };
  };

  const handleContainerTouchMove = (e: TouchEvent) => {
    const p = pullRef.current;
    if (!p.active || !enablePullToCreate) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - p.startX;
    const dy = touch.clientY - p.startY;
    if (dy <= 0 || Math.abs(dy) <= Math.abs(dx) * 1.3) {
      if (pullDistance > 0) setPullDistance(0);
      return;
    }
    const damped = Math.min(MAX_PULL_DISTANCE, Math.round(dy * 0.55));
    if (damped >= PULL_THRESHOLD && !p.crossed) {
      p.crossed = true;
      void hapticLight();
    } else if (damped < PULL_THRESHOLD && p.crossed) {
      p.crossed = false;
    }
    setPullDistance(damped);
  };

  const handleContainerTouchEnd = () => {
    const p = pullRef.current;
    if (!p.active) return;
    p.active = false;
    const triggered = pullDistance >= PULL_THRESHOLD;
    setPullDistance(0);
    if (triggered) {
      void hapticSuccess();
      onCreateNote();
    }
  };

  const pinnedNotes = groupPinned ? notes.filter((n) => n.pinned) : [];
  const regularNotes = groupPinned ? notes.filter((n) => !n.pinned) : notes;
  const pullReady = pullDistance >= PULL_THRESHOLD;

  return (
    <div
      ref={containerRef}
      onTouchStart={handleContainerTouchStart}
      onTouchMove={handleContainerTouchMove}
      onTouchEnd={handleContainerTouchEnd}
      onTouchCancel={handleContainerTouchEnd}
      style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}
    >
      {enablePullToCreate && pullDistance > 8 && (
        <div
          aria-live="polite"
          style={{
            height: `${pullDistance}px`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            overflow: 'hidden',
            borderBottom: '1px solid var(--cx-border)',
            color: pullReady ? 'var(--cx-accent)' : 'var(--cx-ink-muted)',
            transition: 'color var(--cx-duration-fast) var(--cx-ease)',
          }}
        >
          <PlusIcon size={15} />
          <span
            className="cx-micro-label"
            style={{ color: pullReady ? 'var(--cx-accent)' : 'var(--cx-ink-muted)' }}
          >
            {pullReady ? t('library.releaseToCreateHint') : t('library.pullToCreateHint')}
          </span>
        </div>
      )}

      {topSlot}

      {notes.length === 0 ? (
        <div
          style={{
            padding: '2.5rem 0.25rem',
            borderTop: '1px solid var(--cx-border)',
            borderBottom: '1px solid var(--cx-border)',
            textAlign: 'left',
          }}
        >
          <h2
            className="cx-heading"
            style={{
              margin: 0,
              fontSize: 'var(--cx-text-lg)',
              fontWeight: 600,
              color: 'var(--cx-ink)',
            }}
          >
            {emptyTitle}
          </h2>
          <p
            className="cx-prose"
            style={{
              marginTop: '0.45rem',
              marginBottom: '1.1rem',
              fontSize: 'var(--cx-text-sm)',
              color: 'var(--cx-ink-secondary)',
            }}
          >
            {emptyDescription}
          </p>
          {showCreateFab && (
            <button
              type="button"
              onClick={onCreateNote}
              style={{
                minHeight: '48px',
                padding: '0 1.25rem',
                border: 'none',
                borderRadius: 'var(--cx-radius-md)',
                backgroundColor: 'var(--cx-accent)',
                color: 'var(--cx-accent-ink)',
                fontWeight: 600,
                fontSize: 'var(--cx-text-sm)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <PlusIcon size={18} />
              <span>{t('library.createFirstCta')}</span>
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {pinnedNotes.length > 0 && (
            <section aria-label={t('library.pinnedSectionAria')}>
              <h2
                className="cx-micro-label"
                style={{
                  margin: 0,
                  paddingBottom: '0.45rem',
                  borderBottom: '1px solid var(--cx-border-strong)',
                  color: 'var(--cx-accent)',
                }}
              >
                {t('library.pinnedHeading')}
              </h2>
              <div>
                {pinnedNotes.map((n, idx) => (
                  <SwipeableNoteRow
                    key={n.id}
                    note={n}
                    nbName={n.notebookId ? notebookMap.get(n.notebookId) : undefined}
                    isLast={idx === pinnedNotes.length - 1}
                    isSelected={selectedNoteId === n.id}
                    onOpenNote={onOpenNote}
                    onTogglePin={onTogglePin}
                    onMoveToTrash={onMoveToTrash}
                    renderRowActions={renderRowActions}
                  />
                ))}
              </div>
            </section>
          )}

          {regularNotes.length > 0 && (
            <section aria-label={t('library.listAria')}>
              {pinnedNotes.length > 0 && (
                <h2
                  className="cx-micro-label"
                  style={{
                    margin: 0,
                    paddingBottom: '0.45rem',
                    borderBottom: '1px solid var(--cx-border-strong)',
                  }}
                >
                  {t('library.allNotesHeading')}
                </h2>
              )}
              <div>
                {regularNotes.map((n, idx) => (
                  <SwipeableNoteRow
                    key={n.id}
                    note={n}
                    nbName={n.notebookId ? notebookMap.get(n.notebookId) : undefined}
                    isLast={idx === regularNotes.length - 1}
                    isSelected={selectedNoteId === n.id}
                    onOpenNote={onOpenNote}
                    onTogglePin={onTogglePin}
                    onMoveToTrash={onMoveToTrash}
                    renderRowActions={renderRowActions}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Single Primary Thumb-Zone FAB */}
      {showCreateFab && (
        <button
          type="button"
          onClick={onCreateNote}
          aria-label={t('library.createFabAria')}
          className="cx-fab"
          style={{
            minHeight: '52px',
            padding: '0 1.15rem',
            border: 'none',
            borderRadius: 'var(--cx-radius-lg)',
            backgroundColor: 'var(--cx-accent)',
            color: 'var(--cx-accent-ink)',
            boxShadow: 'var(--cx-fab-shadow)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontWeight: 600,
            fontSize: 'var(--cx-text-sm)',
          }}
        >
          <PlusIcon size={20} />
          <span>{t('library.fabLabel')}</span>
        </button>
      )}
    </div>
  );
}
