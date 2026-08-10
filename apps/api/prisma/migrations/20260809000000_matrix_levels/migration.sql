-- Migration: Freie, matrix-spezifische Gütestufen statt fixem Enum
-- Ersetzt CompetenceLevel / AchievedLevel (BEGINNER/INTERMEDIATE/ADVANCED) durch
-- die Tabelle "MatrixLevel". Anzahl und Beschriftung der Stufen sind pro Matrix frei.
-- Backfill: Für jede bestehende Matrix werden die bisherigen 3 Stufen als
-- MatrixLevel-Zeilen angelegt (code L1/L2/L3, deutsches Label; übrige Sprachen leer).

-- ------------------------------------------------------------------
-- 1) Neue Tabelle
-- ------------------------------------------------------------------
CREATE TABLE "MatrixLevel" (
    "id"        TEXT NOT NULL,
    "matrixId"  TEXT NOT NULL,
    "code"      TEXT NOT NULL,
    "label"     JSONB NOT NULL DEFAULT '{}',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MatrixLevel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MatrixLevel_matrixId_code_key" ON "MatrixLevel"("matrixId", "code");
CREATE INDEX "MatrixLevel_matrixId_idx" ON "MatrixLevel"("matrixId");

ALTER TABLE "MatrixLevel"
    ADD CONSTRAINT "MatrixLevel_matrixId_fkey"
    FOREIGN KEY ("matrixId") REFERENCES "CompetenceMatrix"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ------------------------------------------------------------------
-- 2) Backfill: pro bestehender Matrix drei Stufen anlegen (L1/L2/L3)
--    Labels nur Deutsch; fr/it/en leer.
-- ------------------------------------------------------------------
INSERT INTO "MatrixLevel" ("id", "matrixId", "code", "label", "sortOrder")
SELECT gen_random_uuid(), m."id", lv.code,
       jsonb_build_object('de', lv.label, 'fr', '', 'it', '', 'en', ''),
       lv.sort
FROM "CompetenceMatrix" m
CROSS JOIN (VALUES
    ('L1', 'Anfänger',        0),
    ('L2', 'Fortgeschritten', 1),
    ('L3', 'Experte',         2)
) AS lv(code, label, sort);

-- ------------------------------------------------------------------
-- 3) CompetenceField.level (enum) -> levelId (FK)
-- ------------------------------------------------------------------
ALTER TABLE "CompetenceField" ADD COLUMN "levelId" TEXT;

UPDATE "CompetenceField" f
SET "levelId" = ml."id"
FROM "CompetenceBand" b
JOIN "MatrixLevel" ml ON ml."matrixId" = b."matrixId"
WHERE f."bandId" = b."id"
  AND ml."code" = CASE f."level"::text
        WHEN 'BEGINNER'     THEN 'L1'
        WHEN 'INTERMEDIATE' THEN 'L2'
        WHEN 'ADVANCED'     THEN 'L3'
      END;

-- Alten Unique-Index und Enum-Spalte entfernen, neue Constraints setzen
DROP INDEX IF EXISTS "CompetenceField_bandId_level_key";
ALTER TABLE "CompetenceField" DROP COLUMN "level";
ALTER TABLE "CompetenceField" ALTER COLUMN "levelId" SET NOT NULL;

CREATE UNIQUE INDEX "CompetenceField_bandId_levelId_key" ON "CompetenceField"("bandId", "levelId");
CREATE INDEX "CompetenceField_levelId_idx" ON "CompetenceField"("levelId");

ALTER TABLE "CompetenceField"
    ADD CONSTRAINT "CompetenceField_levelId_fkey"
    FOREIGN KEY ("levelId") REFERENCES "MatrixLevel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ------------------------------------------------------------------
-- 4) CompetenceEvidence.targetLevel (enum) -> targetLevelId (FK auf MatrixLevel).
--    Modul -> Matrix -> passende Stufe. ON DELETE SET NULL: Wird eine Stufe
--    gelöscht, verliert der Nachweis seine Zielstufe, bleibt aber bestehen.
-- ------------------------------------------------------------------
ALTER TABLE "CompetenceEvidence" ADD COLUMN "targetLevelId" TEXT;

UPDATE "CompetenceEvidence" e
SET "targetLevelId" = ml."id"
FROM "CompetenceMatrix" m
JOIN "MatrixLevel" ml ON ml."matrixId" = m."id"
WHERE m."moduleId" = e."moduleId"
  AND e."targetLevel" IS NOT NULL
  AND ml."code" = CASE e."targetLevel"::text
        WHEN 'BEGINNER'     THEN 'L1'
        WHEN 'INTERMEDIATE' THEN 'L2'
        WHEN 'ADVANCED'     THEN 'L3'
      END;

ALTER TABLE "CompetenceEvidence" DROP COLUMN "targetLevel";

CREATE INDEX "CompetenceEvidence_targetLevelId_idx" ON "CompetenceEvidence"("targetLevelId");
ALTER TABLE "CompetenceEvidence"
    ADD CONSTRAINT "CompetenceEvidence_targetLevelId_fkey"
    FOREIGN KEY ("targetLevelId") REFERENCES "MatrixLevel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ------------------------------------------------------------------
-- 5) Bewertungen: enum -> String-Referenz (id der MatrixLevel-Zeile).
--    NULL bleibt NULL (= nicht erfüllt, vormals AchievedLevel.NOT_MET).
--    Weg: Evaluation -> Submission -> Evidence -> Module -> Matrix -> Stufe.
-- ------------------------------------------------------------------
ALTER TABLE "Evaluation" ADD COLUMN "achievedLevelId" TEXT;

UPDATE "Evaluation" ev
SET "achievedLevelId" = ml."id"
FROM "Submission" s
JOIN "CompetenceEvidence" e ON e."id" = s."evidenceId"
JOIN "CompetenceMatrix" m   ON m."moduleId" = e."moduleId"
JOIN "MatrixLevel" ml       ON ml."matrixId" = m."id"
WHERE ev."submissionId" = s."id"
  AND ev."achievedLevel" IS NOT NULL
  AND ev."achievedLevel"::text <> 'NOT_MET'
  AND ml."code" = CASE ev."achievedLevel"::text
        WHEN 'BEGINNER'     THEN 'L1'
        WHEN 'INTERMEDIATE' THEN 'L2'
        WHEN 'ADVANCED'     THEN 'L3'
      END;

ALTER TABLE "Evaluation" DROP COLUMN "achievedLevel";

CREATE INDEX "Evaluation_achievedLevelId_idx" ON "Evaluation"("achievedLevelId");
ALTER TABLE "Evaluation"
    ADD CONSTRAINT "Evaluation_achievedLevelId_fkey"
    FOREIGN KEY ("achievedLevelId") REFERENCES "MatrixLevel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- EvaluationHistory
ALTER TABLE "EvaluationHistory" ADD COLUMN "achievedLevelId" TEXT;

UPDATE "EvaluationHistory" eh
SET "achievedLevelId" = ml."id"
FROM "Submission" s
JOIN "CompetenceEvidence" e ON e."id" = s."evidenceId"
JOIN "CompetenceMatrix" m   ON m."moduleId" = e."moduleId"
JOIN "MatrixLevel" ml       ON ml."matrixId" = m."id"
WHERE eh."submissionId" = s."id"
  AND eh."achievedLevel" IS NOT NULL
  AND eh."achievedLevel"::text <> 'NOT_MET'
  AND ml."code" = CASE eh."achievedLevel"::text
        WHEN 'BEGINNER'     THEN 'L1'
        WHEN 'INTERMEDIATE' THEN 'L2'
        WHEN 'ADVANCED'     THEN 'L3'
      END;

ALTER TABLE "EvaluationHistory" DROP COLUMN "achievedLevel";

CREATE INDEX "EvaluationHistory_achievedLevelId_idx" ON "EvaluationHistory"("achievedLevelId");
ALTER TABLE "EvaluationHistory"
    ADD CONSTRAINT "EvaluationHistory_achievedLevelId_fkey"
    FOREIGN KEY ("achievedLevelId") REFERENCES "MatrixLevel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AiAssessment
ALTER TABLE "AiAssessment" ADD COLUMN "suggestedLevelId" TEXT;

UPDATE "AiAssessment" a
SET "suggestedLevelId" = ml."id"
FROM "Submission" s
JOIN "CompetenceEvidence" e ON e."id" = s."evidenceId"
JOIN "CompetenceMatrix" m   ON m."moduleId" = e."moduleId"
JOIN "MatrixLevel" ml       ON ml."matrixId" = m."id"
WHERE a."submissionId" = s."id"
  AND a."suggestedLevel" IS NOT NULL
  AND a."suggestedLevel"::text <> 'NOT_MET'
  AND ml."code" = CASE a."suggestedLevel"::text
        WHEN 'BEGINNER'     THEN 'L1'
        WHEN 'INTERMEDIATE' THEN 'L2'
        WHEN 'ADVANCED'     THEN 'L3'
      END;

ALTER TABLE "AiAssessment" DROP COLUMN "suggestedLevel";

CREATE INDEX "AiAssessment_suggestedLevelId_idx" ON "AiAssessment"("suggestedLevelId");
ALTER TABLE "AiAssessment"
    ADD CONSTRAINT "AiAssessment_suggestedLevelId_fkey"
    FOREIGN KEY ("suggestedLevelId") REFERENCES "MatrixLevel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ------------------------------------------------------------------
-- 6) Nicht mehr benötigte Enums entfernen
-- ------------------------------------------------------------------
DROP TYPE IF EXISTS "CompetenceLevel";
DROP TYPE IF EXISTS "AchievedLevel";
