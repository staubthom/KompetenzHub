'use client';
import * as React from 'react'; // Wichtig: React importieren, falls noch nicht da
import { useEffect, useMemo, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AppShell from '../../../components/AppShell';
import TrashIcon from '../../../components/TrashIcon';
import FieldEvidenceModal from '../../../components/FieldEvidenceModal';
import { useToast } from '../../../components/ToastProvider';
import { useI18n, localized, levelLabel } from '../../../lib/i18n';
import {
  modules,
  actionGoals,
  matrix as matrixApi,
  exportMatrixZip,
  descriptors,
  type ModuleDetail,
  type Band,
  type ActionGoal,
  type CompetenceField,
  type MatrixLevel,
} from '../../../lib/api';

/** Kurzes Abgabedatum (TT.MM.JJ) für die Chip-Anzeige – wie in der Lernenden-Matrix. */
function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

export default function ModuleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  // Wir packen das Promise mit React.use() aus
  const unwrappedParams = React.use(params);
  const id = unwrappedParams.id;
  const router = useRouter();
  const toast = useToast();
  const { t, locale } = useI18n();
  const [mod, setMod] = useState<ModuleDetail | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // Modul-Bearbeitung
  const [editMod, setEditMod] = useState(false);
  const [modForm, setModForm] = useState({
    number: '',
    title: '',
    description: '',
    status: 'DRAFT',
  });

  // Handlungsziele
  const [addingGoal, setAddingGoal] = useState(false);
  const [goalForm, setGoalForm] = useState({ code: '', text: '' });
  const [editGoal, setEditGoal] = useState<{ id: string; code: string; text: string } | null>(null);

  // Gütestufen (Matrix-Spalten): Anzahl und Beschriftung sind frei definierbar.
  const [editLevel, setEditLevel] = useState<{ id: string; code: string; label: string } | null>(
    null,
  );

  // Bänder
  const [addingBand, setAddingBand] = useState(false);
  const [bandForm, setBandForm] = useState<{
    code: string;
    description: string;
    goalIds: string[];
  }>({
    code: '',
    description: '',
    goalIds: [],
  });
  const [editBand, setEditBand] = useState<{
    id: string;
    code: string;
    description: string;
    goalIds: string[];
  } | null>(null);

  // Deskriptoren
  const [editingDesc, setEditingDesc] = useState<{ fieldId: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Nachweise je Feld (Modal)
  const [evidenceField, setEvidenceField] = useState<{ id: string; label: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setMod(await modules.get(id));
    } catch {
      setLoadFailed(true);
      toast.error(t('me.loadFailed'));
    }
  }, [id, toast, t]);

  useEffect(() => {
    void load();
  }, [load]);

  function showError(e: unknown) {
    const err = e as { body?: { title?: string } };
    toast.error(err.body?.title ?? t('common.actionFailed'));
  }

  // ── Modul bearbeiten (FA-01) ──────────────────────────────────
  async function handleExport() {
    if (!mod?.matrix) return;
    try {
      const { blob, filename } = await exportMatrixZip(mod.matrix.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(t('me.exportSuccess'));
    } catch (e: unknown) {
      const err = e as { body?: { title?: string } };
      toast.error(err.body?.title ?? t('me.exportFailed'));
    }
  }

  function startEditMod() {
    if (!mod) return;
    setModForm({
      number: mod.number,
      title: mod.title?.de ?? '',
      description: mod.description?.de ?? '',
      status: mod.status,
    });
    setEditMod(true);
  }

  async function saveMod(e: React.FormEvent) {
    e.preventDefault();
    try {
      await modules.update(id, {
        number: modForm.number.trim(),
        title: { de: modForm.title.trim() },
        description: { de: modForm.description.trim() },
        status: modForm.status,
      });
      setEditMod(false);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function handleDeleteModule() {
    if (!mod) return;
    if (!confirm(t('me.confirmDeleteModule'))) return;
    try {
      await modules.remove(id);
      router.replace('/modules');
    } catch (e: unknown) {
      showError(e);
    }
  }

  // ── Handlungsziele (FA-02) ────────────────────────────────────
  async function handleAddGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!goalForm.code) return;
    try {
      await actionGoals.create(id, {
        code: goalForm.code.trim(),
        text: { de: goalForm.text.trim() },
      });
      setAddingGoal(false);
      setGoalForm({ code: '', text: '' });
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function saveEditGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!editGoal) return;
    try {
      await actionGoals.update(editGoal.id, {
        code: editGoal.code.trim(),
        text: { de: editGoal.text.trim() },
      });
      setEditGoal(null);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function handleDeleteGoal(goalId: string) {
    if (!confirm(t('me.confirmDeleteGoal'))) return;
    try {
      await actionGoals.remove(goalId);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  // Reihenfolge per Tausch des sortOrder mit dem Nachbarn
  async function moveGoal(index: number, dir: -1 | 1) {
    if (!mod) return;
    const goals = mod.actionGoals;
    const target = goals[index + dir];
    const current = goals[index];
    if (!target || !current) return;
    try {
      await Promise.all([
        actionGoals.update(current.id, { sortOrder: target.sortOrder }),
        actionGoals.update(target.id, { sortOrder: current.sortOrder }),
      ]);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  // ── Kompetenzbänder (FA-03) ───────────────────────────────────
  function toggleGoalId(setFn: (ids: string[]) => void, ids: string[], goalId: string) {
    setFn(ids.includes(goalId) ? ids.filter((g) => g !== goalId) : [...ids, goalId]);
  }

  // ── Gütestufen (Matrix-Spalten) ──────────────────────────────────

  /** Neue Stufe rechts anfügen – der Server legt für jedes Band ein Feld an. */
  async function handleAddLevel() {
    if (!mod?.matrix) return;
    try {
      await matrixApi.createLevel(mod.matrix.id, {});
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function handleSaveLevel() {
    if (!editLevel) return;
    const code = editLevel.code.trim();
    if (!code) return;
    try {
      await matrixApi.updateLevel(editLevel.id, {
        code,
        label: { de: editLevel.label.trim() },
      });
      setEditLevel(null);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function handleRemoveLevel(level: MatrixLevel) {
    if (!confirm(t('level.removeConfirm').replace('{name}', levelLabel(level, locale)))) return;
    try {
      await matrixApi.removeLevel(level.id);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  /** Stufe um eine Position verschieben – tauscht die sortOrder mit der Nachbarstufe. */
  async function handleMoveLevel(index: number, delta: number) {
    const list = mod?.matrix?.levels ?? [];
    const a = list[index];
    const b = list[index + delta];
    if (!a || !b) return;
    try {
      await matrixApi.updateLevel(a.id, { sortOrder: b.sortOrder });
      await matrixApi.updateLevel(b.id, { sortOrder: a.sortOrder });
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function handleAddBand(e: React.FormEvent) {
    e.preventDefault();
    if (!bandForm.code || !mod?.matrix) return;
    if (bandForm.goalIds.length === 0) {
      toast.error(t('me.bandMustRefGoal'));
      return;
    }
    try {
      await matrixApi.createBand(mod.matrix.id, {
        code: bandForm.code.trim(),
        description: bandForm.description ? { de: bandForm.description.trim() } : undefined,
        actionGoalIds: bandForm.goalIds,
      });
      setAddingBand(false);
      setBandForm({ code: '', description: '', goalIds: [] });
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  function startEditBand(band: Band) {
    setEditBand({
      id: band.id,
      code: band.code,
      description: band.description?.de ?? '',
      goalIds: band.actionGoals.map((a) => a.actionGoal.id),
    });
  }

  async function saveEditBand(e: React.FormEvent) {
    e.preventDefault();
    if (!editBand) return;
    if (editBand.goalIds.length === 0) {
      toast.error(t('me.bandMustRefGoal'));
      return;
    }
    try {
      await matrixApi.updateBand(editBand.id, {
        code: editBand.code.trim(),
        description: { de: editBand.description.trim() },
        actionGoalIds: editBand.goalIds,
      });
      setEditBand(null);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function handleDeleteBand(bandId: string) {
    if (!confirm(t('me.confirmDeleteBand'))) return;
    try {
      await matrixApi.removeBand(bandId);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function moveBand(index: number, dir: -1 | 1) {
    const bands = mod?.matrix?.bands ?? [];
    const current = bands[index];
    const target = bands[index + dir];
    if (!current || !target) return;
    try {
      await Promise.all([
        matrixApi.updateBand(current.id, { sortOrder: target.sortOrder }),
        matrixApi.updateBand(target.id, { sortOrder: current.sortOrder }),
      ]);
      await load();
    } catch (e: unknown) {
      showError(e);
    }
  }

  // ── Deskriptoren (FA-04) ──────────────────────────────────────
  function startEditDesc(field: CompetenceField) {
    setEditingDesc({ fieldId: field.id, text: field.descriptor?.text?.de ?? '' });
  }

  async function saveDescriptor() {
    if (!editingDesc) return;
    setSaving(true);
    try {
      await descriptors.upsert(editingDesc.fieldId, { de: editingDesc.text });
      setEditingDesc(null);
      await load();
    } catch (e: unknown) {
      showError(e);
    } finally {
      setSaving(false);
    }
  }

  // Mögliche Punkte der ganzen Matrix. Ein Nachweis kann an mehreren Feldern
  // hängen → nach ID entdoppeln, sonst wird er mehrfach gezählt.
  const pointsTotal = useMemo(() => {
    const seen = new Set<string>();
    let total = 0;
    for (const band of mod?.matrix?.bands ?? []) {
      for (const field of band.fields) {
        for (const e of field.evidences ?? []) {
          if (seen.has(e.evidence.id)) continue;
          seen.add(e.evidence.id);
          if (e.evidence.maxPoints) total += Number(e.evidence.maxPoints);
        }
      }
    }
    return total;
  }, [mod]);

  if (!mod) {
    return (
      <AppShell>
        <div className="loading">{loadFailed ? t('me.loadFailed') : t('me.loading')}</div>
      </AppShell>
    );
  }

  const bands: Band[] = mod.matrix?.bands ?? [];
  // Spalten der Matrix: frei definierte Gütestufen (Anzahl und Beschriftung frei).
  const levels: MatrixLevel[] = mod.matrix?.levels ?? [];
  const goals: ActionGoal[] = mod.actionGoals;

  return (
    <AppShell>
      <div className="breadcrumb">
        <Link href="/modules">{t('me.modules')}</Link> / {mod.number}
      </div>

      <div className="page-head">
        <div>
          <h1>
            {t('me.module')} {mod.number}
          </h1>
          <p>{mod.title?.de}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className={`badge b-${mod.status.toLowerCase()}`}>
            {t(`modstatus.${mod.status}`)}
          </span>
          <Link className="btn sm" href={`/modules/${id}/lernpfade`}>
            {t('me.paths')}
          </Link>
          <button
            className="btn sm"
            disabled={!mod.matrix}
            onClick={() => {
              void handleExport();
            }}
          >
            {t('me.export')}
          </button>
          <button className="btn sm" onClick={startEditMod}>
            {t('me.editModule')}
          </button>
        </div>
      </div>

      {/* Modul bearbeiten (FA-01) */}
      {editMod && (
        <div className="panel">
          <div className="panel-head">
            <h2>{t('me.editModule')}</h2>
          </div>
          <form
            className="form"
            onSubmit={(e) => {
              void saveMod(e);
            }}
          >
            <label>
              {t('me.moduleNumber')}
              <input
                required
                value={modForm.number}
                onChange={(e) => setModForm((f) => ({ ...f, number: e.target.value }))}
              />
            </label>
            <label>
              {t('me.titleDe')}
              <input
                value={modForm.title}
                onChange={(e) => setModForm((f) => ({ ...f, title: e.target.value }))}
              />
            </label>
            <label>
              {t('me.descDe')}
              <input
                value={modForm.description}
                onChange={(e) => setModForm((f) => ({ ...f, description: e.target.value }))}
              />
            </label>
            <label>
              {t('me.status')}
              <select
                value={modForm.status}
                onChange={(e) => setModForm((f) => ({ ...f, status: e.target.value }))}
              >
                <option value="DRAFT">{t('modstatus.DRAFT')}</option>
                <option value="PUBLISHED">{t('modstatus.PUBLISHED')}</option>
                <option value="ARCHIVED">{t('modstatus.ARCHIVED')}</option>
              </select>
            </label>
            <div className="form-actions" style={{ justifyContent: 'space-between' }}>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  void handleDeleteModule();
                }}
              >
                <TrashIcon /> {t('me.deleteModule')}
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setEditMod(false)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn primary">
                  {t('common.save')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Handlungsziele (FA-02) */}
      <div className="panel">
        <div className="panel-head">
          <h2>{t('me.goals')}</h2>
          <button className="btn sm" onClick={() => setAddingGoal(true)}>
            {t('me.addGoal')}
          </button>
        </div>

        {addingGoal && (
          <form
            className="form-inline"
            onSubmit={(e) => {
              void handleAddGoal(e);
            }}
          >
            <input
              required
              placeholder={t('me.goalCodePlaceholder')}
              value={goalForm.code}
              onChange={(e) => setGoalForm((f) => ({ ...f, code: e.target.value }))}
              style={{ width: 90 }}
            />
            <input
              placeholder={t('me.goalTextPlaceholder')}
              value={goalForm.text}
              onChange={(e) => setGoalForm((f) => ({ ...f, text: e.target.value }))}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn primary sm">
              {t('me.add')}
            </button>
            <button type="button" className="btn sm" onClick={() => setAddingGoal(false)}>
              ✕
            </button>
          </form>
        )}

        {goals.length === 0 ? (
          <div className="empty">
            <p>{t('me.noGoals')}</p>
          </div>
        ) : (
          <ul className="hz-list">
            {goals.map((g, i) => (
              <li key={g.id} className="hz-item">
                {editGoal?.id === g.id ? (
                  <form
                    className="form-inline"
                    style={{ flex: 1, padding: 0, border: 'none' }}
                    onSubmit={(e) => {
                      void saveEditGoal(e);
                    }}
                  >
                    <input
                      value={editGoal.code}
                      onChange={(e) => setEditGoal((d) => d && { ...d, code: e.target.value })}
                      style={{ width: 90 }}
                    />
                    <input
                      value={editGoal.text}
                      onChange={(e) => setEditGoal((d) => d && { ...d, text: e.target.value })}
                      style={{ flex: 1 }}
                    />
                    <button type="submit" className="btn primary sm">
                      {t('common.save')}
                    </button>
                    <button type="button" className="btn sm" onClick={() => setEditGoal(null)}>
                      ✕
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="hz-code">{g.code}</span>
                    <span style={{ flex: 1 }}>{g.text?.de ?? '—'}</span>
                    <button
                      className="btn-icon"
                      title={t('fe.moveUp')}
                      disabled={i === 0}
                      onClick={() => {
                        void moveGoal(i, -1);
                      }}
                    >
                      ▲
                    </button>
                    <button
                      className="btn-icon"
                      title={t('fe.moveDown')}
                      disabled={i === goals.length - 1}
                      onClick={() => {
                        void moveGoal(i, 1);
                      }}
                    >
                      ▼
                    </button>
                    <button
                      className="btn sm"
                      onClick={() =>
                        setEditGoal({ id: g.id, code: g.code, text: g.text?.de ?? '' })
                      }
                    >
                      {t('common.edit')}
                    </button>
                    <button
                      className="btn-icon"
                      title={t('common.delete')}
                      onClick={() => {
                        void handleDeleteGoal(g.id);
                      }}
                    >
                      <TrashIcon />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Matrix-Editor (FA-03 + FA-04) */}
      <div className="panel">
        <div className="panel-head">
          <h2>{t('me.matrix')}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {pointsTotal > 0 && (
              <span className="badge b-archived" title={t('me.pointsTotalHint')}>
                Σ {pointsTotal} {t('common.points')}
              </span>
            )}
            <button className="btn sm" onClick={() => void handleAddLevel()} disabled={!mod.matrix}>
              {t('level.add')}
            </button>
            <button
              className="btn sm"
              onClick={() => setAddingBand(true)}
              disabled={goals.length === 0}
            >
              {t('me.addBand')}
            </button>
          </div>
        </div>

        {goals.length === 0 && (
          <div className="empty">
            <p>{t('me.needGoalsFirst')}</p>
          </div>
        )}

        {editLevel && (
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveLevel();
            }}
          >
            <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ width: 130 }}>
                {t('level.code')}
                <input
                  required
                  placeholder="z. B. A1.1"
                  value={editLevel.code}
                  onChange={(e) => setEditLevel((l) => l && { ...l, code: e.target.value })}
                />
              </label>
              <label style={{ flex: 1 }}>
                {t('level.label')}
                <input
                  placeholder={t('common.optional')}
                  value={editLevel.label}
                  onChange={(e) => setEditLevel((l) => l && { ...l, label: e.target.value })}
                />
              </label>
            </div>
            <div className="form-actions">
              <button type="button" className="btn" onClick={() => setEditLevel(null)}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn primary">
                {t('common.save')}
              </button>
            </div>
          </form>
        )}

        {addingBand && (
          <form
            className="form"
            onSubmit={(e) => {
              void handleAddBand(e);
            }}
          >
            <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ width: 130 }}>
                {t('me.code')}
                <input
                  required
                  placeholder="z. B. A1"
                  value={bandForm.code}
                  onChange={(e) => setBandForm((f) => ({ ...f, code: e.target.value }))}
                />
              </label>
              <label style={{ flex: 1 }}>
                {t('me.descDe')}
                <input
                  placeholder={t('common.optional')}
                  value={bandForm.description}
                  onChange={(e) => setBandForm((f) => ({ ...f, description: e.target.value }))}
                />
              </label>
            </div>
            <fieldset className="goal-picker">
              <legend>{t('me.refGoals')}</legend>
              {goals.map((g) => (
                <label key={g.id} className="goal-check">
                  <input
                    type="checkbox"
                    checked={bandForm.goalIds.includes(g.id)}
                    onChange={() =>
                      toggleGoalId(
                        (ids) => setBandForm((f) => ({ ...f, goalIds: ids })),
                        bandForm.goalIds,
                        g.id,
                      )
                    }
                  />
                  <span className="hz-code">{g.code}</span> {g.text?.de ?? ''}
                </label>
              ))}
            </fieldset>
            <div className="form-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setAddingBand(false);
                  setBandForm({ code: '', description: '', goalIds: [] });
                }}
              >
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn primary">
                {t('me.createBand')}
              </button>
            </div>
          </form>
        )}

        {bands.length === 0 ? (
          <div className="empty">
            <span className="ic">▦</span>
            <p>{t('me.noBands')}</p>
          </div>
        ) : (
          <div
            className="matrix"
            // Spaltenraster folgt der Anzahl frei definierter Gütestufen.
            style={
              {
                '--matrix-levels': `repeat(${Math.max(levels.length, 1)}, minmax(200px, 1fr))`,
              } as React.CSSProperties
            }
          >
            <div className="matrix-header">
              <div>{t('me.colBand')}</div>
              {levels.map((lvl, li) => (
                <div key={lvl.id} className="level-head">
                  <span className="level-head-name" title={lvl.code}>
                    {levelLabel(lvl, locale)}
                  </span>
                  <span className="level-head-acts">
                    <button
                      className="btn-icon"
                      title={t('level.moveLeft')}
                      disabled={li === 0}
                      onClick={() => void handleMoveLevel(li, -1)}
                    >
                      ←
                    </button>
                    <button
                      className="btn-icon"
                      title={t('level.moveRight')}
                      disabled={li === levels.length - 1}
                      onClick={() => void handleMoveLevel(li, 1)}
                    >
                      →
                    </button>
                    <button
                      className="btn-icon"
                      title={t('level.edit')}
                      onClick={() =>
                        setEditLevel({
                          id: lvl.id,
                          code: lvl.code,
                          label: localized(lvl.label, locale),
                        })
                      }
                    >
                      ✎
                    </button>
                    <button
                      className="btn-icon"
                      title={levels.length <= 1 ? t('level.lastOne') : t('level.remove')}
                      disabled={levels.length <= 1}
                      onClick={() => void handleRemoveLevel(lvl)}
                    >
                      <TrashIcon />
                    </button>
                  </span>
                </div>
              ))}
              <div></div>
            </div>

            {bands.map((band, i) => (
              <div key={band.id} className="matrix-row">
                <div className="band-col">
                  <div className="band-code">{band.code}</div>
                  {band.description?.de && <div className="band-desc">{band.description.de}</div>}
                  <div className="band-goals">
                    {band.actionGoals.map((a) => (
                      <span key={a.actionGoal.id} className="goal-chip">
                        HZ {a.actionGoal.code}
                      </span>
                    ))}
                  </div>
                </div>

                {levels.map((lvl) => {
                  const field = band.fields.find((f) => f.levelId === lvl.id);
                  if (!field) return <div key={lvl.id} className="level-col" />;
                  const isEditing = editingDesc?.fieldId === field.id;
                  return (
                    <div key={field.id} className="level-col">
                      {isEditing ? (
                        <div className="desc-editor">
                          <textarea
                            // Fokus folgt dem gerade geöffneten Deskriptor-Editor (a11y-konform)

                            autoFocus
                            rows={3}
                            value={editingDesc.text}
                            onChange={(e) =>
                              setEditingDesc((d) => d && { ...d, text: e.target.value })
                            }
                            placeholder={t('me.descPlaceholder')}
                          />
                          <div className="desc-editor-btns">
                            <button
                              className="btn primary sm"
                              disabled={saving}
                              onClick={() => {
                                void saveDescriptor();
                              }}
                            >
                              {saving ? '…' : t('common.save')}
                            </button>
                            <button className="btn sm" onClick={() => setEditingDesc(null)}>
                              ✕
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            className="field-btn"
                            title={t('me.editDescriptor')}
                            onClick={() => startEditDesc(field)}
                          >
                            <span className="field-code">{field.code}</span>
                            {field.descriptor?.text?.de ? (
                              <span className="descriptor-text">{field.descriptor.text.de}</span>
                            ) : (
                              <span className="descriptor-empty">{t('me.descPlaceholder')}</span>
                            )}
                          </button>
                          <div className="field-evidence">
                            {(field.evidences ?? []).map((e) => {
                              const maxPoints = e.evidence.maxPoints
                                ? Number(e.evidence.maxPoints)
                                : null;
                              const due = e.evidence.dueAt;
                              const overdue = !!due && new Date(due) < new Date();
                              return (
                                <span
                                  key={e.evidence.id}
                                  className="evidence-chip"
                                  title={e.evidence.title?.de}
                                >
                                  📎 {e.evidence.title?.de}
                                  {!e.evidence.isVisible && (
                                    <span className="ev-hidden"> {t('me.hidden')}</span>
                                  )}
                                  {(maxPoints != null || due) && (
                                    <span className="chip-meta">
                                      {maxPoints != null && (
                                        <span className="chip-meta-pts">
                                          {maxPoints} {t('common.points')}
                                        </span>
                                      )}
                                      {due && (
                                        <span className={overdue ? 'overdue' : undefined}>
                                          📅 {shortDate(due)}
                                        </span>
                                      )}
                                    </span>
                                  )}
                                </span>
                              );
                            })}
                            <button
                              className="evidence-add"
                              onClick={() =>
                                setEvidenceField({
                                  id: field.id,
                                  label: `${band.code} · ${levelLabel(lvl, locale)}`,
                                })
                              }
                            >
                              {t('me.addEvidence')}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}

                <div className="act-col">
                  <button
                    className="btn-icon"
                    title={t('fe.moveUp')}
                    disabled={i === 0}
                    onClick={() => {
                      void moveBand(i, -1);
                    }}
                  >
                    ▲
                  </button>
                  <button
                    className="btn-icon"
                    title={t('fe.moveDown')}
                    disabled={i === bands.length - 1}
                    onClick={() => {
                      void moveBand(i, 1);
                    }}
                  >
                    ▼
                  </button>
                  <button
                    className="btn-icon"
                    title={t('me.editBand')}
                    onClick={() => startEditBand(band)}
                  >
                    ✎
                  </button>
                  <button
                    className="btn-icon"
                    title={t('me.deleteBand')}
                    onClick={() => {
                      void handleDeleteBand(band.id);
                    }}
                  >
                    <TrashIcon />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Band bearbeiten (FA-03) */}
      {editBand && (
        <div className="panel">
          <div className="panel-head">
            <h2>
              {t('me.editBand')} · {editBand.code}
            </h2>
          </div>
          <form
            className="form"
            onSubmit={(e) => {
              void saveEditBand(e);
            }}
          >
            <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ width: 130 }}>
                {t('me.code')}
                <input
                  value={editBand.code}
                  onChange={(e) => setEditBand((d) => d && { ...d, code: e.target.value })}
                />
              </label>
              <label style={{ flex: 1 }}>
                {t('me.descDe')}
                <input
                  value={editBand.description}
                  onChange={(e) => setEditBand((d) => d && { ...d, description: e.target.value })}
                />
              </label>
            </div>
            <fieldset className="goal-picker">
              <legend>{t('me.refGoals')}</legend>
              {goals.map((g) => (
                <label key={g.id} className="goal-check">
                  <input
                    type="checkbox"
                    checked={editBand.goalIds.includes(g.id)}
                    onChange={() =>
                      setEditBand(
                        (d) =>
                          d && {
                            ...d,
                            goalIds: d.goalIds.includes(g.id)
                              ? d.goalIds.filter((x) => x !== g.id)
                              : [...d.goalIds, g.id],
                          },
                      )
                    }
                  />
                  <span className="hz-code">{g.code}</span> {g.text?.de ?? ''}
                </label>
              ))}
            </fieldset>
            <div className="form-actions">
              <button type="button" className="btn" onClick={() => setEditBand(null)}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn primary">
                {t('common.save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Nachweise je Kompetenzfeld (Modal) */}
      {evidenceField && (
        <FieldEvidenceModal
          moduleId={id}
          fieldId={evidenceField.id}
          fieldLabel={evidenceField.label}
          onClose={() => setEvidenceField(null)}
          onChanged={() => {
            void load();
          }}
        />
      )}
    </AppShell>
  );
}
