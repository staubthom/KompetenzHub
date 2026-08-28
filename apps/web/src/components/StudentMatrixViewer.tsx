'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import ScoreLegend from './ScoreLegend';
import SubmissionGrader from './SubmissionGrader';
import TeacherAttachGrader from './TeacherAttachGrader';
import { useToast } from './ToastProvider';
import { useI18n, localized, levelLabel } from '../lib/i18n';
import { chipStatusClass, pointsLabel, scoreTitle } from '../lib/score';
import {
  matrix as matrixApi,
  type MatrixResponse,
  type Band,
  type CompetenceField,
} from '../lib/api';
import { usePluginTabs } from '../plugins/usePluginTabs';

function chipIcon(status?: string): string {
  switch (status) {
    case 'GRADED':
      return '✅';
    case 'REJECTED':
      return '↩';
    case 'SUBMITTED':
      return '⏳';
    default:
      return '📎';
  }
}

/** Kurzes Abgabedatum (TT.MM.JJ) für die Chip-Anzeige – wie in der Lernenden-Matrix. */
function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

/**
 * Lehrer-Drilldown: zeigt die Matrix einer lernenden Person (Modulanlässe →
 * Mitglieder-Zeile). Über die Nachweis-Chips gelangt die Lehrperson direkt in die
 * Bewertung/Nachbewertung der jeweiligen Einreichung. Nachbewertungen werden
 * serverseitig in der Historie festgehalten.
 */
export default function StudentMatrixViewer({
  enrollmentId,
  moduleId,
  displayName,
  onClose,
}: {
  enrollmentId: string;
  moduleId: string;
  displayName: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const { t, locale } = useI18n();
  const [matrix, setMatrix] = useState<MatrixResponse | null>(null);
  const [gradingSubId, setGradingSubId] = useState<string | null>(null);
  // Drilldown für die Einreichungsart „von Lehrperson angefügt".
  const [attachView, setAttachView] = useState<{
    evidenceId: string;
    evidenceTitle: string;
    maxPoints: number | null;
    submissionId: string | null;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<string>('matrix');

  // Plugin-Tabs (z. B. "Notizen") für diese lernende Person.
  const pluginTabs = usePluginTabs('teacher.studentMatrix.tabs', {
    enrollmentId,
    moduleId,
    displayName,
  });
  const activePluginTab = pluginTabs.find((tb) => tb.id === activeTab);

  const chipStatusLabel = (status?: string) => (status ? t(`chip.${status}`) : t('chip.OPEN'));

  const reload = useCallback(async () => {
    try {
      setMatrix(await matrixApi.get(moduleId, enrollmentId));
    } catch {
      toast.error(t('toast.matrixLoadFailed'));
    }
  }, [moduleId, enrollmentId, toast, t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Escape schliesst die Matrix-Ansicht (nicht aber den Bewertungs-Drilldown).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !gradingSubId && !attachView) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, gradingSubId, attachView]);

  const bands: Band[] = matrix?.matrix?.bands ?? [];
  // Spalten der Matrix: frei definierte Gütestufen (beliebig viele).
  const levels = matrix?.matrix?.levels ?? [];

  // Punkte-Zusammenfassung wie in der Lernenden-Matrix: bereits bewertete vs.
  // total mögliche Punkte. Nachweise können an mehreren Feldern hängen → entdoppeln.
  const pointsSummary = useMemo(() => {
    const seen = new Set<string>();
    let total = 0;
    let earned = 0;
    for (const band of bands) {
      for (const field of band.fields) {
        for (const e of field.evidences ?? []) {
          if (seen.has(e.evidence.id)) continue;
          seen.add(e.evidence.id);
          if (e.evidence.maxPoints) total += Number(e.evidence.maxPoints);
          const sub = e.evidence.submissions?.[0];
          if (sub?.status === 'GRADED' && sub.points != null) earned += Number(sub.points);
        }
      }
    }
    return { total, earned, hasPoints: total > 0 };
  }, [bands]);

  return (
    <div className="modal-overlay">
      <div
        className="modal modal-wide"
        role="dialog"
        aria-modal="true"
        aria-label={`${t('cl.viewMatrix')} – ${displayName}`}
      >
        <div className="modal-head">
          <h2>
            {gradingSubId ? t('bw.grade') : attachView ? t('ta.heading') : t('cl.viewMatrix')} ·{' '}
            {displayName}
            {matrix?.module ? ` · ${t('common.module')} ${matrix.module.number}` : ''}
          </h2>
          {pointsSummary.hasPoints && !gradingSubId && !attachView && (
            <span className="badge b-published" title={t('mx.pointsSummaryHint')}>
              ✓ {pointsSummary.earned} / {pointsSummary.total} {t('common.points')}
            </span>
          )}
          <button className="btn-icon" title={t('common.close')} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">
          {/* Tab-Leiste: Kern-Tab "Matrix" + zusätzliche Plugin-Tabs (Tab-Slot) */}
          {pluginTabs.length > 0 && !gradingSubId && !attachView && (
            <div
              className="seg"
              role="group"
              aria-label={t('cl.viewMatrix')}
              style={{ marginBottom: 14 }}
            >
              <button aria-pressed={activeTab === 'matrix'} onClick={() => setActiveTab('matrix')}>
                ▦ {t('cl.viewMatrix')}
              </button>
              {pluginTabs.map((tb) => (
                <button
                  key={tb.id}
                  aria-pressed={activeTab === tb.id}
                  onClick={() => {
                    setGradingSubId(null);
                    setActiveTab(tb.id);
                  }}
                >
                  {tb.icon ? `${tb.icon} ` : ''}
                  {tb.label}
                </button>
              ))}
            </div>
          )}

          {activePluginTab && !gradingSubId && !attachView ? (
            activePluginTab.render()
          ) : gradingSubId ? (
            <SubmissionGrader
              id={gradingSubId}
              backLabel={t('cl.viewMatrix')}
              onBack={() => {
                setGradingSubId(null);
                void reload();
              }}
              onSaved={() => void reload()}
            />
          ) : attachView ? (
            <TeacherAttachGrader
              evidenceId={attachView.evidenceId}
              enrollmentId={enrollmentId}
              evidenceTitle={attachView.evidenceTitle}
              displayName={displayName}
              levels={levels}
              maxPoints={attachView.maxPoints}
              existingSubmissionId={attachView.submissionId}
              onBack={() => {
                setAttachView(null);
                void reload();
              }}
              onSaved={() => void reload()}
            />
          ) : !matrix ? (
            <div className="loading">{t('common.loading')}</div>
          ) : bands.length === 0 ? (
            <div className="empty">
              <span className="ic">▦</span>
              <p>{t('mx.noMatrix')}</p>
            </div>
          ) : (
            <div className="tablewrap">
              <table className="smatrix">
                <thead>
                  <tr>
                    <th>{t('mx.band')}</th>
                    {levels.map((lvl) => (
                      <th key={lvl.id}>{levelLabel(lvl, locale)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bands.map((band) => (
                    <tr key={band.id}>
                      <td className="smatrix-band">
                        <div className="band-code">{band.code}</div>
                        {localized(band.description, locale) && (
                          <div className="band-desc">{localized(band.description, locale)}</div>
                        )}
                      </td>
                      {levels.map((lvl) => {
                        const field = band.fields.find(
                          (f: CompetenceField) => f.levelId === lvl.id,
                        );
                        const evidences = field?.evidences ?? [];
                        const descText = localized(field?.descriptor?.text, locale);
                        return (
                          <td key={lvl.id} className="smatrix-cell">
                            {descText ? (
                              <>
                                <span className="field-code">{field!.code}</span>
                                <span className="descriptor-text">{descText}</span>
                              </>
                            ) : (
                              <span className="descriptor-empty">—</span>
                            )}
                            {evidences.length > 0 && (
                              <div
                                className="field-evidence"
                                style={{ borderTop: 'none', padding: '8px 0 0' }}
                              >
                                {evidences.map((e) => {
                                  const sub = e.evidence.submissions?.[0];
                                  const st = sub?.status;
                                  // Gleiche Punkteskala wie in der Lernenden-Ansicht.
                                  const maxPoints = e.evidence.maxPoints;
                                  const points = sub?.points ?? null;
                                  const ptsText = pointsLabel(t, st, points, maxPoints);
                                  const due = e.evidence.dueAt;
                                  const overdue =
                                    !!due && new Date(due) < new Date() && st !== 'GRADED';
                                  const teacherAttached =
                                    e.evidence.config?.allowTeacherAttached === true;
                                  const title = teacherAttached
                                    ? `📎 ${t('ta.openLabel')}`
                                    : sub
                                      ? `${scoreTitle(t, chipStatusLabel(st), st, points, maxPoints)} · ${t('cl.openGrading')}`
                                      : t('cl.notSubmittedYet');
                                  return (
                                    <button
                                      key={e.evidence.id}
                                      className={`evidence-chip evidence-chip-btn ${chipStatusClass(st, points, maxPoints)}`}
                                      title={title}
                                      onClick={() => {
                                        if (teacherAttached) {
                                          setAttachView({
                                            evidenceId: e.evidence.id,
                                            evidenceTitle: localized(e.evidence.title, locale),
                                            maxPoints:
                                              e.evidence.maxPoints != null
                                                ? Number(e.evidence.maxPoints)
                                                : null,
                                            submissionId: sub?.id ?? null,
                                          });
                                        } else if (sub) {
                                          setGradingSubId(sub.id);
                                        } else {
                                          toast.info(t('cl.notSubmittedYet'));
                                        }
                                      }}
                                    >
                                      {chipIcon(st)} {localized(e.evidence.title, locale)}
                                      {/* Lehrpersonen sehen auch noch nicht
                                          freigegebene Nachweise – kennzeichnen,
                                          damit klar ist, was die lernende Person
                                          (noch) nicht sieht. */}
                                      {!e.evidence.isVisible && (
                                        <span className="ev-hidden"> {t('me.hidden')}</span>
                                      )}
                                      {(ptsText || due) && (
                                        <span className="chip-meta">
                                          {ptsText && (
                                            <span
                                              className={`chip-meta-pts${st === 'GRADED' ? ' chip-score' : ''}`}
                                            >
                                              {ptsText}
                                            </span>
                                          )}
                                          {due && (
                                            <span className={overdue ? 'overdue' : undefined}>
                                              📅 {shortDate(due)}
                                            </span>
                                          )}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <ScoreLegend />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
