-- DropIndex
DROP INDEX "CompetenceEvidence_targetLevelId_idx";

-- AlterTable
ALTER TABLE "MatrixLevel" ALTER COLUMN "updatedAt" DROP DEFAULT;
