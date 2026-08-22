import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from './s3.service';
import {
  PENDING_GRACE_MS,
  STATUS_CONFIRMED,
  StorageObjectsService,
  type StorageObjectKind,
} from './storage-objects.service';

export interface ReconcileReport {
  tenantId: string;
  /** true = nur berichten, nichts schreiben. */
  dryRun: boolean;
  /** Summe der Objekte im Bucket unter `t/<tenantId>/` – die Wahrheit. */
  bucketBytes: number;
  /** Anzahl Objekte im Bucket. */
  bucketObjects: number;
  /** Ausgewiesener Verbrauch vor dem Abgleich. */
  bookedBytesBefore: number;
  /** Ausgewiesener Verbrauch nach dem Abgleich (bei dryRun: die Prognose). */
  bookedBytesAfter: number;
  /** Buchungen ohne Objekt im Bucket, älter als die Karenzzeit → entfernt. */
  phantomsRemoved: { count: number; bytes: number };
  /** Objekte im Bucket ohne Buchung → nachgetragen. */
  orphansAdopted: { count: number; bytes: number };
  /** Buchungen mit falscher Grösse oder offenem Status → korrigiert. */
  corrected: { count: number; deltaBytes: number };
  /** Buchungen ohne Objekt, die wegen der Karenzzeit stehen bleiben. */
  keptInGrace: number;
}

/** Grösse eines Chunks bei Massenabfragen/-schreibvorgängen. */
const CHUNK = 500;

/**
 * Schonfrist für **bestätigte** Buchungen ohne Objekt. Anders als bei `pending`
 * geht es hier nicht um einen Upload, der noch unterwegs sein könnte: bestätigt
 * heisst, die Datei war nachweislich im Bucket. Fehlt sie jetzt, ist die Buchung
 * falsch – egal wie alt sie ist. Die wenigen Minuten sind nur ein Schutz davor,
 * dass die Objektliste mit einer soeben erfolgten Bestätigung kollidiert.
 */
const CONFIRMED_RACE_GUARD_MS = 5 * 60 * 1000;

/**
 * Abgleich zwischen Objektspeicher und Buchhaltung.
 *
 * Der Bucket ist die Wahrheit, die Tabelle `StorageObject` ist ein Cache für
 * schnelle Verbrauchs-Aggregate. Beide können auseinanderlaufen: abgebrochene
 * presigned Uploads hinterlassen Buchungen ohne Objekt, direkt im Objektspeicher
 * gelöschte oder eingespielte Dateien (Restore, manuelles Aufräumen, Umzug)
 * erzeugen die umgekehrte Abweichung, und die beim Presign gebuchte Grösse ist
 * nur die vom Client angekündigte.
 *
 * Dieser Lauf stellt die Invariante her: **jede bestätigte Buchung entspricht
 * genau einem Objekt im Bucket mit dessen tatsächlicher Grösse.** Danach gilt
 * `bookedBytesAfter === bucketBytes`, abgesehen von Buchungen, die noch in der
 * Karenzzeit stehen (dort kann ein Upload gerade unterwegs sein).
 *
 * Abgrenzung zum {@link StorageGcService}: der GC entscheidet, welche Objekte
 * *fachlich* überflüssig sind (nirgends referenzierte Rich-Text-Bilder) und
 * löscht sie im Bucket. Der Reconcile-Lauf löscht nie ein Objekt – er korrigiert
 * nur die Buchhaltung.
 */
@Injectable()
export class StorageReconcileService {
  private readonly logger = new Logger(StorageReconcileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
    private readonly storageObjects: StorageObjectsService,
  ) {}

  /** Nächtlicher Lauf über alle Schulen – nach dem RTE-GC (3:00). */
  @Cron('30 3 * * *', { name: 'storage-reconcile', timeZone: 'Europe/Zurich' })
  async runAll(): Promise<void> {
    const tenants = await this.prisma.tenant.findMany({ select: { id: true, slug: true } });
    for (const t of tenants) {
      try {
        const r = await this.runForTenant(t.id);
        const touched = r.phantomsRemoved.count + r.orphansAdopted.count + r.corrected.count > 0;
        if (touched) {
          this.logger.log(
            `Reconcile ${t.slug}: ${r.phantomsRemoved.count} Phantom-Buchung(en) entfernt, ` +
              `${r.orphansAdopted.count} Objekt(e) nachgetragen, ${r.corrected.count} korrigiert. ` +
              `Verbrauch ${r.bookedBytesBefore} B → ${r.bookedBytesAfter} B (Bucket: ${r.bucketBytes} B).`,
          );
        }
      } catch (e) {
        this.logger.warn(`Reconcile für ${t.slug} fehlgeschlagen: ${String(e)}`);
      }
    }
  }

  /**
   * Abgleich für eine einzelne Schule. Mit `dryRun` wird nur berichtet – so
   * lässt sich die Abweichung im Dashboard sichtbar machen, bevor jemand
   * korrigiert.
   */
  async runForTenant(tenantId: string, opts: { dryRun?: boolean } = {}): Promise<ReconcileReport> {
    const dryRun = opts.dryRun === true;
    const prefix = this.s3.tenantPrefix(tenantId);

    const [objects, rows] = await Promise.all([
      this.s3.listObjects(prefix),
      this.prisma.storageObject.findMany({
        where: { tenantId },
        select: { key: true, sizeBytes: true, status: true, createdAt: true },
      }),
    ]);

    const inBucket = new Map(objects.map((o) => [o.key, o]));
    const booked = new Set(rows.map((r) => r.key));
    const now = Date.now();
    // Zwei Fristen: eine lange für angekündigte Uploads (können noch eintreffen),
    // eine sehr kurze für bestätigte Buchungen (die Datei war schon einmal da).
    const pendingCutoff = now - PENDING_GRACE_MS;
    const confirmedCutoff = now - CONFIRMED_RACE_GUARD_MS;

    const bucketBytes = objects.reduce((sum, o) => sum + o.size, 0);
    const bookedBytesBefore = rows
      .filter((r) => r.status === STATUS_CONFIRMED)
      .reduce((sum, r) => sum + r.sizeBytes, 0);

    const phantomKeys: string[] = [];
    let phantomBytes = 0;
    const corrections: { key: string; size: number }[] = [];
    let correctedDelta = 0;
    let keptInGrace = 0;
    // Bytes, die trotz fehlendem Objekt weiterzählen, weil die Buchung noch in
    // der Karenzzeit steht – für die Prognose des Werts nach dem Abgleich.
    let graceKeptBytes = 0;

    for (const row of rows) {
      const obj = inBucket.get(row.key);
      if (!obj) {
        // Buchung ohne Objekt. Bei einer Ankündigung kann der Upload noch
        // unterwegs sein; eine bestätigte Buchung ist dagegen sofort hinfällig.
        const graceCutoff = row.status === STATUS_CONFIRMED ? confirmedCutoff : pendingCutoff;
        if (row.createdAt.getTime() >= graceCutoff) {
          keptInGrace++;
          if (row.status === STATUS_CONFIRMED) graceKeptBytes += row.sizeBytes;
          continue;
        }
        phantomKeys.push(row.key);
        // Nur bestätigte Phantome haben den ausgewiesenen Verbrauch verfälscht.
        if (row.status === STATUS_CONFIRMED) phantomBytes += row.sizeBytes;
        continue;
      }
      if (row.sizeBytes !== obj.size || row.status !== STATUS_CONFIRMED) {
        corrections.push({ key: row.key, size: obj.size });
        correctedDelta += obj.size - (row.status === STATUS_CONFIRMED ? row.sizeBytes : 0);
      }
    }

    const orphans = objects.filter((o) => !booked.has(o.key));
    const orphanBytes = orphans.reduce((sum, o) => sum + o.size, 0);

    if (!dryRun) {
      await this.removePhantoms(phantomKeys);
      await this.applyCorrections(corrections);
      await this.adoptOrphans(tenantId, prefix, orphans);
    }

    // Nach dem Abgleich hat jedes Objekt genau eine bestätigte Buchung mit seiner
    // echten Grösse; hinzu kommen nur noch die in der Karenzzeit geschonten.
    const bookedBytesAfter = dryRun
      ? bucketBytes + graceKeptBytes
      : await this.storageObjects.totalForTenant(tenantId);

    return {
      tenantId,
      dryRun,
      bucketBytes,
      bucketObjects: objects.length,
      bookedBytesBefore,
      bookedBytesAfter,
      phantomsRemoved: { count: phantomKeys.length, bytes: phantomBytes },
      orphansAdopted: { count: orphans.length, bytes: orphanBytes },
      corrected: { count: corrections.length, deltaBytes: correctedDelta },
      keptInGrace,
    };
  }

  /** Buchungen ohne Objekt entfernen (das Objekt existiert nicht – nichts zu löschen). */
  private async removePhantoms(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += CHUNK) {
      await this.prisma.storageObject.deleteMany({
        where: { key: { in: keys.slice(i, i + CHUNK) } },
      });
    }
  }

  /** Grösse auf den Bucket-Wert setzen und Buchung bestätigen. */
  private async applyCorrections(corrections: { key: string; size: number }[]): Promise<void> {
    for (const c of corrections) {
      await this.prisma.storageObject.update({
        where: { key: c.key },
        data: { sizeBytes: c.size, status: STATUS_CONFIRMED },
      });
    }
  }

  /**
   * Objekte ohne Buchung nachtragen. Die Zuordnung wird so weit wie möglich
   * rekonstruiert: für Einreichungs-Dateien über `Submission.fileKey` (→ Klasse
   * und damit verantwortliche Lehrperson), sonst bleibt sie offen. Nicht
   * zuordenbarer Verbrauch zählt in den Schul-Gesamtwert, erscheint aber in
   * keiner Lehrpersonen-Zeile – genau dafür steht der Hinweis unter der Tabelle.
   */
  private async adoptOrphans(
    tenantId: string,
    prefix: string,
    orphans: { key: string; size: number }[],
  ): Promise<void> {
    if (orphans.length === 0) return;
    const attribution = await this.attributionByKey(orphans.map((o) => o.key));
    for (const o of orphans) {
      const a = attribution.get(o.key);
      await this.storageObjects.record({
        tenantId,
        key: o.key,
        sizeBytes: o.size,
        kind: this.kindForKey(prefix, o.key),
        classId: a?.classId ?? null,
        uploaderId: a?.uploaderId ?? null,
        status: STATUS_CONFIRMED,
      });
    }
  }

  /** Art des Objekts aus dem Key-Präfix ableiten (siehe `S3Service.tenantKey`). */
  private kindForKey(prefix: string, key: string): StorageObjectKind {
    const rest = key.startsWith(prefix) ? key.slice(prefix.length) : key;
    if (rest.startsWith(`${this.s3.publicPrefix}/`)) return 'rte';
    if (rest.startsWith('evidence/')) return 'submission';
    return 'attachment';
  }

  /**
   * Klasse und hochladende Person zu Einreichungs-Keys nachschlagen. `fileKey`
   * spiegelt die erste Datei einer Einreichung; weitere Dateien einer
   * Mehrfach-Abgabe bleiben unzugeordnet.
   */
  private async attributionByKey(
    keys: string[],
  ): Promise<Map<string, { classId: string | null; uploaderId: string | null }>> {
    const out = new Map<string, { classId: string | null; uploaderId: string | null }>();
    for (let i = 0; i < keys.length; i += CHUNK) {
      const subs = await this.prisma.submission.findMany({
        where: { fileKey: { in: keys.slice(i, i + CHUNK) } },
        select: {
          fileKey: true,
          enrollment: { select: { classId: true, userId: true } },
        },
      });
      for (const sub of subs) {
        if (!sub.fileKey) continue;
        out.set(sub.fileKey, {
          classId: sub.enrollment?.classId ?? null,
          uploaderId: sub.enrollment?.userId ?? null,
        });
      }
    }
    return out;
  }
}
