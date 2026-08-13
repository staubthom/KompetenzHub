'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import AppShell from '../../../components/AppShell';
import SubmissionGrader from '../../../components/SubmissionGrader';
import { useToast } from '../../../components/ToastProvider';
import { useI18n, localized } from '../../../lib/i18n';
import { submissions, classes, type SubmissionListItem, type ClassSummary } from '../../../lib/api';

const STATUS_BADGE: Record<string, string> = {
  SUBMITTED: 'b-draft',
  GRADED: 'b-published',
  REJECTED: 'b-archived',
};

/** Wurde nach Ablauf der Frist eingereicht? */
function isLate(submittedAt: string | null, dueAt: string | null): boolean {
  if (!submittedAt || !dueAt) return false;
  return new Date(submittedAt) > new Date(dueAt);
}

function BewertenPageInner() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [list, setList] = useState<SubmissionListItem[] | null>(null);
  const [classList, setClassList] = useState<ClassSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState('SUBMITTED');
  const [classFilter, setClassFilter] = useState('');
  // Suche/Filter über die geladene Liste (FA: Lernende:r und Nachweis finden).
  const [search, setSearch] = useState('');
  const [learnerFilter, setLearnerFilter] = useState('');
  const [evidenceFilter, setEvidenceFilter] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const toast = useToast();

  // Deep-Link aus der Fortschritts-Heatmap: ?submission=<id> öffnet die Bewertung
  // direkt, ohne dass in der Liste gesucht werden muss.
  const deepLinkId = searchParams.get('submission');
  useEffect(() => {
    if (deepLinkId) setActiveId(deepLinkId);
  }, [deepLinkId]);

  async function loadList() {
    try {
      setList(
        await submissions.list({
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(classFilter ? { classId: classFilter } : {}),
        }),
      );
    } catch {
      toast.error(t('toast.submissionsLoadFailed'));
    }
  }
  useEffect(() => {
    void loadList();
  }, [statusFilter, classFilter]);

  useEffect(() => {
    void (async () => {
      try {
        setClassList(await classes.list());
      } catch {
        /* ignore */
      }
    })();
  }, []);

  // Auswahllisten aus der ungefilterten Liste, damit die Optionen beim Filtern
  // nicht zusammenschrumpfen.
  const learnerOptions = useMemo(() => {
    const names = new Set((list ?? []).map((s) => s.enrollment.displayName));
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [list]);

  const evidenceOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const s of list ?? []) byId.set(s.evidence.id, localized(s.evidence.title, locale));
    return [...byId.entries()]
      .map(([id, title]) => ({ id, title }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [list, locale]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (list ?? []).filter((s) => {
      if (learnerFilter && s.enrollment.displayName !== learnerFilter) return false;
      if (evidenceFilter && s.evidence.id !== evidenceFilter) return false;
      if (!q) return true;
      // Freitext trifft Name der lernenden Person ODER Titel des Nachweises.
      const haystack = `${s.enrollment.displayName} ${localized(s.evidence.title, locale)}`;
      return haystack.toLowerCase().includes(q);
    });
  }, [list, search, learnerFilter, evidenceFilter, locale]);

  const filtersActive = !!(search.trim() || learnerFilter || evidenceFilter);

  function resetFilters() {
    setSearch('');
    setLearnerFilter('');
    setEvidenceFilter('');
  }

  /** Zurück aus der Bewertung: Deep-Link-Parameter entfernen, damit er nicht klebt. */
  function closeGrader() {
    setActiveId(null);
    if (deepLinkId) router.replace('/lehrer/bewerten');
    void loadList();
  }

  if (activeId) {
    return (
      <AppShell>
        <SubmissionGrader id={activeId} onBack={closeGrader} onSaved={() => void loadList()} />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="breadcrumb">
        {t('common.overview')} / {t('bw.title')}
      </div>
      <div className="page-head">
        <div>
          <h1>{t('bw.title')}</h1>
          <p>{t('bw.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {classList.length > 0 && (
            <select
              className="inline-select"
              style={{ minWidth: 180 }}
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
            >
              <option value="">{t('bw.allClasses')}</option>
              {classList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <div className="seg" role="group" aria-label="Status">
            {['SUBMITTED', 'GRADED', 'REJECTED'].map((s) => (
              <button key={s} aria-pressed={statusFilter === s} onClick={() => setStatusFilter(s)}>
                {t(`status.${s}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Suchen/Filtern nach lernender Person und Nachweis */}
      <div className="filterbar">
        <input
          type="search"
          className="text-input"
          style={{ flex: '1 1 220px', minWidth: 180 }}
          placeholder={t('bw.searchPlaceholder')}
          aria-label={t('bw.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="inline-select"
          style={{ minWidth: 170 }}
          aria-label={t('bw.filterLearner')}
          value={learnerFilter}
          onChange={(e) => setLearnerFilter(e.target.value)}
        >
          <option value="">{t('bw.allLearners')}</option>
          {learnerOptions.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <select
          className="inline-select"
          style={{ minWidth: 190 }}
          aria-label={t('bw.filterEvidence')}
          value={evidenceFilter}
          onChange={(e) => setEvidenceFilter(e.target.value)}
        >
          <option value="">{t('bw.allEvidences')}</option>
          {evidenceOptions.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
        {filtersActive && (
          <>
            <button className="btn sm" onClick={resetFilters}>
              {t('bw.resetFilters')}
            </button>
            <span className="kh-muted" style={{ fontSize: 12 }}>
              {t('bw.matchCount')
                .replace('{n}', String(filtered.length))
                .replace('{total}', String(list?.length ?? 0))}
            </span>
          </>
        )}
      </div>

      <div className="panel">
        {!list ? (
          <div className="loading">{t('bw.loading')}</div>
        ) : list.length === 0 ? (
          <div className="empty">
            <span className="ic">✓</span>
            <p>
              {t('bw.emptyStatus')} „{t(`status.${statusFilter}`)}".
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty">
            <span className="ic">⌕</span>
            <p>{t('bw.noMatches')}</p>
            <button className="btn sm" onClick={resetFilters}>
              {t('bw.resetFilters')}
            </button>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{t('bw.colLearner')}</th>
                <th>{t('bw.colEvidence')}</th>
                <th>{t('bw.colClass')}</th>
                <th>{t('bw.colSubmitted')}</th>
                <th>{t('common.status')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.id}>
                  <td>{s.enrollment.displayName}</td>
                  <td>{localized(s.evidence.title, locale)}</td>
                  <td className="kh-muted">{s.enrollment.class?.name ?? '—'}</td>
                  <td
                    className={isLate(s.submittedAt, s.evidence.dueAt) ? 'late-cell' : 'kh-muted'}
                  >
                    {s.submittedAt ? new Date(s.submittedAt).toLocaleString() : '—'}
                    {isLate(s.submittedAt, s.evidence.dueAt) && (
                      <span className="late-tag"> · {t('bw.late')}</span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${STATUS_BADGE[s.status] ?? 'b-archived'}`}>
                      {t(`status.${s.status}`)}
                    </span>
                  </td>
                  <td>
                    <button className="btn sm" onClick={() => setActiveId(s.id)}>
                      {t('common.open')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </AppShell>
  );
}

export default function BewertenPage() {
  return (
    <Suspense>
      <BewertenPageInner />
    </Suspense>
  );
}
