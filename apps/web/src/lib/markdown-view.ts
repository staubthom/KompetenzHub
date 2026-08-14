/**
 * Ansicht eingereichter Markdown-Dateien im eigenen Fenster.
 *
 * Die Datei wird nicht heruntergeladen, sondern von der API als sanitisiertes HTML
 * geliefert (siehe Route /viewer/markdown/…). Der Download bleibt aus dem Fenster
 * heraus möglich.
 */

/** Endungen, die im Viewer angezeigt werden – muss zur API-Prüfung passen. */
export function isMarkdownFile(fileName: string): boolean {
  return /\.(md|markdown)$/i.test(fileName);
}

/** Öffnet die Markdown-Ansicht in einem separaten Fenster/Tab. */
export function openMarkdownViewer(submissionId: string, index: number): void {
  window.open(
    `/viewer/markdown/${encodeURIComponent(submissionId)}/${index}`,
    `kh-md-${submissionId}-${index}`,
    'noopener,noreferrer,width=900,height=800',
  );
}
