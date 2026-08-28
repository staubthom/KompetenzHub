/**
 * Bewertungsskala für die Lernenden-Ansichten (Matrix, Lernpfad, Termine, Nachweise).
 *
 * Bewertete Nachweise werden nicht mehr pauschal grün dargestellt, sondern nach dem
 * erreichten Punkteanteil eingefärbt – so ist auf einen Blick sichtbar, wie gut ein
 * Nachweis ausgefallen ist. Schwellen (Schweizer Notenlogik):
 *   ≥ 80 %  gut                    → grün
 *   ≥ 60 %  genügend (bestanden)   → gelbgrün
 *   ≥ 40 %  ungenügend             → orange
 *   < 40 %  deutlich ungenügend    → rot
 *
 * Die Stufenfarben unterscheiden sich bewusst in Form UND Farbe von den Zuständen
 * „eingereicht, noch nicht bewertet" (gestrichelter Rahmen) und „zurückgewiesen"
 * (schraffiert mit Balken links) – siehe globals.css.
 */

export type ScoreTier = 'good' | 'pass' | 'weak' | 'fail';

/** Untergrenzen der Stufen, absteigend geprüft. */
const TIERS: { tier: ScoreTier; min: number }[] = [
  { tier: 'good', min: 0.8 },
  { tier: 'pass', min: 0.6 },
  { tier: 'weak', min: 0.4 },
  { tier: 'fail', min: 0 },
];

/** Punkte kommen je nach Endpunkt als Decimal-String oder als Zahl. */
export function toPoints(value: string | number | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Erreichter Anteil (0…1) oder null, wenn Punkte bzw. Maximum fehlen. */
export function scoreRatio(
  points: string | number | null | undefined,
  maxPoints: string | number | null | undefined,
): number | null {
  const p = toPoints(points);
  const max = toPoints(maxPoints);
  if (p == null || max == null || max <= 0) return null;
  return p / max;
}

/** Farbstufe der Bewertung – null, wenn sich kein Anteil berechnen lässt. */
export function scoreTier(
  points: string | number | null | undefined,
  maxPoints: string | number | null | undefined,
): ScoreTier | null {
  const ratio = scoreRatio(points, maxPoints);
  if (ratio == null) return null;
  return (TIERS.find((t) => ratio >= t.min) ?? TIERS[TIERS.length - 1]).tier;
}

/** „12/15" – Punktzahl inkl. Maximum; null, wenn kein Maximum hinterlegt ist. */
export function scoreText(
  points: string | number | null | undefined,
  maxPoints: string | number | null | undefined,
): string | null {
  const max = toPoints(maxPoints);
  if (max == null) return null;
  const p = toPoints(points);
  return `${p ?? '–'}/${fmt(max)}`;
}

/** Ganzzahlig anzeigen, Nachkommastellen nur wenn nötig (12 statt 12.00). */
function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/** Prozentwert für Tooltips („80 %"). */
export function scorePercent(
  points: string | number | null | undefined,
  maxPoints: string | number | null | undefined,
): string | null {
  const ratio = scoreRatio(points, maxPoints);
  return ratio == null ? null : `${Math.round(ratio * 100)} %`;
}

/**
 * Statusklassen für einen Nachweis-Chip: `chip-graded chip-score-good` usw.
 * Ohne berechenbaren Anteil bleibt es bei der neutralen Statusfarbe.
 */
export function chipStatusClass(
  status: string | undefined,
  points: string | number | null | undefined,
  maxPoints: string | number | null | undefined,
): string {
  if (!status) return '';
  const base = `chip-${status.toLowerCase()}`;
  if (status !== 'GRADED') return base;
  const tier = scoreTier(points, maxPoints);
  return tier ? `${base} chip-score-${tier}` : base;
}

/** Badge-Klassen (Terminliste, Meine Nachweise) analog zu den Chips. */
export function scoreBadgeClass(
  points: string | number | null | undefined,
  maxPoints: string | number | null | undefined,
): string {
  const tier = scoreTier(points, maxPoints);
  return tier ? `b-published badge-score-${tier}` : 'b-published';
}

/** i18n-Schlüssel der Stufenbezeichnung („Gut", „Genügend", …). */
export function scoreTierKey(tier: ScoreTier): string {
  return `score.${tier}`;
}

/** Signatur der i18n-Funktion (siehe lib/i18n.tsx). */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

/**
 * Punktetext für Chips/Zeilen: „12/15 Punkte" sobald bewertet, sonst das blosse
 * Maximum („15 Punkte"). Ohne hinterlegtes Maximum bleibt der Text leer.
 */
export function pointsLabel(
  t: Translate,
  status: string | undefined,
  points: string | number | null | undefined,
  maxPoints: string | number | null | undefined,
): string | null {
  const max = toPoints(maxPoints);
  if (max == null) return null;
  const p = toPoints(points);
  if (status === 'GRADED' && p != null) {
    return t('score.points', { got: fmt(p), max: fmt(max) });
  }
  return `${fmt(max)} ${t('common.points')}`;
}

/** Tooltip: „Bewertet · 12/15 (80 %) · Gut". */
export function scoreTitle(
  t: Translate,
  statusLabel: string,
  status: string | undefined,
  points: string | number | null | undefined,
  maxPoints: string | number | null | undefined,
): string {
  const parts = [statusLabel];
  if (status === 'GRADED') {
    const text = scoreText(points, maxPoints);
    const pct = scorePercent(points, maxPoints);
    const tier = scoreTier(points, maxPoints);
    if (text) parts.push(pct ? `${text} (${pct})` : text);
    if (tier) parts.push(t(scoreTierKey(tier)));
  }
  return parts.join(' · ');
}
