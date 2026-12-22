import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, desc, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  auditLogs,
  contractGuarantees,
  contractPaymentInstallments,
  contractReceptionActs,
  knowledgeBankEntries,
  normativeRules,
  organizations,
  procedureTypeEnum,
  processDocuments,
  processParticipants,
  processReturns,
  processTasks,
  processes,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  buildContractSummary,
  verifyProcessForensicIntegrity,
} from '../services/contract-execution.ts';
import { computeProcessDualClockSummary } from '../services/dual-clock.ts';
import { assertUserCanAccessOrg, recordAuditEvent } from '../services/entitlements.ts';
import { PROCEDURE_LABELS, type RecommendedProcedure } from '../services/normative-engine.ts';
import { AREA_LABELS } from '../services/sod-engine.ts';
import { buildCleanDocxBuffer } from '../services/template-antivirus.ts';
import type { GuaranteeStatus } from '../types/contracts.ts';

export const auditKnowledgeRouter = Router();

const CURATED_KNOWLEDGE_SEED = [
  {
    cpcCode: '452300011',
    procedureType: 'SUBASTA_INVERSA' as const,
    title: 'Especificaciones técnicas neutrales para equipamiento informático sin direccionamiento',
    summary:
      'Estructura de TDR para computadoras portátiles y estaciones de trabajo redactada por desempeño medible (procesador por generación/núcleos, RAM, SSD NVMe, garantía en sitio) en lugar de marcas o modelos cerrados.',
    lessonsLearned:
      'Incluir explícitamente "o equivalente" y validar disponibilidad en Catálogo Electrónico antes de publicar evita observaciones en preguntas SOCE y reduce devoluciones de Jurídico.',
  },
  {
    cpcCode: '831410011',
    procedureType: 'CONCURSO_CONSULTORIA' as const,
    title: 'Diseño de TDR de consultoría > USD 10.000 bajo Concurso Público (LOSNCP Oct 2025)',
    summary:
      'Matriz de productos entregables verificables, cronograma vinculado a hitos de pago y ponderación técnica-económica alineada a la eliminación de Lista Corta y Contratación Directa.',
    lessonsLearned:
      'Definir claramente los perfiles del equipo consultor y la fórmula de verificación de experiencia evita declaratorias de desierto por parámetros subjetivos.',
  },
  {
    cpcCode: '352901091',
    procedureType: 'GIRO_ESPECIFICO_NEGOCIO' as const,
    title: 'Gobierno de Giro Específico de Negocio (GEN) en Empresas Públicas',
    summary:
      'Lista de verificación previa para ejecutar compras bajo GEN: vigencia de Resolución SERCOP, reglamento interno publicado dentro del plazo de 30 días y validación exacta del CPC en lista blanca.',
    lessonsLearned:
      'Separar compras administrativas (régimen común) de insumos directos del objeto social evita glosas de CGE por uso indebido del carril GEN.',
  },
  {
    cpcCode: '541210011',
    procedureType: 'LICITACION' as const,
    title: 'Segregación de funciones (NCI 401-01) en recepción de obras y bienes de alto monto',
    summary:
      'Esquema de designación independiente de Administrador de Contrato, Fiscalizador, Técnico No Interviniente y Guardalmacén, más participación con voz sin voto de Financiero y Jurídico si supera USD 500.000.',
    lessonsLearned:
      'Registrar la retención del 0,4% SERCOP (DE 461) desde el TDR cuando el presupuesto alcanza USD 1.000.000 elimina reclamos del contratista en la primera planilla.',
  },
];

async function ensureKnowledgeBankSeeded(): Promise<void> {
  const existing = await db
    .select({ id: knowledgeBankEntries.id })
    .from(knowledgeBankEntries)
    .where(isNull(knowledgeBankEntries.organizationId))
    .limit(1);

  if (existing.length > 0) return;

  await db.insert(knowledgeBankEntries).values(
    CURATED_KNOWLEDGE_SEED.map((item) => ({
      organizationId: null,
      visibility: 'PUBLIC_TEMPLATE' as const,
      cpcCode: item.cpcCode,
      procedureType: item.procedureType,
      title: item.title,
      summary: item.summary,
      lessonsLearned: item.lessonsLearned,
      isAnonymizedVerified: true,
      templateDataJson: { source: 'Contrata 360 — Curaduría Normativa 2025/2026' },
    })),
  );
}

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

async function authorizeProcessForAudit(processId: number, dbUserId: number) {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) return { proc: null, allowed: false };

  if (proc.organizationId) {
    const access = await assertUserCanAccessOrg(dbUserId, proc.organizationId);
    if (access.allowed) return { proc, allowed: true };
  }
  if (proc.ownerUserId === dbUserId) {
    return { proc, allowed: true };
  }
  const [part] = await db
    .select({ id: processParticipants.id })
    .from(processParticipants)
    .where(and(eq(processParticipants.processId, processId), eq(processParticipants.userId, dbUserId)))
    .limit(1);

  return { proc, allowed: Boolean(part) };
}

async function assembleAuditDossier(processId: number) {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) return null;

  const [org] = proc.organizationId
    ? await db.select().from(organizations).where(eq(organizations.id, proc.organizationId)).limit(1)
    : [];

  const [participants, tasks, returnsList, docs, logs, guarantees, installments, receptionActs] =
    await Promise.all([
      db
        .select({
          id: processParticipants.id,
          fullName: users.fullName,
          email: users.email,
          sercopCertNumber: users.sercopCertNumber,
          areaCode: processParticipants.areaCode,
          processRole: processParticipants.processRole,
          hasVote: processParticipants.hasVote,
          sodExceptionApproved: processParticipants.sodExceptionApproved,
          sodExceptionJustification: processParticipants.sodExceptionJustification,
          assignedAt: processParticipants.assignedAt,
        })
        .from(processParticipants)
        .innerJoin(users, eq(processParticipants.userId, users.id))
        .where(eq(processParticipants.processId, proc.id))
        .orderBy(asc(processParticipants.assignedAt)),

      db
        .select()
        .from(processTasks)
        .where(eq(processTasks.processId, proc.id))
        .orderBy(asc(processTasks.sequenceOrder)),

      db
        .select({
          id: processReturns.id,
          fromAreaCode: processReturns.fromAreaCode,
          toAreaCode: processReturns.toAreaCode,
          category: processReturns.category,
          ruleCitation: normativeRules.citation,
          observedField: processReturns.observedField,
          reason: processReturns.reason,
          requiredFix: processReturns.requiredFix,
          extraHoursAdded: processReturns.extraHoursAdded,
          resolvedAt: processReturns.resolvedAt,
          createdAt: processReturns.createdAt,
        })
        .from(processReturns)
        .leftJoin(normativeRules, eq(processReturns.normativeRuleId, normativeRules.id))
        .where(eq(processReturns.processId, proc.id))
        .orderBy(asc(processReturns.createdAt)),

      db
        .select({
          id: processDocuments.id,
          phase: processDocuments.phase,
          docType: processDocuments.docType,
          fileName: processDocuments.fileName,
          version: processDocuments.version,
          sha256Hash: processDocuments.sha256Hash,
          hasElectronicSignature: processDocuments.hasElectronicSignature,
          createdAt: processDocuments.createdAt,
        })
        .from(processDocuments)
        .where(eq(processDocuments.processId, proc.id))
        .orderBy(asc(processDocuments.createdAt)),

      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          actorAreaCode: auditLogs.actorAreaCode,
          actorEmail: users.email,
          actorName: users.fullName,
          payloadHash: auditLogs.payloadHash,
          detailsJson: auditLogs.detailsJson,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorUserId, users.id))
        .where(eq(auditLogs.processId, proc.id))
        .orderBy(asc(auditLogs.createdAt)),

      db
        .select()
        .from(contractGuarantees)
        .where(eq(contractGuarantees.processId, proc.id))
        .orderBy(asc(contractGuarantees.expiresAt)),

      db
        .select()
        .from(contractPaymentInstallments)
        .where(eq(contractPaymentInstallments.processId, proc.id))
        .orderBy(asc(contractPaymentInstallments.installmentNumber)),

      db
        .select()
        .from(contractReceptionActs)
        .where(eq(contractReceptionActs.processId, proc.id))
        .orderBy(asc(contractReceptionActs.signedAt)),
    ]);

  const contractExecution = buildContractSummary({
    contractBudgetUsd: Number(proc.budgetUsd),
    requiresSercop04Retention: proc.requiresSercop04Retention,
    guarantees: guarantees.map((g) => ({
      status: g.status as GuaranteeStatus,
      expiresAt: g.expiresAt,
      renewalAlertDays: g.renewalAlertDays,
    })),
    installments,
    receptionActs,
  });

  const dualClock = computeProcessDualClockSummary(tasks);
  const legalReturns = returnsList.filter((r) => r.category === 'LEGAL');
  const policyReturns = returnsList.filter((r) => r.category === 'INTERNAL_POLICY');
  const techReturns = returnsList.filter((r) => r.category === 'TECHNICAL_NUMERIC');

  const dossierPayload = {
    generatedAt: new Date().toISOString(),
    platform: 'Contrata 360',
    standard: 'CGE / NCI 401-01 / LOSNCP Oct 2025 / DE 193 / DE 461',
    organization: org
      ? { id: org.id, name: org.name, ruc: org.ruc, entitySizeMode: org.entitySizeMode }
      : { id: null, name: 'Servidor Público Individual', ruc: null, entitySizeMode: 'SMALL_ENTITY_LT3' },
    process: {
      id: proc.id,
      code: proc.code,
      soceCode: proc.soceCode,
      title: proc.title,
      objectDescription: proc.objectDescription,
      procedureType: proc.procedureType,
      procedureLabel:
        PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] || proc.procedureType,
      cpcCode: proc.cpcCode,
      cpcJustification: proc.cpcJustification,
      budgetUsd: Number(proc.budgetUsd),
      fiscalYear: proc.fiscalYear,
      currentPhase: proc.currentPhase,
      currentAreaLabel: AREA_LABELS[proc.currentAreaCode] || proc.currentAreaCode,
      requiresSercop04Retention: proc.requiresSercop04Retention,
      internalPolicyExtraHours: Number(proc.internalPolicyExtraHours),
      status: proc.status,
      createdAt: proc.createdAt.toISOString(),
    },
    complianceSummary: {
      sodParticipantsCount: participants.length,
      sodExceptionsCount: participants.filter((p) => p.sodExceptionApproved).length,
      voiceNoVoteCount: participants.filter((p) => !p.hasVote).length,
      dualClockStatus: dualClock.overallStatus,
      progressPct: dualClock.progressPct,
      completedTasks: dualClock.completedTaskCount,
      totalTasks: dualClock.totalTaskCount,
      legalReturnsCount: legalReturns.length,
      internalPolicyReturnsCount: policyReturns.length,
      technicalReturnsCount: techReturns.length,
      internalPolicyExtraHours: Number(proc.internalPolicyExtraHours),
      sealedDocumentsCount: docs.length,
      auditEventsCount: logs.length,
    },
    participants: participants.map((p) => ({
      ...p,
      areaLabel: AREA_LABELS[p.areaCode] || p.areaCode,
      assignedAt: p.assignedAt.toISOString(),
    })),
    tasks: tasks.map((t) => ({
      id: t.id,
      sequenceOrder: t.sequenceOrder,
      phase: t.phase,
      areaLabel: AREA_LABELS[t.areaCode] || t.areaCode,
      title: t.title,
      status: t.status,
      slaDueAt: t.slaDueAt ? t.slaDueAt.toISOString() : null,
      legalDueAt: t.legalDueAt ? t.legalDueAt.toISOString() : null,
      completedAt: t.completedAt ? t.completedAt.toISOString() : null,
    })),
    returns: returnsList.map((r) => ({
      ...r,
      fromAreaLabel: AREA_LABELS[r.fromAreaCode] || r.fromAreaCode,
      toAreaLabel: AREA_LABELS[r.toAreaCode] || r.toAreaCode,
      extraHoursAdded: Number(r.extraHoursAdded),
      resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    })),
    documents: docs.map((d) => ({
      ...d,
      createdAt: d.createdAt.toISOString(),
    })),
    contractExecution: {
      ...contractExecution,
      guaranteesCount: guarantees.length,
      installmentsCount: installments.length,
      receptionActsCount: receptionActs.length,
    },
    auditTrail: logs.map((l) => ({
      ...l,
      actorAreaLabel: l.actorAreaCode ? AREA_LABELS[l.actorAreaCode] || l.actorAreaCode : null,
      createdAt: l.createdAt.toISOString(),
    })),
  };

  const dossierIntegrityHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(dossierPayload))
    .digest('hex');

  return {
    ...dossierPayload,
    dossierIntegrityHash,
  };
}

// ============================================================================
// 1. BANCO DE REFERENCIAS Y BUENAS PRÁCTICAS
// ============================================================================

auditKnowledgeRouter.get('/knowledge', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    await ensureKnowledgeBankSeeded();

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso al banco de conocimiento de esta organización.' });
        return;
      }
    }

    const q = String(req.query['q'] ?? '').trim().toLowerCase();

    const rows = await db
      .select()
      .from(knowledgeBankEntries)
      .where(
        orgId
          ? or(isNull(knowledgeBankEntries.organizationId), eq(knowledgeBankEntries.organizationId, orgId))
          : isNull(knowledgeBankEntries.organizationId),
      )
      .orderBy(desc(knowledgeBankEntries.createdAt))
      .limit(80);

    const filtered = q
      ? rows.filter(
          (r) =>
            r.title.toLowerCase().includes(q) ||
            r.summary.toLowerCase().includes(q) ||
            r.cpcCode.includes(q) ||
            r.lessonsLearned.toLowerCase().includes(q),
        )
      : rows;

    res.json({
      entries: filtered.map((e) => ({
        id: e.id,
        organizationId: e.organizationId,
        scope: e.organizationId ? 'PRIVATE_ORG' : 'CURATED_COMMUNITY',
        cpcCode: e.cpcCode,
        procedureType: e.procedureType,
        procedureLabel:
          PROCEDURE_LABELS[e.procedureType as RecommendedProcedure] || e.procedureType,
        title: e.title,
        summary: e.summary,
        lessonsLearned: e.lessonsLearned,
        isAnonymizedVerified: e.isAnonymizedVerified,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/audit/knowledge:', error);
    res.status(500).json({ error: 'No se pudo consultar el banco de referencias.' });
  }
});

const createKnowledgeSchema = z.object({
  organizationId: z.number().int().positive(),
  cpcCode: z.string().trim().regex(/^\d{5,9}$/, 'Ingresa un CPC de 5 a 9 dígitos.'),
  procedureType: z.enum(procedureTypeEnum.enumValues),
  title: z.string().trim().min(6).max(200),
  summary: z.string().trim().min(15).max(1600),
  lessonsLearned: z.string().trim().min(10).max(1600),
  sourceProcessId: z.number().int().positive().nullable().optional(),
  isAnonymizedVerified: z.boolean().default(true),
});

auditKnowledgeRouter.post('/knowledge', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = createKnowledgeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Completa todos los campos de la ficha.',
      });
      return;
    }

    const input = parsed.data;
    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para registrar fichas en esta organización.' });
      return;
    }

    const [created] = await db
      .insert(knowledgeBankEntries)
      .values({
        organizationId: input.organizationId,
        visibility: 'PRIVATE_ORG',
        cpcCode: input.cpcCode,
        procedureType: input.procedureType,
        title: input.title,
        summary: input.summary,
        lessonsLearned: input.lessonsLearned,
        sourceProcessId: input.sourceProcessId ?? null,
        isAnonymizedVerified: input.isAnonymizedVerified,
        templateDataJson: { authorUserId: dbUser.id },
      })
      .returning();

    await recordAuditEvent({
      organizationId: input.organizationId,
      processId: input.sourceProcessId ?? null,
      actorUserId: dbUser.id,
      action: 'KNOWLEDGE_ENTRY_CREATED',
      entityType: 'knowledge_bank_entry',
      entityId: String(created.id),
      details: { cpcCode: created.cpcCode, procedureType: created.procedureType, title: created.title },
    });

    res.status(201).json({
      entry: {
        ...created,
        scope: 'PRIVATE_ORG',
        procedureLabel:
          PROCEDURE_LABELS[created.procedureType as RecommendedProcedure] || created.procedureType,
        createdAt: created.createdAt.toISOString(),
      },
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/audit/knowledge:', error);
    res.status(500).json({ error: 'No se pudo guardar la ficha de buenas prácticas.' });
  }
});

// ============================================================================
// 2. BITÁCORA INMUTABLE Y EXPEDIENTE DE AUDITORÍA CGE
// ============================================================================

auditKnowledgeRouter.get('/logs', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    const processId = parsePositiveInt(req.query['processId']);

    if (processId) {
      const authz = await authorizeProcessForAudit(processId, dbUser.id);
      if (!authz.proc || !authz.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la bitácora de este expediente.' });
        return;
      }
    } else if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la bitácora de esta organización.' });
        return;
      }
    }

    const whereClause = processId
      ? eq(auditLogs.processId, processId)
      : orgId
        ? eq(auditLogs.organizationId, orgId)
        : eq(auditLogs.actorUserId, dbUser.id);

    const rows = await db
      .select({
        id: auditLogs.id,
        processId: auditLogs.processId,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        actorAreaCode: auditLogs.actorAreaCode,
        actorEmail: users.email,
        actorName: users.fullName,
        payloadHash: auditLogs.payloadHash,
        detailsJson: auditLogs.detailsJson,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt))
      .limit(80);

    res.json({
      logs: rows.map((l) => ({
        ...l,
        actorAreaLabel: l.actorAreaCode ? AREA_LABELS[l.actorAreaCode] || l.actorAreaCode : null,
        createdAt: l.createdAt.toISOString(),
      })),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/audit/logs:', error);
    res.status(500).json({ error: 'No se pudo consultar la bitácora de auditoría.' });
  }
});

auditKnowledgeRouter.get('/dossier/:processId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const authz = await authorizeProcessForAudit(processId, dbUser.id);
    if (!authz.proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!authz.allowed) {
      res.status(403).json({ error: 'No tienes permiso para auditar este expediente.' });
      return;
    }

    const dossier = await assembleAuditDossier(processId);
    res.json({ dossier });
  } catch (error: unknown) {
    console.error('Error en GET /api/audit/dossier/:processId:', error);
    res.status(500).json({ error: 'No se pudo compilar el expediente de auditoría.' });
  }
});

auditKnowledgeRouter.get('/dossier/:processId/export-json', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const authz = await authorizeProcessForAudit(processId, dbUser.id);
    if (!authz.proc || !authz.allowed) {
      res.status(403).json({ error: 'No tienes permiso para exportar este expediente.' });
      return;
    }

    const dossier = await assembleAuditDossier(processId);
    if (!dossier) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }

    await recordAuditEvent({
      organizationId: authz.proc.organizationId,
      processId: authz.proc.id,
      actorUserId: dbUser.id,
      action: 'CGE_AUDIT_DOSSIER_EXPORTED_JSON',
      entityType: 'process',
      entityId: String(authz.proc.id),
      details: { dossierIntegrityHash: dossier.dossierIntegrityHash },
    });

    const safeFileName = `Auditoria_CGE_${dossier.process.code.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(JSON.stringify(dossier, null, 2));
  } catch (error: unknown) {
    console.error('Error en GET /api/audit/dossier/:processId/export-json:', error);
    res.status(500).json({ error: 'No se pudo exportar el paquete digital JSON.' });
  }
});

auditKnowledgeRouter.get('/dossier/:processId/export-docx', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const authz = await authorizeProcessForAudit(processId, dbUser.id);
    if (!authz.proc || !authz.allowed) {
      res.status(403).json({ error: 'No tienes permiso para exportar este expediente.' });
      return;
    }

    const dossier = await assembleAuditDossier(processId);
    if (!dossier) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }

    const lines: string[] = [
      `ENTIDAD CONTRATANTE: ${dossier.organization.name} ${dossier.organization.ruc ? `(RUC: ${dossier.organization.ruc})` : ''}`,
      `EXPEDIENTE: ${dossier.process.code} · CÓDIGO SOCE: ${dossier.process.soceCode || 'Pendiente'}`,
      `OBJETO: ${dossier.process.title}`,
      `PROCEDIMIENTO VIGENTE: ${dossier.process.procedureLabel} · CPC NIVEL 9: ${dossier.process.cpcCode}`,
      `PRESUPUESTO REFERENCIAL (SIN IVA): USD ${dossier.process.budgetUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
      `RETENCIÓN 0,4% SERCOP (DE 461): ${dossier.process.requiresSercop04Retention ? 'APLICA (≥ USD 1.000.000)' : 'No aplica (< USD 1.000.000)'}`,
      `SELLO DE INTEGRIDAD DEL EXPEDIENTE (SHA-256): ${dossier.dossierIntegrityHash}`,
      '',
      '1. RESUMEN DE CUMPLIMIENTO Y CONTROL INTERNO (NCI 401-01)',
      `- Servidores participantes: ${dossier.complianceSummary.sodParticipantsCount} (Excepciones <3 servidores: ${dossier.complianceSummary.sodExceptionsCount}, Voz sin voto ≥$500k: ${dossier.complianceSummary.voiceNoVoteCount})`,
      `- Avance del flujo multi-área: ${dossier.complianceSummary.progressPct}% (${dossier.complianceSummary.completedTasks}/${dossier.complianceSummary.totalTasks} hitos) · Estado Doble Reloj: ${dossier.complianceSummary.dualClockStatus}`,
      `- Devoluciones registradas: ${dossier.complianceSummary.legalReturnsCount} Obligación Legal | ${dossier.complianceSummary.internalPolicyReturnsCount} Política Interna (+${dossier.complianceSummary.internalPolicyExtraHours.toFixed(1)}h de fricción interna) | ${dossier.complianceSummary.technicalReturnsCount} Técnicas`,
      '',
      '2. PARTICIPANTES Y SEGREGACIÓN DE FUNCIONES (SoD)',
      ...dossier.participants.map(
        (p, idx) =>
          `${idx + 1}. ${p.fullName || p.email} (${p.email}) — ${p.areaLabel} · ${p.processRole} · ${
            p.hasVote ? 'Con voz y voto' : 'Voz sin voto (DE 193 ≥ $500k)'
          }${p.sodExceptionApproved ? ` · EXCEPCIÓN SoD: ${p.sodExceptionJustification}` : ''}`,
      ),
      '',
      '3. LÍNEA DE TIEMPO Y DOBLE RELOJ POR ÁREA',
      ...dossier.tasks.map(
        (t) =>
          `[${t.sequenceOrder}] ${t.phase} · ${t.areaLabel} — ${t.title} | Estado: ${t.status} | SLA: ${
            t.slaDueAt ? t.slaDueAt.slice(0, 16) : 'N/A'
          } | Legal: ${t.legalDueAt ? t.legalDueAt.slice(0, 16) : 'N/A'}`,
      ),
      '',
      '4. TRAZABILIDAD DE DEVOLUCIONES (SUPREMACÍA NORMATIVA)',
      ...(dossier.returns.length === 0
        ? ['Sin devoluciones registradas en este expediente.']
        : dossier.returns.map(
            (r, idx) =>
              `${idx + 1}. [${r.category}] ${r.fromAreaLabel} -> ${r.toAreaLabel} · Campo: ${r.observedField} · Motivo: ${r.reason}${
                r.ruleCitation ? ` · Cita legal: ${r.ruleCitation}` : ''
              }${r.extraHoursAdded > 0 ? ` · Fricción interna: +${r.extraHoursAdded}h` : ''}`,
          )),
      '',
      '5. ÍNDICE DE DOCUMENTOS SELLADOS',
      ...(dossier.documents.length === 0
        ? ['Sin documentos .docx generados aún.']
        : dossier.documents.map(
            (d, idx) =>
              `${idx + 1}. ${d.fileName} (v${d.version} · ${d.docType}) · SHA-256: ${d.sha256Hash}`,
          )),
      '',
      '6. REGISTRO INMUTABLE DE AUDITORÍA (ÚLTIMOS EVENTOS)',
      ...dossier.auditTrail.slice(-25).map(
        (ev) =>
          `${ev.createdAt.slice(0, 19)} | ${ev.action} | ${ev.actorEmail || 'Sistema'} | Sello: ${ev.payloadHash.slice(0, 16)}…`,
      ),
    ];

    const buffer = await buildCleanDocxBuffer({
      title: `Expediente de Auditoría CGE — ${dossier.process.code}`,
      isoCode: 'CONTRATA360-AUDITORIA-CGE',
      bodyText: lines.join('\n'),
      values: { normative_version: 'LOSNCP 2025 / DE 193 / DE 461 / NCI 401-01' },
    });

    await recordAuditEvent({
      organizationId: authz.proc.organizationId,
      processId: authz.proc.id,
      actorUserId: dbUser.id,
      action: 'CGE_AUDIT_DOSSIER_EXPORTED_DOCX',
      entityType: 'process',
      entityId: String(authz.proc.id),
      details: { dossierIntegrityHash: dossier.dossierIntegrityHash },
    });

    const safeFileName = `Informe_Auditoria_CGE_${dossier.process.code.replace(/[^a-zA-Z0-9_-]/g, '_')}.docx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/audit/dossier/:processId/export-docx:', error);
    res.status(500).json({ error: 'No se pudo generar el informe CGE en Word (.docx).' });
  }
});

// ============================================================================
// 3. VERIFICADOR FORENSE DE INTEGRIDAD CRIPTOGRÁFICA CGE (BLOQUE 10)
// ============================================================================

auditKnowledgeRouter.get(
  '/verify-integrity/:processId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      if (!processId) {
        res.status(400).json({ error: 'ID de expediente inválido.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

      const authz = await authorizeProcessForAudit(processId, dbUser.id);
      if (!authz.proc) {
        res.status(404).json({ error: 'Expediente no encontrado.' });
        return;
      }
      if (!authz.allowed) {
        res.status(403).json({ error: 'No tienes permiso para verificar la integridad de este expediente.' });
        return;
      }

      const report = await verifyProcessForensicIntegrity(processId);
      if (!report) {
        res.status(404).json({ error: 'No se pudo generar el informe forense.' });
        return;
      }

      await recordAuditEvent({
        organizationId: authz.proc.organizationId,
        processId: authz.proc.id,
        actorUserId: dbUser.id,
        actorAreaCode: 'AUDITORIA_INTERNA',
        action: 'CGE_FORENSIC_INTEGRITY_VERIFIED',
        entityType: 'process',
        entityId: String(authz.proc.id),
        details: {
          overallStatus: report.overallStatus,
          certificateSha256: report.certificateSha256,
          brokenLinksCount: report.roleSubmissionChain.brokenLinks.length,
          invalidInstallmentHashesCount: report.sealedArtifacts.invalidInstallmentHashes.length,
        },
      });

      res.json({ report });
    } catch (error: unknown) {
      console.error('Error en GET /api/audit/verify-integrity/:processId:', error);
      res.status(500).json({ error: 'No se pudo ejecutar la verificación criptográfica CGE.' });
    }
  },
);