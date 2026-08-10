import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClassStatus, ModuleStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageObjectsService } from '../storage/storage-objects.service';

/**
 * Startbelegung der Gütestufen einer neuen Matrix. Nur ein Vorschlag – Anzahl und
 * Beschriftung sind pro Matrix frei (z. B. "A1.1"/"A1.2" oder "Stufe 1"…"Stufe 6").
 */
export const DEFAULT_MATRIX_LEVELS = [
  { code: 'L1', label: { de: 'Anfänger', fr: '', it: '', en: '' }, sortOrder: 0 },
  { code: 'L2', label: { de: 'Fortgeschritten', fr: '', it: '', en: '' }, sortOrder: 1 },
  { code: 'L3', label: { de: 'Experte', fr: '', it: '', en: '' }, sortOrder: 2 },
];

export interface I18nField {
  de?: string;
  fr?: string;
  it?: string;
  en?: string;
}

export interface CreateModuleDto {
  number: string;
  title: I18nField;
  description?: I18nField;
  profession?: string;
}

export interface UpdateModuleDto {
  number?: string;
  title?: I18nField;
  description?: I18nField;
  profession?: string;
  status?: ModuleStatus;
}

@Injectable()
export class ModulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storageObjects: StorageObjectsService,
  ) {}

  /** Sichtbarkeits-Filter: Lehrperson sieht eigene + besitzerlose Module; Admin alle. */
  private ownerScope(userId: string, roles: Role[]) {
    if (roles.includes(Role.ADMIN)) return {};
    return { OR: [{ ownerId: userId }, { ownerId: null }] };
  }

  async list(tenantId: string, userId: string, roles: Role[]) {
    return this.prisma.module.findMany({
      // Archivierte (z. B. aus Modulanlass-Archiv-Import) bleiben ausgeblendet.
      where: {
        tenantId,
        status: { not: ModuleStatus.ARCHIVED },
        ...this.ownerScope(userId, roles),
      },
      select: {
        id: true,
        number: true,
        title: true,
        description: true,
        profession: true,
        status: true,
        createdAt: true,
        _count: { select: { actionGoals: true } },
        matrix: { select: { id: true, status: true, _count: { select: { bands: true } } } },
      },
      orderBy: { number: 'asc' },
    });
  }

  async findOne(id: string, tenantId: string, userId: string, roles: Role[]) {
    const module = await this.prisma.module.findFirst({
      where: { id, tenantId, ...this.ownerScope(userId, roles) },
      include: {
        actionGoals: { orderBy: { sortOrder: 'asc' } },
        matrix: {
          include: {
            // Frei definierbare Gütestufen = Spalten der Matrix (Anzahl/Beschriftung pro Matrix).
            levels: { orderBy: { sortOrder: 'asc' } },
            bands: {
              orderBy: { sortOrder: 'asc' },
              include: {
                fields: {
                  orderBy: { level: { sortOrder: 'asc' } },
                  include: {
                    descriptor: true,
                    evidences: {
                      orderBy: { evidence: { sortOrder: 'asc' } },
                      include: {
                        evidence: {
                          select: {
                            id: true,
                            title: true,
                            instructions: true,
                            isVisible: true,
                            dueAt: true,
                            maxPoints: true,
                            sortOrder: true,
                            config: true,
                            _count: { select: { submissions: true } },
                          },
                        },
                      },
                    },
                  },
                },
                actionGoals: { include: { actionGoal: true } },
              },
            },
          },
        },
      },
    });
    if (!module) throw new NotFoundException(`Modul ${id} nicht gefunden.`);
    return module;
  }

  async create(dto: CreateModuleDto, tenantId: string, ownerId: string) {
    const number = dto.number?.trim();
    if (!number) throw new BadRequestException('"number" ist erforderlich.');
    if (!dto.title?.de) throw new BadRequestException('"title.de" ist erforderlich.');

    const exists = await this.prisma.module.findFirst({ where: { tenantId, number } });
    if (exists) throw new ConflictException(`Modul ${number} existiert bereits.`);

    const module = await this.prisma.module.create({
      data: {
        tenantId,
        ownerId,
        number,
        title: dto.title as Prisma.InputJsonValue,
        description: (dto.description ?? {}) as Prisma.InputJsonValue,
        profession: dto.profession,
      },
      select: { id: true, number: true, title: true, status: true, createdAt: true },
    });

    // Automatisch leere Matrix mit den drei Standard-Gütestufen anlegen. Anzahl und
    // Beschriftung der Stufen sind danach frei änderbar (POST/PATCH/DELETE /levels).
    await this.prisma.competenceMatrix.create({
      data: {
        moduleId: module.id,
        levels: { create: DEFAULT_MATRIX_LEVELS.map((l) => ({ ...l })) },
      },
    });

    return module;
  }

  async update(id: string, dto: UpdateModuleDto, tenantId: string, userId: string, roles: Role[]) {
    await this.assertExists(id, tenantId, userId, roles);

    let number: string | undefined;
    if (dto.number !== undefined) {
      number = dto.number.trim();
      if (!number) throw new BadRequestException('"number" darf nicht leer sein.');
      const clash = await this.prisma.module.findFirst({
        where: { tenantId, number, id: { not: id } },
      });
      if (clash) throw new ConflictException(`Modul ${number} existiert bereits.`);
    }

    return this.prisma.module.update({
      where: { id },
      data: {
        ...(number !== undefined && { number }),
        ...(dto.title && { title: dto.title as Prisma.InputJsonValue }),
        ...(dto.description !== undefined && {
          description: dto.description as Prisma.InputJsonValue,
        }),
        ...(dto.profession !== undefined && { profession: dto.profession }),
        ...(dto.status && { status: dto.status }),
      },
      select: { id: true, number: true, title: true, status: true, updatedAt: true },
    });
  }

  async remove(id: string, tenantId: string, userId: string, roles: Role[]) {
    await this.assertExists(id, tenantId, userId, roles);
    // Nicht löschbar, solange noch ein aktiver Modulanlass mit dem Modul verknüpft
    // ist – sonst würden dessen Matrix-Bezug und laufende Nachweise verwaisen.
    // Die Lehrperson muss den Anlass zuerst löschen oder archivieren.
    const activeClasses = await this.prisma.class.count({
      where: { moduleId: id, status: ClassStatus.ACTIVE },
    });
    if (activeClasses > 0) {
      throw new ConflictException(
        `Modul kann nicht gelöscht werden: Es ist noch mit ${activeClasses} aktiven Modulanlass/Modulanlässen verknüpft. Bitte den Anlass zuerst löschen oder archivieren.`,
      );
    }
    // Nachweise des Moduls (inkl. deren Dateien) vor dem Löschen erfassen – die
    // DB-Kaskade entfernt die Nachweise, räumt aber den Objektspeicher nicht auf.
    const evidences = await this.prisma.competenceEvidence.findMany({
      where: { moduleId: id },
      select: { id: true, config: true },
    });
    await this.prisma.module.delete({ where: { id } });
    for (const ev of evidences) {
      await this.storageObjects.deletePrefix(`t/${tenantId}/evidence/${ev.id}/`);
      const key = (ev.config as { attachmentKey?: string } | null)?.attachmentKey;
      if (key) await this.storageObjects.deleteKeys([key]);
    }
  }

  private async assertExists(id: string, tenantId: string, userId: string, roles: Role[]) {
    const found = await this.prisma.module.findFirst({
      where: { id, tenantId, ...this.ownerScope(userId, roles) },
    });
    if (!found) throw new NotFoundException(`Modul ${id} nicht gefunden.`);
    return found;
  }
}
