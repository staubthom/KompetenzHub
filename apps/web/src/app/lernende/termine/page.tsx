'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import AppShell from '../../../components/AppShell';
import EvidenceSubmitPanel from '../../../components/EvidenceSubmitPanel';
import { useToast } from '../../../components/ToastProvider';
import { useI18n, localized, type Locale } from '../../../lib/i18n';
import { evidence as evidenceApi, type StudentEvidence } from '../../../lib/api';
import { scoreBadgeClass, scoreText, scoreTier, scoreTierKey } from '../../../lib/score';

type T = (key: string, params?: Record<string, string | number>) => string;

/** Zeitfenster der Terminliste – die Reihenfolge ist zugleich die Anzeigereihenfolge. */
const BUCKETS = ['OVERDUE', 'THIS_WEEK', 'NEXT_WEEK', 'LATER', 'NONE'] as const;
type Bucket = (typeof BUCKETS)[number];

const STATUS_BADGE: Record<string, string> = {
  GRADED: 'b-published',
  SUBMITTED: 'b-draft badge-status-submitted',
  REJECTED: 'b-rejected badge-status-rejected',
  OPEN: 'b-archived',
};

const DAY_MS = 86_400_000;

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Ende der Woche (Sonntag, 23:59:59) – die Woche beginnt am Montag. */
function endOfWeek(d: Date): Date {
  const x = startOfDay(d);
  const mondayBased = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() + (6 - mondayBased));
  x.setHours(23, 59, 59, 999);
  return x;
}

function addDays(d: Date, days: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
}

/** Ganze Kalendertage zwischen heute und dem Termin (negativ = Vergangenheit). */
function dayDiff(due: Date, now: Date): number {
  return Math.round((startOfDay(due).getTime() - startOfDay(now).getTime()) / DAY_MS);
}

function bucketOf(ev: StudentEvidence, now: Date, endThisWeek: Date, endNextWeek: Date): Bucket {
  if (!ev.dueAt) return 'NONE';
  const due = new Date(ev.dueAt);
  if (due < now) return 'OVERDUE';
  if (due <= endThisWeek) return 'THIS_WEEK';
  if (due <= endNextWeek) return 'NEXT_WEEK';
  return 'LATER';
}

/** Offen = noch nichts eingereicht oder zurückgewiesen (muss überarbeitet werden). */
function isOpen(ev: StudentEvidence): boolean {
  return !ev.lastSubmission || ev.lastSubmission.status === 'REJECTED';
}

function statusOf(ev: StudentEvidence): string {
  return ev.lastSubmission?.status ?? 'OPEN';
}

/** „morgen fällig", „in 3 Tagen", „11 Tage überfällig" – Klartext statt Datumsrechnen. */
function remainingLabel(ev: StudentEvidence, now: Date, t: T): string {
  if (!ev.dueAt) return '';
  const due = new Date(ev.dueAt);
  const days = dayDiff(due, now);
  if (due < now) {
    const late = Math.abs(days);
    if (late === 0) return t('due.today');
    return late === 1 ? t('due.overdueDay') : t('due.overdueDays', { n: late });
  }
  if (days === 0) return t('due.today');
  if (days === 1) return t('due.tomorrow');
  return t('due.inDays', { n: days });
}

function fmtDate(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleDateString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

function fmtLongDate(d: Date, locale: Locale): string {
  return d.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' });
}

/** Uhrzeit nur zeigen, wenn die Lehrperson eine gesetzt hat (nicht 00:00). */
function timeLabel(iso: string, locale: Locale, t: T): string | null {
  const d = new Date(iso);
  if (d.getHours() === 0 && d.getMinutes() === 0) return null;
  return t('due.atTime', {
    time: d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
  });
}

function pointsOf(ev: StudentEvidence): number {
  return ev.maxPoints ? Number(ev.maxPoints) : 0;
}

function countLabel(n: number, t: T): string {
  return n === 1 ? t('due.countOne') : t('due.countMany', { n });
}

/** Datumskachel links in der Zeile; ohne Termin bleibt sie leer. */
function DayBox({ ev, locale, state }: { ev: StudentEvidence; locale: Locale; state: string }) {
  if (!ev.dueAt) {
    return (
      <div className="due-daybox due-daybox-none">
        <div className="d">–</div>
      </div>
    );
  }
  const d = new Date(ev.dueAt);
  return (
    <div className={`due-daybox ${state}`}>
      <div className="d">{d.toLocaleDateString(locale, { day: '2-digit' })}</div>
      <div className="m">{d.toLocaleDateString(locale, { month: 'short' })}</div>
    </div>
  );
}

function EvidenceRow({
  ev,
  now,
  locale,
  t,
  onOpen,
  done,
}: {
  ev: StudentEvidence;
  now: Date;
  locale: Locale;
  t: T;
  onOpen: () => void;
  done?: boolean;
}) {
  const status = statusOf(ev);
  const overdue = !!ev.dueAt && new Date(ev.dueAt) < now && isOpen(ev);
  const soon = !overdue && !!ev.dueAt && dayDiff(new Date(ev.dueAt), now) <= 1 && isOpen(ev);
  const state = done ? 'is-done' : overdue ? 'is-overdue' : soon ? 'is-soon' : '';
  const sub = ev.lastSubmission;
  const time = ev.dueAt ? timeLabel(ev.dueAt, locale, t) : null;
  // Bewertete Nachweise: Punktzahl „X/max" direkt im Badge, Farbe nach Anteil.
  const graded = status === 'GRADED';
  const points = graded ? scoreText(sub?.points, ev.maxPoints) : null;
  const tier = graded ? scoreTier(sub?.points, ev.maxPoints) : null;
  const badgeClass = graded ? scoreBadgeClass(sub?.points, ev.maxPoints) : STATUS_BADGE[status];
  const scoreHint = tier ? t(scoreTierKey(tier)) : undefined;

  return (
    <div className={`due-row ${state}`}>
      <DayBox ev={ev} locale={locale} state={state} />
      <div className="due-main">
        <div className="ti">{localized(ev.title, locale)}</div>
        <div className="due-meta">
          {(ev.fieldCodes ?? []).map((code) => (
            <span key={code} className="due-code">
              {code}
            </span>
          ))}
          {ev.module && (
            <span title={localized(ev.module.title, locale)}>
              {t('common.module')} {ev.module.number}
            </span>
          )}
          {ev.maxPoints && (
            <span>
              {ev.maxPoints} {t('common.points')}
            </span>
          )}
          {time && <span>{time}</span>}
          {!ev.dueAt && <span>{t('due.noDate')}</span>}
          {done && sub?.submittedAt && (
            <span>{t('due.submittedOn', { date: fmtDate(sub.submittedAt, locale) })}</span>
          )}
        </div>
      </div>
      <div className="due-right">
        {!done && ev.dueAt && <span className="due-rest">{remainingLabel(ev, now, t)}</span>}
        {done && status === 'SUBMITTED' && (
          <span className="due-rest">{t('due.pendingReview')}</span>
        )}
        <span className={`badge ${badgeClass}`} title={scoreHint}>
          {t(`pathstatus.${status}`)}
          {points && <span className="chip-score">{points}</span>}
        </span>
        {!done && (
          <button className={`btn sm ${overdue || soon ? 'primary' : ''}`} onClick={onOpen}>
            {overdue || soon ? t('due.submit') : t('nw.open')}
          </button>
        )}
        {done && (
          <button className="btn sm" onClick={onOpen}>
            {t('nw.open')}
          </button>
        )}
      </div>
    </div>
  );
}

export default function TerminePage() {
  const toast = useToast();
  const { t, locale } = useI18n();
  const [list, setList] = useState<StudentEvidence[] | null>(null);
  const [active, setActive] = useState<StudentEvidence | null>(null);
  // Ein fester Bezugszeitpunkt pro Laden – sonst springen „heute"/„morgen" beim Rendern.
  const [now, setNow] = useState<Date>(() => new Date());

  const load = useCallback(async () => {
    try {
      setList(await evidenceApi.studentList());
      setNow(new Date());
    } catch {
      toast.error(t('toast.evidenceListLoadFailed'));
    }
  }, [toast, t]);

  // Absichtlich nur beim Einstieg – neu geladen wird nach dem Einreichen.
  useEffect(() => {
    void load();
  }, []);

  const closeModal = useCallback(() => {
    setActive(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, closeModal]);

  const view = useMemo(() => {
    const all = list ?? [];
    const endThisWeek = endOfWeek(now);
    const endNextWeek = endOfWeek(addDays(endThisWeek, 1));

    const open = all.filter(isOpen);
    const done = all.filter((e) => !isOpen(e));

    const groups = BUCKETS.map((bucket) => ({
      bucket,
      items: open
        .filter((e) => bucketOf(e, now, endThisWeek, endNextWeek) === bucket)
        .sort((a, b) => {
          if (!a.dueAt || !b.dueAt)
            return localized(a.title, locale).localeCompare(localized(b.title, locale));
          return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
        }),
    })).filter((g) => g.items.length > 0);

    done.sort((a, b) => {
      const av = a.lastSubmission?.submittedAt ?? a.dueAt ?? '';
      const bv = b.lastSubmission?.submittedAt ?? b.dueAt ?? '';
      return bv.localeCompare(av);
    });

    const gradedPoints = done.reduce(
      (sum, e) => sum + (e.lastSubmission?.points ? Number(e.lastSubmission.points) : 0),
      0,
    );

    return {
      groups,
      done,
      openCount: open.length,
      overdueCount: open.filter((e) => bucketOf(e, now, endThisWeek, endNextWeek) === 'OVERDUE')
        .length,
      thisWeekCount: open.filter((e) => bucketOf(e, now, endThisWeek, endNextWeek) === 'THIS_WEEK')
        .length,
      openPoints: open.reduce((sum, e) => sum + pointsOf(e), 0),
      totalPoints: all.reduce((sum, e) => sum + pointsOf(e), 0),
      donePoints: done.reduce((sum, e) => sum + pointsOf(e), 0),
      gradedPoints,
      endThisWeek,
    };
  }, [list, now, locale]);

  return (
    <AppShell>
      <div className="breadcrumb">
        {t('common.overview')} / {t('due.title')}
      </div>
      <div className="page-head">
        <div>
          <h1>{t('due.title')}</h1>
          <p>{t('due.subtitle')}</p>
        </div>
        <div className="seg" role="group" aria-label={t('due.title')}>
          <Link className="btn" href="/lernende">
            {t('path.viewMatrix')}
          </Link>
          <Link className="btn" href="/lernende/lernpfad">
            {t('path.viewPath')}
          </Link>
          <button aria-pressed="true" className="btn primary">
            {t('path.viewDue')}
            {view.overdueCount > 0 && <span className="due-count">{view.overdueCount}</span>}
          </button>
        </div>
      </div>

      {!list ? (
        <div className="loading">{t('common.loading')}</div>
      ) : list.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <span className="ic">📅</span>
            <p>{t('due.empty')}</p>
          </div>
        </div>
      ) : (
        <>
          <div className="cards">
            <div className="card">
              <div className="k">{t('due.grp.OVERDUE')}</div>
              <div
                className="v"
                style={{ color: view.overdueCount > 0 ? 'var(--st-rejected)' : undefined }}
              >
                {view.overdueCount}
              </div>
              <div className="d">{countLabel(view.overdueCount, t)}</div>
            </div>
            <div className="card">
              <div className="k">{t('due.grp.THIS_WEEK')}</div>
              <div
                className="v"
                style={{ color: view.thisWeekCount > 0 ? 'var(--st-submitted)' : undefined }}
              >
                {view.thisWeekCount}
              </div>
              <div className="d">
                {t('due.untilDate', { date: fmtLongDate(view.endThisWeek, locale) })}
              </div>
            </div>
            <div className="card">
              <div className="k">{t('due.openPoints')}</div>
              <div className="v">{view.openPoints}</div>
              <div className="d">{t('due.ofTotal', { n: view.totalPoints })}</div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h2>{t('due.upcoming')}</h2>
              <span className="kh-muted" style={{ fontSize: 13 }}>
                {t('due.asOf', { date: fmtLongDate(now, locale) })}
              </span>
            </div>
            {view.groups.length === 0 ? (
              <div className="empty">
                <span className="ic">✅</span>
                <p>{t('due.allClear')}</p>
              </div>
            ) : (
              view.groups.map((g) => (
                <div key={g.bucket} className={`due-grp due-grp-${g.bucket.toLowerCase()}`}>
                  <div className="due-grp-head">
                    <span>{t(`due.grp.${g.bucket}`)}</span>
                    <span className="n">{countLabel(g.items.length, t)}</span>
                  </div>
                  {g.items.map((ev) => (
                    <EvidenceRow
                      key={ev.id}
                      ev={ev}
                      now={now}
                      locale={locale}
                      t={t}
                      onOpen={() => setActive(ev)}
                    />
                  ))}
                </div>
              ))
            )}
          </div>

          {view.done.length > 0 && (
            <div className="panel">
              <div className="panel-head">
                <h2>{t('due.done')}</h2>
                <span className="kh-muted" style={{ fontSize: 13 }}>
                  {countLabel(view.done.length, t)} ·{' '}
                  {t('due.pointsOf', { got: view.gradedPoints, max: view.donePoints })}
                </span>
              </div>
              {view.done.map((ev) => (
                <EvidenceRow
                  key={ev.id}
                  ev={ev}
                  now={now}
                  locale={locale}
                  t={t}
                  onOpen={() => setActive(ev)}
                  done
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* Abgabe direkt aus der Terminliste – wie im Lernpfad. */}
      {active && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-head">
              <h2>{localized(active.title, locale)}</h2>
              <button className="btn-icon" title={t('common.cancel')} onClick={closeModal}>
                ✕
              </button>
            </div>
            <div className="modal-body">
              <EvidenceSubmitPanel ev={active} onSubmitted={() => void load()} />
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
