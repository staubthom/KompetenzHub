-- Migration: Lebenszyklus-Status für Speicher-Buchungen
--
-- Bisher wurde eine StorageObject-Zeile bereits beim Ausstellen der presigned
-- Upload-URL geschrieben – also bevor feststand, ob das Objekt je im Bucket
-- landet. Abgebrochene Uploads hinterliessen dadurch dauerhaft Buchungen ohne
-- Objekt und trieben den ausgewiesenen Speicherverbrauch über den tatsächlichen
-- Bucket-Inhalt. Mit `status` wird zwischen angekündigt ('pending') und gegen
-- den Bucket verifiziert ('confirmed') unterschieden; nur bestätigte Buchungen
-- zählen in die Verbrauchsanzeige.
--
-- Bestandsdaten: alle vorhandenen Zeilen erhalten 'confirmed' (Default). Sie
-- werden vom ersten Reconcile-Lauf (StorageReconcileService) gegen den Bucket
-- geprüft und dort korrigiert bzw. entfernt.

ALTER TABLE "StorageObject" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'confirmed';

-- Der zusammengesetzte Index bedient sowohl die Verbrauchs-Aggregate
-- (tenantId + status) als auch die reinen tenantId-Abfragen; der bisherige
-- Einzelindex wird damit überflüssig.
DROP INDEX IF EXISTS "StorageObject_tenantId_idx";
CREATE INDEX "StorageObject_tenantId_status_idx" ON "StorageObject"("tenantId", "status");
