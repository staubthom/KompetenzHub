'use client';

import { useEffect, useRef, useState } from 'react';
import {
  evidence,
  expertTalk,
  submissions,
  uploadSubmissionFile,
  type StudentEvidence,
  type SubmissionDetail,
} from '../lib/api';
import Celebration, { randomEffect } from './Celebration';
import ExpertTalkChat from './ExpertTalkChat';
import TrashIcon from './TrashIcon';
import { useToast } from './ToastProvider';
import { useI18n, localized, levelLabel } from '../lib/i18n';
import { isMarkdownFile, openMarkdownViewer } from '../lib/markdown-view';

interface PendingFile {
  key: string;
  name: string;
  kind: 'file' | 'screenshot' | 'screencast';
  previewUrl?: string; // lokale Vorschau (Object-URL) für Bilder/Screenshots/Screencasts
}

/**
 * Aufgabenstellung (Rich-Text) + zentrale Einreichung als Datei / Link / Text /
 * Screenshot. Alle vorhandenen Teile werden mit EINEM Button eingereicht.
 */
export default function EvidenceSubmitPanel({
  ev,
  onSubmitted,
}: {
  ev: StudentEvidence;
  onSubmitted?: () => void;
}) {
  const toast = useToast();
  const { t, locale } = useI18n();
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [shotBusy, setShotBusy] = useState(false);
  const [castBusy, setCastBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamsRef = useRef<MediaStream[]>([]);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [celebration, setCelebration] = useState<number | null>(null);
  const [talkAvailable, setTalkAvailable] = useState<boolean | null>(null);
  const [showTalk, setShowTalk] = useState(false);
  // Eingereichte Inhalte (read-only), sobald nicht mehr geändert werden darf.
  const [submitted, setSubmitted] = useState<SubmissionDetail | null>(null);

  const cfg = ev.config ?? {};
  const sub = ev.lastSubmission;
  // „Von Lehrperson angefügt": die lernende Person reicht nichts ein.
  const teacherAttached = cfg.allowTeacherAttached === true;
  const canSubmit = !teacherAttached && !justSubmitted && (!sub || sub.status === 'REJECTED');

  // Bei gesperrter Bearbeitung (eingereicht/bewertet) die abgegebenen Inhalte laden,
  // damit die lernende Person sieht, was sie eingereicht hat.
  useEffect(() => {
    if (!sub || canSubmit) {
      setSubmitted(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const d = await submissions.detail(sub.id);
        if (!cancelled) setSubmitted(d);
      } catch {
        /* Anzeige der Inhalte ist optional – Status bleibt sichtbar. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sub, canSubmit]);

  // Bei Einreichungsart „Fachgespräch/Präsentation": prüfen, ob KI im Mandanten aktiv ist.
  useEffect(() => {
    if (!cfg.allowExpertTalk) return;
    let cancelled = false;
    void (async () => {
      try {
        const { available } = await expertTalk.available();
        if (!cancelled) setTalkAvailable(available);
      } catch {
        if (!cancelled) setTalkAvailable(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cfg.allowExpertTalk]);

  const statusText: Record<string, string> = {
    SUBMITTED: t('sub.statusSubmitted'),
    GRADED: t('sub.statusGraded'),
    REJECTED: t('sub.statusRejected'),
    OPEN: t('sub.statusOpen'),
  };

  function showError(e: unknown) {
    const err = e as { body?: { title?: string }; message?: string };
    toast.error(err.body?.title ?? err.message ?? t('common.actionFailed'));
  }

  async function pickFile(file: File) {
    setBusy(true);
    try {
      const key = await uploadSubmissionFile(ev.id, file, file.name, 'file');
      const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
      setFiles((f) => [...f, { key, name: file.name, kind: 'file', previewUrl }]);
      toast.success(t('toast.fileUploaded', { name: file.name }));
    } catch (e: unknown) {
      showError(e);
    } finally {
      setBusy(false);
    }
  }

  async function captureScreenshot() {
    setShotBusy(true);
    try {
      const md = navigator.mediaDevices as MediaDevices & {
        getDisplayMedia?: (c: { video: boolean }) => Promise<MediaStream>;
      };
      if (!md?.getDisplayMedia) {
        toast.error(t('toast.screenshotUnsupported'));
        return;
      }
      const stream = await md.getDisplayMedia({ video: true });
      const video = document.createElement('video');
      video.srcObject = stream;
      await video.play();
      // Kurz warten, bis ein Frame vorliegt
      await new Promise((r) => setTimeout(r, 250));
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      stream.getTracks().forEach((t) => t.stop());
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      if (!blob) throw new Error('Screenshot konnte nicht erstellt werden.');
      const name = `screenshot-${Date.now()}.png`;
      const key = await uploadSubmissionFile(ev.id, blob, name, 'screenshot');
      const previewUrl = URL.createObjectURL(blob);
      setFiles((f) => [...f, { key, name, kind: 'screenshot', previewUrl }]);
      toast.success(t('toast.screenshotTaken'));
    } catch (e: unknown) {
      const err = e as { name?: string };
      if (err?.name === 'NotAllowedError') return; // Nutzer hat abgebrochen
      showError(e);
    } finally {
      setShotBusy(false);
    }
  }

  // Screencast: Bildschirm-Video inkl. Audio direkt im Browser aufnehmen.
  async function startScreencast() {
    try {
      const md = navigator.mediaDevices as MediaDevices & {
        getDisplayMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>;
      };
      if (!md?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
        toast.error(t('toast.screencastUnsupported'));
        return;
      }
      const display = await md.getDisplayMedia({ video: true, audio: true });
      // Mikrofon zusätzlich aufnehmen (Bildschirm-Audio ist optional und oft nicht verfügbar).
      let mic: MediaStream | null = null;
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        /* Ohne Mikrofon fortfahren – nur Bild (und ggf. System-Audio). */
      }
      const tracks = [
        ...display.getVideoTracks(),
        ...display.getAudioTracks(),
        ...(mic ? mic.getAudioTracks() : []),
      ];
      const combined = new MediaStream(tracks);
      streamsRef.current = mic ? [display, mic] : [display];
      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : '';
      const rec = new MediaRecorder(combined, mimeType ? { mimeType } : undefined);
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        void finishScreencast();
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      // Beendet die lernende Person die Freigabe über die Browser-Leiste, Aufnahme stoppen.
      display.getVideoTracks()[0]?.addEventListener('ended', () => stopScreencast());
      toast.info(t('toast.recordingStarted'));
    } catch (e: unknown) {
      const err = e as { name?: string };
      if (err?.name === 'NotAllowedError') return; // Nutzer hat abgebrochen
      showError(e);
    }
  }

  function stopScreencast() {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
  }

  async function finishScreencast() {
    setRecording(false);
    streamsRef.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    streamsRef.current = [];
    recorderRef.current = null;
    const blob = new Blob(chunksRef.current, { type: 'video/webm' });
    chunksRef.current = [];
    if (blob.size === 0) return;
    // Screencast-Obergrenze: 50 MB (bzw. grössere Datei-Obergrenze der Lehrperson).
    const maxMb = Math.max(50, cfg.maxFileSizeMb ?? 0);
    if (blob.size > maxMb * 1024 * 1024) {
      toast.error(t('toast.videoTooLarge', { maxMb }));
      return;
    }
    setCastBusy(true);
    try {
      const name = `screencast-${Date.now()}.webm`;
      const key = await uploadSubmissionFile(ev.id, blob, name, 'screencast');
      const previewUrl = URL.createObjectURL(blob);
      setFiles((f) => [...f, { key, name, kind: 'screencast', previewUrl }]);
      toast.success(t('toast.screencastTaken'));
    } catch (e: unknown) {
      showError(e);
    } finally {
      setCastBusy(false);
    }
  }

  function removeFile(key: string) {
    setFiles((f) => {
      const target = f.find((x) => x.key === key);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return f.filter((x) => x.key !== key);
    });
  }

  async function submitAll() {
    // Bei reinem Fachgespräch/Präsentation ist keine Datei/Link/Text nötig.
    if (!text.trim() && !link.trim() && files.length === 0 && !cfg.allowExpertTalk) {
      toast.error(t('sub.needContent'));
      return;
    }
    setBusy(true);
    try {
      await evidence.submit(ev.id, {
        text: text.trim() || undefined,
        link: link.trim() || undefined,
        files,
      });
      setText('');
      setLink('');
      files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
      setFiles([]);
      setJustSubmitted(true);
      setCelebration(randomEffect());
      toast.success(t('sub.success'));
      onSubmitted?.();
    } catch (e: unknown) {
      showError(e);
    } finally {
      setBusy(false);
    }
  }

  const maxPoints = ev.maxPoints ? Number(ev.maxPoints) : null;

  return (
    <>
      {/* Eckdaten: erreichbare Punkte und Abgabefrist */}
      {(maxPoints != null || ev.dueAt) && (
        <div className="evidence-facts">
          {maxPoints != null && (
            <span className="fact-pts">
              🏅 {maxPoints} {t('common.points')}
            </span>
          )}
          {ev.dueAt && (
            <span className={`fact-due${ev.isOverdue ? ' overdue' : ''}`}>
              📅 {t('sub.dueBy')}: {new Date(ev.dueAt).toLocaleString()}
              {ev.isOverdue ? ` · ${t('status.EXPIRED')}` : ''}
            </span>
          )}
        </div>
      )}

      {/* Status der letzten Einreichung (FA-53) */}
      {sub && (
        <div className={`sub-status sub-${sub.status.toLowerCase()}`}>
          <strong>{statusText[sub.status] ?? sub.status}</strong>
          {sub.status === 'GRADED' && sub.points != null && (
            <span>
              {' '}
              · {sub.points}
              {ev.maxPoints ? ` / ${ev.maxPoints}` : ''} {t('common.points')}
              {sub.achievedLevel ? ` · ${levelLabel(sub.achievedLevel, locale)}` : ''}
            </span>
          )}
          {sub.status === 'GRADED' && sub.feedback && (
            <div className="sub-feedback">💬 {sub.feedback}</div>
          )}
          {sub.status === 'REJECTED' && sub.rejectionReason && (
            <div className="sub-feedback">↩ {sub.rejectionReason}</div>
          )}
        </div>
      )}

      {/* Einreichungsart „von Lehrperson angefügt": Hinweis statt Abgabe-Formular. */}
      {teacherAttached && (
        <div className="sub-status sub-open" style={{ marginTop: 12 }}>
          <strong>📎 {t('sub.teacherAttachedInfo')}</strong>
          {!sub && (
            <div className="sub-feedback" style={{ marginTop: 4 }}>
              {t('sub.teacherAttachedPending')}
            </div>
          )}
        </div>
      )}

      {localized(ev.instructions, locale) && (
        <div
          className="rte-content no-copy"
          onCopy={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
          dangerouslySetInnerHTML={{ __html: localized(ev.instructions, locale) }}
        />
      )}

      {/* Lehrer-Anhang zum Download */}
      {ev.attachmentUrl && (
        <p style={{ marginTop: 12 }}>
          <a className="btn sm" href={ev.attachmentUrl} target="_blank" rel="noopener">
            ⬇ {cfg.attachmentName ?? t('sub.downloadAttachment')}
          </a>
        </p>
      )}

      {/* Fachgespräch / Präsentation: KI-Übung direkt im Abgabe-Dialog (FA-80) */}
      {cfg.allowExpertTalk && (
        <div
          style={{
            marginTop: 16,
            padding: 14,
            border: '1px solid var(--border)',
            borderRadius: 8,
          }}
        >
          <strong>🗣 {t('sub.expertTalkTitle')}</strong>
          {talkAvailable === false ? (
            <p className="kh-muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
              {t('sub.aiUnavailable')}
            </p>
          ) : !showTalk ? (
            <div style={{ marginTop: 6 }}>
              <p className="kh-muted" style={{ fontSize: 13, margin: '0 0 8px' }}>
                {t('sub.practiceHint')}
              </p>
              <button
                className="btn sm"
                disabled={talkAvailable === null}
                onClick={() => setShowTalk(true)}
              >
                {talkAvailable === null ? '…' : t('sub.practiceWithAi')}
              </button>
            </div>
          ) : (
            <div style={{ marginTop: 10 }}>
              <ExpertTalkChat
                topic={localized(ev.title, locale) || t('sub.expertTalkTitle')}
                context={localized(ev.instructions, locale)}
              />
            </div>
          )}
        </div>
      )}

      {!canSubmit && (
        <p className="kh-muted" style={{ marginTop: 16 }}>
          {justSubmitted || sub?.status === 'SUBMITTED'
            ? t('sub.alreadySubmitted')
            : sub?.status === 'GRADED'
              ? t('sub.alreadyGraded')
              : ''}
        </p>
      )}

      {/* Read-only-Ansicht der eigenen Einreichung (kann nicht mehr geändert werden) */}
      {!canSubmit && submitted && (
        <div
          style={{
            marginTop: 12,
            padding: 14,
            border: '1px solid var(--border)',
            borderRadius: 8,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <strong>{t('sub.yourSubmission')}</strong>
          {submitted.submittedAt && (
            <span className="kh-muted" style={{ fontSize: 12 }}>
              {t('sub.submittedAt')}: {new Date(submitted.submittedAt).toLocaleString()}
            </span>
          )}
          {submitted.content?.text && (
            <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{submitted.content.text}</p>
          )}
          {submitted.content?.link && (
            <p style={{ margin: 0 }}>
              🔗{' '}
              <a href={submitted.content.link} target="_blank" rel="noopener">
                {submitted.content.link}
              </a>
            </p>
          )}
          {submitted.content?.expertTalk && (
            <p style={{ margin: 0 }}>🗣 {t('sub.expertTalkTitle')}</p>
          )}
          {(submitted.files ?? []).length > 0 && (
            <ul className="hz-list" style={{ margin: 0 }}>
              {submitted.files!.map((f, i) => (
                <li key={i} className="hz-item" style={{ alignItems: 'center', padding: '6px 0' }}>
                  <span style={{ flex: 1 }}>
                    {f.kind === 'screenshot' ? '🖼 ' : f.kind === 'screencast' ? '🎬 ' : '📄 '}
                    {f.name}
                  </span>
                  {isMarkdownFile(f.name) && sub ? (
                    <>
                      <button className="btn sm" onClick={() => openMarkdownViewer(sub.id, i)}>
                        👁 {t('md.view')}
                      </button>
                      <a className="btn sm" href={f.url} download={f.name}>
                        ⬇ {t('md.download')}
                      </a>
                    </>
                  ) : (
                    <a className="btn sm" href={f.url} target="_blank" rel="noopener">
                      {t('sub.view')}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!submitted.content?.text &&
            !submitted.content?.link &&
            !submitted.content?.expertTalk &&
            (submitted.files ?? []).length === 0 && (
              <p className="kh-muted" style={{ margin: 0 }}>
                {t('bw.noText')}
              </p>
            )}
        </div>
      )}

      {canSubmit && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 16 }}>
          {/* Hochgeladene Dateien/Screenshots (vor dem Einreichen löschbar) */}
          {files.length > 0 && (
            <ul className="hz-list" style={{ border: '1px solid var(--border)', borderRadius: 8 }}>
              {files.map((f) => (
                <li key={f.key} className="hz-item" style={{ alignItems: 'center' }}>
                  {f.kind === 'screencast' && f.previewUrl ? (
                    <video
                      src={f.previewUrl}
                      controls
                      style={{
                        width: 96,
                        height: 54,
                        objectFit: 'cover',
                        borderRadius: 6,
                        border: '1px solid var(--border)',
                        display: 'block',
                        background: '#000',
                      }}
                    />
                  ) : f.previewUrl ? (
                    <a
                      href={f.previewUrl}
                      target="_blank"
                      rel="noopener"
                      title={t('sub.previewOpen')}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- previewUrl ist eine lokale Blob-URL (URL.createObjectURL); next/image kann diese nicht optimieren */}
                      <img
                        src={f.previewUrl}
                        alt={f.name}
                        style={{
                          width: 64,
                          height: 48,
                          objectFit: 'cover',
                          borderRadius: 6,
                          border: '1px solid var(--border)',
                          display: 'block',
                        }}
                      />
                    </a>
                  ) : (
                    <span>📄</span>
                  )}
                  <span style={{ flex: 1 }}>
                    {f.kind === 'screenshot' ? '🖼 ' : f.kind === 'screencast' ? '🎬 ' : ''}
                    {f.name}
                  </span>
                  {f.previewUrl && (
                    <a className="btn sm" href={f.previewUrl} target="_blank" rel="noopener">
                      {t('sub.view')}
                    </a>
                  )}
                  <button
                    className="btn-icon"
                    title={t('common.delete')}
                    onClick={() => removeFile(f.key)}
                  >
                    <TrashIcon />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {cfg.allowFile !== false && (
              <label className="btn sm" style={{ cursor: 'pointer' }}>
                {busy ? '…' : t('sub.addFile')}
                <input
                  type="file"
                  style={{ display: 'none' }}
                  accept={(cfg.allowedFileTypes ?? []).map((t) => `.${t}`).join(',')}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void pickFile(f);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
            {cfg.allowScreenshot && (
              <button
                className="btn sm"
                disabled={shotBusy}
                onClick={() => {
                  void captureScreenshot();
                }}
              >
                {shotBusy ? '…' : t('sub.screenshot')}
              </button>
            )}
            {cfg.allowScreencast && (
              <button
                className={`btn sm${recording ? ' danger' : ''}`}
                disabled={castBusy}
                onClick={() => {
                  if (recording) stopScreencast();
                  else void startScreencast();
                }}
              >
                {castBusy ? '…' : recording ? t('sub.screencastStop') : t('sub.screencast')}
              </button>
            )}
          </div>
          {cfg.allowFile !== false && (cfg.allowedFileTypes ?? []).length > 0 && (
            <span className="kh-muted" style={{ fontSize: 12, marginTop: -8 }}>
              {t('sub.allowed')}: {(cfg.allowedFileTypes ?? []).join(', ')}
              {cfg.maxFileSizeMb ? ` · max. ${cfg.maxFileSizeMb} MB` : ''}
            </span>
          )}

          {cfg.allowLink !== false && (
            <label className="fld">
              <span className="field-label">{t('sub.link')}</span>
              <input
                className="link-input"
                placeholder="https://…"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
            </label>
          )}

          {cfg.allowText !== false && (
            <label className="fld">
              <span className="field-label">
                {!cfg.allowPaste ? t('sub.textNoPaste') : t('sub.text')}
              </span>
              <textarea
                className="text-input"
                rows={5}
                placeholder={t('sub.answerPlaceholder')}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onPaste={(e) => {
                  if (!cfg.allowPaste) {
                    e.preventDefault();
                    toast.info(t('sub.textNoPaste'));
                  }
                }}
                onDrop={(e) => {
                  if (!cfg.allowPaste) e.preventDefault();
                }}
              />
            </label>
          )}

          {cfg.allowExpertTalk &&
            cfg.allowFile === false &&
            cfg.allowLink === false &&
            cfg.allowText === false &&
            !cfg.allowScreenshot && (
              <p className="kh-muted" style={{ fontSize: 13, margin: 0 }}>
                {t('sub.expertTalkNoFile')}
              </p>
            )}

          <div>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => {
                void submitAll();
              }}
            >
              {busy ? t('sub.submitting') : t('sub.submit')}
            </button>
          </div>
        </div>
      )}

      {celebration !== null && (
        <Celebration effect={celebration} onDone={() => setCelebration(null)} />
      )}
    </>
  );
}
