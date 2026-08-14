'use client';

import { useCallback, useEffect, useState } from 'react';
import RichTextEditor from './RichTextEditor';
import DueDatePicker, { localDayKey } from './DueDatePicker';
import TrashIcon from './TrashIcon';
import { useToast } from './ToastProvider';
import { useI18n } from '../lib/i18n';
import { evidence, uploadRichTextImage, uploadAttachment, type Evidence } from '../lib/api';

interface Draft {
  title: string;
  instructions: string;
  isVisible: boolean;
  dueAt: string;
  allowFile: boolean;
  allowLink: boolean;
  allowText: boolean;
  allowScreenshot: boolean;
  allowScreencast: boolean;
  allowPaste: boolean;
  allowExpertTalk: boolean;
  allowTeacherAttached: boolean;
  allowedFileTypes: string;
  maxFileSizeMb: string;
  maxPoints: string;
  attachmentKey: string;
  attachmentName: string;
}

function emptyDraft(): Draft {
  return {
    title: '',
    instructions: '',
    isVisible: true,
    dueAt: '',
    allowFile: true,
    allowLink: true,
    allowText: true,
    allowScreenshot: false,
    allowScreencast: false,
    allowPaste: false,
    allowExpertTalk: false,
    allowTeacherAttached: false,
    allowedFileTypes: 'pdf, png, jpg, zip, md',
    maxFileSizeMb: '10',
    maxPoints: '',
    attachmentKey: '',
    attachmentName: '',
  };
}

/**
 * UTC-ISO vom Server → lokale Wandzeit `YYYY-MM-DDTHH:mm` fürs Eingabefeld.
 * Ein `slice(0, 16)` auf dem ISO-String würde die UTC-Zeit anzeigen und den
 * Termin bei jedem erneuten Speichern um den Zonen-Offset verschieben.
 */
function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${localDayKey(d)}T${hh}:${mm}`;
}

export default function FieldEvidenceModal({
  moduleId,
  fieldId,
  fieldLabel,
  onClose,
  onChanged,
}: {
  moduleId: string;
  fieldId: string;
  fieldLabel: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const { t } = useI18n();
  const [list, setList] = useState<Evidence[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [attBusy, setAttBusy] = useState(false);
  // Kriteriendokument hängt am gespeicherten Nachweis und wird sofort persistiert,
  // nicht erst beim Speichern des Formulars – darum ausserhalb von `draft`.
  const [rubricName, setRubricName] = useState('');
  const [rubricBusy, setRubricBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const all = await evidence.list(moduleId);
      setList(all.filter((e) => e.fields.some((f) => f.fieldId === fieldId)));
    } catch {
      toast.error(t('fe.loadFailed'));
    }
  }, [moduleId, fieldId, toast, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Komplexes Modal: schliesst NICHT beim Klick daneben, aber via Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function showError(e: unknown) {
    const err = e as { body?: { title?: string } };
    toast.error(err.body?.title ?? t('common.actionFailed'));
  }

  async function uploadTeacherAttachment(file: File) {
    if (!draft) return;
    setAttBusy(true);
    try {
      const { key, name } = await uploadAttachment(file);
      setDraft({ ...draft, attachmentKey: key, attachmentName: name });
      toast.success(t('fe.attachUploaded'));
    } catch (e: unknown) {
      showError(e);
    } finally {
      setAttBusy(false);
    }
  }

  /** Kriteriendokument hochladen: Datei nach S3, danach Text serverseitig extrahieren. */
  async function uploadRubric(file: File) {
    if (!editId) return;
    setRubricBusy(true);
    try {
      const { key, name } = await uploadAttachment(file);
      const updated = await evidence.setRubric(editId, key, name);
      setRubricName(updated.rubricName ?? name);
      toast.success(t('fe.rubricUploaded'));
      await load();
    } catch (e: unknown) {
      showError(e);
    } finally {
      setRubricBusy(false);
    }
  }

  async function deleteRubric() {
    if (!editId) return;
    setRubricBusy(true);
    try {
      await evidence.removeRubric(editId);
      setRubricName('');
      toast.success(t('fe.rubricRemoved'));
      await load();
    } catch (e: unknown) {
      showError(e);
    } finally {
      setRubricBusy(false);
    }
  }

  function startCreate() {
    setEditId(null);
    setRubricName('');
    setDraft(emptyDraft());
  }

  function startEdit(ev: Evidence) {
    setEditId(ev.id);
    setRubricName(ev.rubricName ?? '');
    setDraft({
      title: ev.title?.de ?? '',
      instructions: ev.instructions?.de ?? '',
      isVisible: ev.isVisible,
      dueAt: isoToLocalInput(ev.dueAt),
      allowFile: ev.config.allowFile !== false,
      allowLink: ev.config.allowLink !== false,
      allowText: ev.config.allowText !== false,
      allowScreenshot: ev.config.allowScreenshot === true,
      allowScreencast: ev.config.allowScreencast === true,
      allowPaste: ev.config.allowPaste === true,
      allowExpertTalk: ev.config.allowExpertTalk === true,
      allowTeacherAttached: ev.config.allowTeacherAttached === true,
      allowedFileTypes: (ev.config.allowedFileTypes ?? []).join(', '),
      maxFileSizeMb: String(ev.config.maxFileSizeMb ?? 10),
      maxPoints: ev.maxPoints ?? '',
      attachmentKey: ev.config.attachmentKey ?? '',
      attachmentName: ev.config.attachmentName ?? '',
    });
  }

  async function save() {
    if (!draft) return;
    if (!draft.title.trim()) {
      toast.error(t('fe.titleRequired'));
      return;
    }
    const payload = {
      title: { de: draft.title.trim() },
      instructions: { de: draft.instructions },
      isVisible: draft.isVisible,
      dueAt: draft.dueAt ? new Date(draft.dueAt).toISOString() : null,
      maxPoints: draft.maxPoints ? Number(draft.maxPoints) : undefined,
      config: {
        allowFile: draft.allowFile,
        allowLink: draft.allowLink,
        allowText: draft.allowText,
        allowScreenshot: draft.allowScreenshot,
        allowScreencast: draft.allowScreencast,
        allowPaste: draft.allowPaste,
        allowExpertTalk: draft.allowExpertTalk,
        allowTeacherAttached: draft.allowTeacherAttached,
        allowedFileTypes: draft.allowedFileTypes
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        maxFileSizeMb: draft.maxFileSizeMb ? Number(draft.maxFileSizeMb) : undefined,
        ...(draft.attachmentKey
          ? { attachmentKey: draft.attachmentKey, attachmentName: draft.attachmentName }
          : {}),
      },
    };
    try {
      if (editId) {
        await evidence.update(editId, payload);
      } else {
        await evidence.create({ ...payload, moduleId, fieldIds: [fieldId] });
      }
      setDraft(null);
      setEditId(null);
      await load();
      onChanged();
      toast.success(t('fe.saved'));
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function toggleVisible(ev: Evidence) {
    try {
      await evidence.update(ev.id, { isVisible: !ev.isVisible });
      await load();
      onChanged();
    } catch (e: unknown) {
      showError(e);
    }
  }

  async function remove(id: string) {
    if (!confirm(t('fe.confirmDelete'))) return;
    try {
      await evidence.remove(id);
      await load();
      onChanged();
    } catch (e: unknown) {
      showError(e);
    }
  }

  // Reihenfolge ändern: Liste lokal umstellen und neu durchnummerieren.
  // (Robust auch wenn bestehende Nachweise alle sortOrder=0 haben.)
  async function move(index: number, dir: -1 | 1) {
    if (!list) return;
    const j = index + dir;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[index], next[j]] = [next[j], next[index]];
    setList(next); // sofortiges visuelles Feedback
    try {
      await Promise.all(next.map((ev, idx) => evidence.update(ev.id, { sortOrder: idx + 1 })));
      await load();
      onChanged();
    } catch (e: unknown) {
      showError(e);
      await load();
    }
  }

  return (
    <div className="modal-overlay">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={`${t('fe.title')} · ${fieldLabel}`}
      >
        <div className="modal-head">
          <h2>
            {t('fe.title')} · {fieldLabel}
          </h2>
          <button className="btn-icon" title={t('common.cancel')} onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="modal-body">
          {!draft && (
            <>
              {!list ? (
                <div className="loading">{t('common.loading')}</div>
              ) : list.length === 0 ? (
                <div className="empty">
                  <p>{t('fe.empty')}</p>
                </div>
              ) : (
                <ul className="hz-list">
                  {list.map((ev, i) => (
                    <li key={ev.id} className="hz-item">
                      <div style={{ flex: 1 }}>
                        <strong>{ev.title?.de}</strong>
                        <div className="kh-muted" style={{ fontSize: 12 }}>
                          {ev._count?.submissions ?? 0} {t('fe.submissions')}
                          {ev.dueAt &&
                            ` · ${t('fe.due')} ${new Date(ev.dueAt).toLocaleDateString('de-CH')}`}
                        </div>
                      </div>
                      <button
                        className="btn-icon"
                        title={t('fe.moveUp')}
                        disabled={i === 0}
                        onClick={() => {
                          void move(i, -1);
                        }}
                      >
                        ▲
                      </button>
                      <button
                        className="btn-icon"
                        title={t('fe.moveDown')}
                        disabled={i === list.length - 1}
                        onClick={() => {
                          void move(i, 1);
                        }}
                      >
                        ▼
                      </button>
                      <button
                        className={`badge ${ev.isVisible ? 'b-published' : 'b-archived'}`}
                        style={{ cursor: 'pointer', border: 'none' }}
                        onClick={() => {
                          void toggleVisible(ev);
                        }}
                      >
                        {ev.isVisible ? t('fe.visible') : t('fe.hidden')}
                      </button>
                      <button className="btn sm" onClick={() => startEdit(ev)}>
                        {t('common.edit')}
                      </button>
                      <button
                        className="btn-icon"
                        title={t('common.delete')}
                        onClick={() => {
                          void remove(ev.id);
                        }}
                      >
                        <TrashIcon />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div style={{ marginTop: 14 }}>
                <button className="btn primary" onClick={startCreate}>
                  {t('fe.newEvidence')}
                </button>
              </div>
            </>
          )}

          {draft && (
            <div className="form" style={{ padding: 0 }}>
              <label>
                {t('fe.fTitle')}
                <input
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  placeholder={t('fe.titlePlaceholder')}
                />
              </label>

              <div>
                <div className="field-label">{t('fe.fDesc')}</div>
                <RichTextEditor
                  value={draft.instructions}
                  onChange={(html) => setDraft({ ...draft, instructions: html })}
                  placeholder={t('fe.descPlaceholder')}
                  uploadImage={uploadRichTextImage}
                />
              </div>

              <div>
                <div className="field-label">{t('fe.submitTypes')}</div>

                {/* Einreichungsart „von Lehrperson angefügt": sperrt alle Lernenden-Wege. */}
                <label className="goal-check" style={{ fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={draft.allowTeacherAttached}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setDraft({
                        ...draft,
                        allowTeacherAttached: on,
                        // Bei „von Lehrperson angefügt" reicht die lernende Person nichts ein.
                        ...(on
                          ? {
                              allowFile: false,
                              allowLink: false,
                              allowText: false,
                              allowScreenshot: false,
                              allowScreencast: false,
                              allowPaste: false,
                              allowExpertTalk: false,
                            }
                          : {}),
                      });
                    }}
                  />
                  {t('fe.typeTeacherAttached')}
                </label>

                {draft.allowTeacherAttached ? (
                  <p className="kh-muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
                    {t('fe.teacherAttachedHint')}
                  </p>
                ) : (
                  <>
                    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 8 }}>
                      <label className="goal-check">
                        <input
                          type="checkbox"
                          checked={draft.allowFile}
                          onChange={(e) => setDraft({ ...draft, allowFile: e.target.checked })}
                        />
                        {t('fe.typeFile')}
                      </label>
                      <label className="goal-check">
                        <input
                          type="checkbox"
                          checked={draft.allowLink}
                          onChange={(e) => setDraft({ ...draft, allowLink: e.target.checked })}
                        />
                        {t('fe.typeLink')}
                      </label>
                      <label className="goal-check">
                        <input
                          type="checkbox"
                          checked={draft.allowText}
                          onChange={(e) => setDraft({ ...draft, allowText: e.target.checked })}
                        />
                        {t('fe.typeText')}
                      </label>
                      <label className="goal-check">
                        <input
                          type="checkbox"
                          checked={draft.allowScreenshot}
                          onChange={(e) =>
                            setDraft({ ...draft, allowScreenshot: e.target.checked })
                          }
                        />
                        {t('fe.typeScreenshot')}
                      </label>
                      <label className="goal-check">
                        <input
                          type="checkbox"
                          checked={draft.allowScreencast}
                          onChange={(e) =>
                            setDraft({ ...draft, allowScreencast: e.target.checked })
                          }
                        />
                        {t('fe.typeScreencast')}
                      </label>
                      <label className="goal-check">
                        <input
                          type="checkbox"
                          checked={draft.allowExpertTalk}
                          onChange={(e) =>
                            setDraft({ ...draft, allowExpertTalk: e.target.checked })
                          }
                        />
                        {t('fe.typeExpertTalk')}
                      </label>
                    </div>
                    {draft.allowExpertTalk && (
                      <p className="kh-muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
                        {t('fe.expertTalkHint')}
                      </p>
                    )}
                  </>
                )}
              </div>

              {!draft.allowTeacherAttached && draft.allowText && (
                <label className="goal-check">
                  <input
                    type="checkbox"
                    checked={draft.allowPaste}
                    onChange={(e) => setDraft({ ...draft, allowPaste: e.target.checked })}
                  />
                  {t('fe.allowPaste')}
                </label>
              )}

              {!draft.allowTeacherAttached && draft.allowFile && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <label style={{ flex: 1, minWidth: 180 }}>
                    {t('fe.allowedTypes')}
                    <input
                      value={draft.allowedFileTypes}
                      onChange={(e) => setDraft({ ...draft, allowedFileTypes: e.target.value })}
                      placeholder="pdf, png, jpg, zip, md"
                    />
                  </label>
                  <label style={{ width: 140 }}>
                    {t('fe.maxSize')}
                    <input
                      type="number"
                      value={draft.maxFileSizeMb}
                      onChange={(e) => setDraft({ ...draft, maxFileSizeMb: e.target.value })}
                    />
                  </label>
                </div>
              )}

              {/* Lehrer-Anhang zum Download */}
              <div>
                <div className="field-label">{t('fe.attachment')}</div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <label className="btn sm" style={{ cursor: 'pointer' }}>
                    {attBusy ? '…' : t('fe.attachFile')}
                    <input
                      type="file"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void uploadTeacherAttachment(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {draft.attachmentName && (
                    <span className="kh-muted" style={{ fontSize: 13 }}>
                      📎 {draft.attachmentName}
                      <button
                        className="btn-icon"
                        title={t('fe.removeAttachment')}
                        onClick={() =>
                          setDraft({ ...draft, attachmentKey: '', attachmentName: '' })
                        }
                      >
                        ✕
                      </button>
                    </span>
                  )}
                </div>
              </div>

              {/* Bewertungskriterien für die KI-Assistenz (FA-70/72) */}
              <div>
                <div className="field-label">{t('fe.rubric')}</div>
                {editId ? (
                  <div
                    style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <label className="btn sm" style={{ cursor: 'pointer' }}>
                      {rubricBusy ? '…' : t('fe.rubricUpload')}
                      <input
                        type="file"
                        accept=".pdf,.docx,.txt,.md"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadRubric(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {rubricName && (
                      <span className="kh-muted" style={{ fontSize: 13 }}>
                        📋 {rubricName}
                        <button
                          className="btn-icon"
                          title={t('fe.rubricRemove')}
                          disabled={rubricBusy}
                          onClick={() => void deleteRubric()}
                        >
                          ✕
                        </button>
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="kh-muted" style={{ fontSize: 12, margin: 0 }}>
                    {t('fe.rubricSaveFirst')}
                  </p>
                )}
                <p className="kh-muted" style={{ fontSize: 11, margin: '6px 0 0' }}>
                  {t('fe.rubricHint')}
                </p>
              </div>

              <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ width: 120 }}>
                  {t('fe.maxPoints')}
                  <input
                    type="number"
                    value={draft.maxPoints}
                    onChange={(e) => setDraft({ ...draft, maxPoints: e.target.value })}
                  />
                </label>
                <div className="dtp-field">
                  <span>{t('fe.dueUntil')}</span>
                  <DueDatePicker
                    value={draft.dueAt}
                    onChange={(v) => setDraft({ ...draft, dueAt: v })}
                  />
                </div>
                <label className="goal-check" style={{ fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={draft.isVisible}
                    onChange={(e) => setDraft({ ...draft, isVisible: e.target.checked })}
                  />
                  {t('fe.visibleForLearners')}
                </label>
              </div>

              <div className="form-actions">
                <button
                  className="btn"
                  onClick={() => {
                    setDraft(null);
                    setEditId(null);
                  }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    void save();
                  }}
                >
                  {editId ? t('common.save') : t('fe.createEvidence')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
