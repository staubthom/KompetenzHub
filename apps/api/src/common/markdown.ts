import { marked } from 'marked';
import { sanitizeMarkdownHtml } from './html-sanitize';

/**
 * Markdown → sicheres HTML für die Anzeige eingereichter .md-Dateien.
 *
 * Bewusst serverseitig: Markdown darf rohes HTML enthalten, die Datei stammt von
 * einer lernenden Person und wird u. a. Lehrpersonen und Admins angezeigt. Die
 * Sanitisierung liegt damit an derselben Stelle wie für alle anderen HTML-Felder
 * (siehe html-sanitize.ts) und nicht verstreut im Browser.
 */
export async function renderMarkdown(source: string): Promise<string> {
  // BOM entfernen – sonst steht am Anfang des ersten Absatzes ein unsichtbares Zeichen.
  const text = source.replace(/^﻿/, '');
  const html = await marked.parse(text, { gfm: true, breaks: false });
  return sanitizeMarkdownHtml(html);
}
