'use client';

import * as React from 'react';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { submissions, type MarkdownFileView } from '../../../../../lib/api';
import { useI18n } from '../../../../../lib/i18n';
import { getUser } from '../../../../../lib/session';

/**
 * Eigenständiges Fenster zum Ansehen einer eingereichten Markdown-Datei (FA-50).
 *
 * Bewusst ohne AppShell: die Seite wird per `window.open` als separates Fenster
 * geöffnet und soll nur das Dokument zeigen. Das HTML kommt bereits sanitisiert
 * von der API (siehe common/markdown.ts) – im Browser wird nichts geparst.
 */
export default function MarkdownViewerPage({
  params,
}: {
  params: Promise<{ submissionId: string; index: string }>;
}) {
  const { submissionId, index } = React.use(params);
  const { t } = useI18n();
  const router = useRouter();
  const [doc, setDoc] = useState<MarkdownFileView | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Theme wiederherstellen – diese Seite liegt ausserhalb der AppShell.
  useEffect(() => {
    document.documentElement.setAttribute(
      'data-theme',
      localStorage.getItem('km-theme') ?? 'light',
    );
  }, []);

  useEffect(() => {
    // Ohne Sitzung (Fenster aus einem Lesezeichen o. ä.) zur Anmeldung – sonst
    // stünde hier nur eine nackte 401-Meldung.
    if (!getUser()) {
      router.replace('/login');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const d = await submissions.markdown(submissionId, Number(index));
        if (!cancelled) setDoc(d);
      } catch (e: unknown) {
        const err = e as { body?: { title?: string }; message?: string };
        if (!cancelled) setError(err.body?.title ?? err.message ?? t('common.actionFailed'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [submissionId, index, t, router]);

  // Dateiname als Fenstertitel – hilft beim Wechseln zwischen mehreren Fenstern.
  useEffect(() => {
    if (doc) document.title = `${doc.name} – KompetenzHub`;
  }, [doc]);

  return (
    <main className="md-viewer">
      <header className="md-viewer-bar">
        <span className="md-viewer-name">📄 {doc?.name ?? t('common.loading')}</span>
        {doc && (
          <a className="btn sm" href={doc.downloadUrl} download={doc.name}>
            ⬇ {t('md.download')}
          </a>
        )}
        <button className="btn sm" onClick={() => window.close()}>
          {t('common.close')}
        </button>
      </header>
      <div className="md-viewer-body">
        {error ? (
          <p className="kh-muted">{error}</p>
        ) : !doc ? (
          <p className="kh-muted">{t('common.loading')}</p>
        ) : doc.html.trim() === '' ? (
          <p className="kh-muted">{t('md.empty')}</p>
        ) : (
          <article
            className="rte-content md-content"
            dangerouslySetInnerHTML={{ __html: doc.html }}
          />
        )}
      </div>
    </main>
  );
}
