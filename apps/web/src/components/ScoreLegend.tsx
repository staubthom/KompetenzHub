'use client';

import { useI18n } from '../lib/i18n';
import type { ScoreTier } from '../lib/score';

const TIERS: { tier: ScoreTier; range: string }[] = [
  { tier: 'good', range: '≥ 80 %' },
  { tier: 'pass', range: '60–79 %' },
  { tier: 'weak', range: '40–59 %' },
  { tier: 'fail', range: '< 40 %' },
];

/**
 * Kurze Legende zur Bewertungsskala: erklärt, wofür die Chipfarben stehen und
 * grenzt sie von „eingereicht" und „zurückgewiesen" ab (siehe lib/score.ts).
 */
export default function ScoreLegend() {
  const { t } = useI18n();
  return (
    <div className="score-legend">
      <span>{t('score.legend')}</span>
      {TIERS.map(({ tier, range }) => (
        <span key={tier} className={`lg evidence-chip chip-score-${tier}`}>
          {t(`score.${tier}`)} <span className="chip-score">{range}</span>
        </span>
      ))}
      <span className="lg evidence-chip chip-submitted">⏳ {t('chip.SUBMITTED')}</span>
      <span className="lg evidence-chip chip-rejected">↩ {t('chip.REJECTED')}</span>
    </div>
  );
}
