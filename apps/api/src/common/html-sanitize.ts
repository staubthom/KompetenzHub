import sanitizeHtml from 'sanitize-html';

/**
 * Zentrale HTML-Sanitisierung für benutzererstellte Rich-Text-Felder (z. B. die
 * Aufgaben-Instruktionen eines Nachweises). Diese Felder werden im Frontend über
 * `dangerouslySetInnerHTML` gerendert – ohne Filterung könnte eine Lehrperson
 * damit Stored-XSS-Payloads (`<img onerror=…>`, `<script>` …) einschleusen, die
 * im Browser von Lernenden UND Admins (Bewertungsansicht) ausgeführt würden.
 *
 * Erlaubt bewusst nur ein sicheres Formatierungs-Subset. iframes sind für die
 * Video-Embed-Funktion nötig, werden aber per Host-Allowlist auf YouTube/Vimeo
 * begrenzt (ein beliebiges iframe wäre selbst ein XSS-/Clickjacking-Vektor).
 */
/** Erlaubte Tags des Rich-Text-Subsets (Basis auch für das Markdown-Profil unten). */
const RICH_TEXT_TAGS = [
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'ul',
  'ol',
  'li',
  'a',
  'img',
  'h1',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'code',
  'pre',
  'span',
  'div',
  'iframe',
];

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: RICH_TEXT_TAGS,
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height'],
    iframe: ['src', 'width', 'height', 'frameborder', 'allowfullscreen', 'allow'],
    div: ['class'],
    span: ['class'],
  },
  // Keine javascript:/vbscript:/data:-URLs; data: auch nicht für Bilder (SVG-XSS).
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  // iframes nur von diesen Hosts (Video-Embeds); alles andere wird verworfen.
  allowedIframeHostnames: ['www.youtube.com', 'youtube.com', 'player.vimeo.com'],
  allowIframeRelativeUrls: false,
  // Links immer entkoppeln (verhindert reverse tabnabbing).
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }),
  },
  disallowedTagsMode: 'discard',
};

/** Bereinigt einen einzelnen HTML-String auf das sichere Rich-Text-Subset. */
export function sanitizeRichText(html: string): string {
  return sanitizeHtml(html, OPTIONS);
}

/**
 * Sanitisierung für aus Markdown erzeugtes HTML (Anzeige eingereichter .md-Dateien).
 *
 * Markdown kennt Konstrukte, die das Rich-Text-Subset oben nicht abdeckt (Tabellen,
 * horizontale Linien, h5/h6, Durchstreichen, Task-Listen). Ohne diese Tags würden
 * Tabellen beim Sanitisieren stillschweigend zu Textwüsten zerfallen. Umgekehrt sind
 * iframes hier NICHT erlaubt: eine .md-Datei kommt von einer lernenden Person, ein
 * eingebettetes iframe wäre ein unnötiger Clickjacking-Vektor. Rohes HTML in der
 * Datei (Markdown erlaubt das) wird durch dieselbe Allowlist entschärft.
 */
const MARKDOWN_OPTIONS: sanitizeHtml.IOptions = {
  ...OPTIONS,
  allowedTags: [
    ...RICH_TEXT_TAGS.filter((tag) => tag !== 'iframe'),
    'h5',
    'h6',
    'hr',
    'del',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'input', // Task-Listen: <input type="checkbox" disabled>
  ],
  allowedAttributes: {
    ...OPTIONS.allowedAttributes,
    code: ['class'], // Sprachkennung aus ```-Blöcken (```ts → class="language-ts")
    th: ['align'],
    td: ['align'],
    input: ['type', 'checked', 'disabled'],
  },
  allowedIframeHostnames: [],
};

/** Bereinigt aus Markdown erzeugtes HTML (Tabellen/Task-Listen erlaubt, iframes nicht). */
export function sanitizeMarkdownHtml(html: string): string {
  return sanitizeHtml(html, MARKDOWN_OPTIONS);
}
