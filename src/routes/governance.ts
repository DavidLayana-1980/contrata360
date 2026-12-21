import { Router } from 'express';
import { and, asc, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  areaCodeEnum,
  federationConsolidationRequests,
  organizationMemberships,
  organizations,
  processParticipants,
  processRoleObservations,
  processRoleSubmissions,
  processRoleSubrogations,
  processes,
  roleContextReadMatrix,
  subrogationReasonEnum,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { assertUserCanAccessOrg, recordAuditEvent } from '../services/entitlements.ts';
import {
  computeHandoverHash,
  computeLopdpConsentHash,
  computeSubmissionHashes,
  ensureContextMatrixSeeded,
  getEffectiveContextMatrix,
  LOPDP_CONSENT_LEGAL_BASIS,
  NON_INTERFERENCE_LEGAL_BASIS,
  resolveReadableAreasForUser,
  SUBROGATION_REASON_LABELS,
  verifySubmissionChain,
} from '../services/role-governance.ts';
import { AREA_LABELS, evaluateParticipantAssignment } from '../services/sod-engine.ts';

export const governanceRouter = Router();

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

async function resolveGovernanceContext(processId: number, dbUserId: number) {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) {
    return {
      proc: null,
      allowed: false,
      isEntityAdmin: false,
      canObserveAll: false,
      canSubrogate: false,
      myActiveAreas: [] as string[],
      orgRecord: null as typeof organizations.$inferSelect | null,
    };
  }

  const [orgRecord] = proc.organizationId
    ? await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, proc.organizationId))
        .limit(1)
    : [null];

  const myPartRows = await db
    .select()
    .from(processParticipants)
    .where(
      and(
        eq(processParticipants.processId, processId),
        eq(processParticipants.userId, dbUserId),
        eq(processParticipants.lifecycleStatus, 'ACTIVE'),
      ),
    );

  const myActiveAreas = myPartRows.map((p) => p.areaCode);

  let isOrgMember = false;
  let isEntityAdmin = false;
  let hasOrgOversightArea = false;

  if (proc.organizationId) {
    const access = await assertUserCanAccessOrg(dbUserId, proc.organizationId);
    isOrgMember = access.allowed;
    isEntityAdmin = access.isOrgAdmin;
    if (isOrgMember) {
      const mems = await db
        .select({ areaCode: organizationMemberships.areaCode })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, proc.organizationId),
            eq(organizationMemberships.userId, dbUserId),
            eq(organizationMemberships.isActive, true),
          ),
        );
      hasOrgOversightArea = mems.some(
        (m) => m.areaCode === 'MAXIMA_AUTORIDAD' || m.areaCode === 'AUDITORIA_INTERNA',
      );
    }
  }

  const isIndividualOwner = !proc.organizationId && proc.ownerUserId === dbUserId;
  const hasOversightRoleInProcess =
    myActiveAreas.includes('MAXIMA_AUTORIDAD') || myActiveAreas.includes('AUDITORIA_INTERNA');

  const allowed = isOrgMember || isIndividualOwner || myActiveAreas.length > 0;
  const canObserveAll = isEntityAdmin || hasOrgOversightArea || hasOversightRoleInProcess || isIndividualOwner;
  const canSubrogate = isEntityAdmin || (Boolean(proc.organizationId) && hasOrgOversightArea);

  return {
    proc,
    allowed,
    isEntityAdmin,
    canObserveAll,
    canSubrogate,
    myActiveAreas,
    orgRecord: orgRecord ?? null,
  };
}

// ============================================================================
// 1. GRAFO BIDIRECCIONAL DE ROLES + ENTREGAS CONTEXTUALES + INTEGRIDAD SHA-256
// ============================================================================

governanceRouter.get('/processes/:id/graph', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    await ensureContextMatrixSeeded();

    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const ctx = await resolveGovernanceContext(processId, dbUser.id);
    if (!ctx.proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!ctx.allowed) {
      res.status(403).json({ error: 'No tienes autorización para consultar este grafo de roles.' });
      return;
    }

    const matrix = await getEffectiveContextMatrix(ctx.proc.organizationId);
    const readableAreasSet = resolveReadableAreasForUser({
      myActiveAreas: ctx.myActiveAreas,
      canObserveAll: ctx.canObserveAll,
      matrix,
    });

    const [partRows, submissionRows, obsRows, subrogRows, orgMembers] = await Promise.all([
      db
        .select({
          participantId: processParticipants.id,
          userId: processParticipants.userId,
          fullName: users.fullName,
          email: users.email,
          cedula: users.cedula,
          sercopCertNumber: users.sercopCertNumber,
          areaCode: processParticipants.areaCode,
          processRole: processParticipants.processRole,
          hasVote: processParticipants.hasVote,
          lifecycleStatus: processParticipants.lifecycleStatus,
          assignedFromPortal: processParticipants.assignedFromPortal,
          subrogatedFromParticipantId: processParticipants.subrogatedFromParticipantId,
          assignedAt: processParticipants.assignedAt,
          endedAt: processParticipants.endedAt,
        })
        .from(processParticipants)
        .innerJoin(users, eq(processParticipants.userId, users.id))
        .where(eq(processParticipants.processId, processId))
        .orderBy(asc(processParticipants.assignedAt)),

      db
        .select({
          id: processRoleSubmissions.id,
          processId: processRoleSubmissions.processId,
          participantId: processRoleSubmissions.participantId,
          areaCode: processRoleSubmissions.areaCode,
          versionNumber: processRoleSubmissions.versionNumber,
          submissionType: processRoleSubmissions.submissionType,
          title: processRoleSubmissions.title,
          contentText: processRoleSubmissions.contentText,
          structuredDataJson: processRoleSubmissions.structuredDataJson,
          attachmentName: processRoleSubmissions.attachmentName,
          previousHash: processRoleSubmissions.previousHash,
          contentSha256: processRoleSubmissions.contentSha256,
          chainSha256: processRoleSubmissions.chainSha256,
          submittedByUserId: processRoleSubmissions.submittedByUserId,
          submittedByName: users.fullName,
          submittedByEmail: users.email,
          submittedByCedula: processRoleSubmissions.submittedByCedula,
          createdAt: processRoleSubmissions.createdAt,
        })
        .from(processRoleSubmissions)
        .innerJoin(users, eq(processRoleSubmissions.submittedByUserId, users.id))
        .where(eq(processRoleSubmissions.processId, processId))
        .orderBy(desc(processRoleSubmissions.createdAt)),

      db
        .select({
          id: processRoleObservations.id,
          processId: processRoleObservations.processId,
          targetSubmissionId: processRoleObservations.targetSubmissionId,
          targetAreaCode: processRoleObservations.targetAreaCode,
          authorUserId: processRoleObservations.authorUserId,
          authorName: users.fullName,
          authorEmail: users.email,
          authorRoleLabel: processRoleObservations.authorRoleLabel,
          severity: processRoleObservations.severity,
          observationText: processRoleObservations.observationText,
          legalCitation: processRoleObservations.legalCitation,
          createdAt: processRoleObservations.createdAt,
        })
        .from(processRoleObservations)
        .innerJoin(users, eq(processRoleObservations.authorUserId, users.id))
        .where(eq(processRoleObservations.processId, processId))
        .orderBy(desc(processRoleObservations.createdAt)),

      db
        .select()
        .from(processRoleSubrogations)
        .where(eq(processRoleSubrogations.processId, processId))
        .orderBy(desc(processRoleSubrogations.createdAt)),

      ctx.proc.organizationId
        ? db
            .select({
              userId: users.id,
              fullName: users.fullName,
              email: users.email,
              cedula: users.cedula,
              sercopCertNumber: users.sercopCertNumber,
            })
            .from(organizationMemberships)
            .innerJoin(users, eq(organizationMemberships.userId, users.id))
            .where(
              and(
                eq(organizationMemberships.organizationId, ctx.proc.organizationId),
                eq(organizationMemberships.isActive, true),
              ),
            )
        : Promise.resolve([]),
    ]);

    // Verificación criptográfica completa de toda la cadena del expediente
    const chainIntegrity = verifySubmissionChain(
      submissionRows.map((s) => ({
        id: s.id,
        processId: s.processId,
        areaCode: s.areaCode,
        versionNumber: s.versionNumber,
        submissionType: s.submissionType,
        title: s.title,
        contentText: s.contentText,
        structuredDataJson: s.structuredDataJson,
        attachmentName: s.attachmentName,
        submittedByUserId: s.submittedByUserId,
        previousHash: s.previousHash,
        contentSha256: s.contentSha256,
        chainSha256: s.chainSha256,
      })),
    );

    // Estadísticas por participante/área
    const subsByArea = new Map<
      string,
      { count: number; latestVersion: number; latestChainHash: string | null }
    >();
    for (const s of submissionRows) {
      const cur = subsByArea.get(s.areaCode) ?? {
        count: 0,
        latestVersion: 0,
        latestChainHash: null,
      };
      cur.count += 1;
      if (s.versionNumber > cur.latestVersion) {
        cur.latestVersion = s.versionNumber;
        cur.latestChainHash = s.chainSha256;
      }
      subsByArea.set(s.areaCode, cur);
    }

    // Construir nodos del grafo de roles
    const nodes = partRows.map((p) => {
      const stats = subsByArea.get(p.areaCode);
      const isActiveOwner = p.userId === dbUser.id && p.lifecycleStatus === 'ACTIVE';
      const canReadContext = readableAreasSet.has(p.areaCode);
      return {
        participantId: p.participantId,
        userId: p.userId,
        fullName: p.fullName || p.email,
        email: p.email,
        cedula: p.cedula,
        sercopCertNumber: p.sercopCertNumber,
        areaCode: p.areaCode,
        areaLabel: AREA_LABELS[p.areaCode] || p.areaCode,
        processRole: p.processRole,
        hasVote: p.hasVote,
        lifecycleStatus: p.lifecycleStatus,
        assignedFromPortal: p.assignedFromPortal,
        subrogatedFromParticipantId: p.subrogatedFromParticipantId,
        assignedAt: p.assignedAt.toISOString(),
        endedAt: p.endedAt ? p.endedAt.toISOString() : null,
        isCurrentUser: p.userId === dbUser.id,
        canWrite: isActiveOwner,
        canReadContext,
        submissionCount: stats?.count ?? 0,
        latestVersionNumber: stats?.latestVersion ?? 0,
        latestChainSha256: stats?.latestChainHash ?? null,
      };
    });

    // Aristas activas de lectura contextual entre roles presentes en el expediente
    const activeAreasInProcess = new Set(partRows.map((p) => p.areaCode));
    const contextEdges = matrix
      .filter(
        (r) =>
          r.canRead &&
          activeAreasInProcess.has(r.readerAreaCode as typeof areaCodeEnum.enumValues[number]) &&
          activeAreasInProcess.has(r.sourceAreaCode as typeof areaCodeEnum.enumValues[number]),
      )
      .map((r) => ({
        readerAreaCode: r.readerAreaCode,
        readerAreaLabel: r.readerAreaLabel,
        sourceAreaCode: r.sourceAreaCode,
        sourceAreaLabel: r.sourceAreaLabel,
        rationale: r.rationale,
      }));

    // Filtrado ESTRICTO en servidor: solo entregas de áreas autorizadas por la matriz contextual
    const visibleSubmissions = submissionRows
      .filter((s) => readableAreasSet.has(s.areaCode))
      .map((s) => ({
        id: s.id,
        processId: s.processId,
        participantId: s.participantId,
        areaCode: s.areaCode,
        areaLabel: AREA_LABELS[s.areaCode] || s.areaCode,
        versionNumber: s.versionNumber,
        submissionType: s.submissionType,
        title: s.title,
        contentText: s.contentText,
        structuredDataJson: s.structuredDataJson,
        attachmentName: s.attachmentName,
        previousHash: s.previousHash,
        contentSha256: s.contentSha256,
        chainSha256: s.chainSha256,
        submittedByUserId: s.submittedByUserId,
        submittedByName: s.submittedByName || s.submittedByEmail,
        submittedByEmail: s.submittedByEmail,
        submittedByCedula: s.submittedByCedula,
        createdAt: s.createdAt.toISOString(),
      }));

    const visibleObservations = obsRows
      .filter((o) => readableAreasSet.has(o.targetAreaCode))
      .map((o) => ({
        id: o.id,
        processId: o.processId,
        targetSubmissionId: o.targetSubmissionId,
        targetAreaCode: o.targetAreaCode,
        targetAreaLabel: AREA_LABELS[o.targetAreaCode] || o.targetAreaCode,
        authorUserId: o.authorUserId,
        authorName: o.authorName || o.authorEmail,
        authorEmail: o.authorEmail,
        authorRoleLabel: o.authorRoleLabel,
        severity: o.severity as 'INFO' | 'RECOMMENDATION' | 'LEGAL_ALERT',
        observationText: o.observationText,
        legalCitation: o.legalCitation,
        createdAt: o.createdAt.toISOString(),
      }));

    // Enriquecer subrogaciones con nombres de usuarios
    const partMap = new Map(partRows.map((p) => [p.participantId, p]));
    const executorIds = Array.from(new Set(subrogRows.map((s) => s.executedByUserId)));
    const executorRows =
      executorIds.length > 0
        ? await db
            .select({ id: users.id, fullName: users.fullName, email: users.email })
            .from(users)
            .where(inArray(users.id, executorIds))
        : [];
    const executorMap = new Map(executorRows.map((u) => [u.id, u.fullName || u.email]));

    const subrogations = subrogRows.map((sr) => {
      const outPart = partMap.get(sr.outgoingParticipantId);
      const inPart = partMap.get(sr.incomingParticipantId);
      return {
        id: sr.id,
        processId: sr.processId,
        areaCode: sr.areaCode,
        areaLabel: AREA_LABELS[sr.areaCode] || sr.areaCode,
        outgoingParticipantId: sr.outgoingParticipantId,
        outgoingUserName: outPart?.fullName || outPart?.email || 'Servidor saliente',
        incomingParticipantId: sr.incomingParticipantId,
        incomingUserName: inPart?.fullName || inPart?.email || 'Servidor entrante',
        reasonCode: sr.reasonCode,
        reasonLabel: SUBROGATION_REASON_LABELS[sr.reasonCode] || sr.reasonCode,
        administrativeActRef: sr.administrativeActRef,
        justification: sr.justification,
        handoverHash: sr.handoverHash,
        executedByName: executorMap.get(sr.executedByUserId) || 'Administrador',
        createdAt: sr.createdAt.toISOString(),
      };
    });

    // Usuarios disponibles para subrogación
    const availMap = new Map<
      number,
      {
        userId: number;
        fullName: string;
        email: string;
        cedula: string | null;
        sercopCertNumber: string | null;
      }
    >();
    for (const m of orgMembers) {
      if (!availMap.has(m.userId)) {
        availMap.set(m.userId, {
          userId: m.userId,
          fullName: m.fullName || m.email,
          email: m.email,
          cedula: m.cedula,
          sercopCertNumber: m.sercopCertNumber,
        });
      }
    }

    res.json({
      processId: ctx.proc.id,
      processCode: ctx.proc.code,
      entityRuc: ctx.proc.entityRuc,
      originMode: ctx.proc.originMode,
      nonInterferenceLegalBasis: NON_INTERFERENCE_LEGAL_BASIS,
      callerPermissions: {
        myActiveAreas: ctx.myActiveAreas,
        readableAreas: Array.from(readableAreasSet),
        canObserveAll: ctx.canObserveAll,
        canSubrogate: ctx.canSubrogate,
        isEntityAdmin: ctx.isEntityAdmin,
      },
      chainIntegrity,
      nodes,
      contextEdges,
      submissions: visibleSubmissions,
      observations: visibleObservations,
      subrogations,
      availableUsers: Array.from(availMap.values()),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/governance/processes/:id/graph:', error);
    res.status(500).json({ error: 'No se pudo cargar el grafo de roles del expediente.' });
  }
});

// ============================================================================
// 2. AUTO-ASIGNACIÓN DE ROL DESDE PORTAL FUNCIONARIOS (CON VERIFICACIÓN SoD)
// ============================================================================

const claimRoleSchema = z.object({
  areaCode: z.enum(areaCodeEnum.enumValues),
  processRole: z.string().trim().min(3).max(120),
  sodExceptionApproved: z.boolean().default(false),
  sodExceptionJustification: z.string().trim().max(800).optional(),
});

governanceRouter.post('/processes/:id/claim-role', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = claimRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos inválidos para registrar tu rol.',
      });
      return;
    }

    const ctx = await resolveGovernanceContext(processId, dbUser.id);
    if (!ctx.proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!ctx.allowed) {
      res.status(403).json({
        error:
          'Solo puedes registrar tu rol en expedientes donde ya participas o perteneces a la entidad.',
      });
      return;
    }

    const { areaCode, processRole, sodExceptionApproved, sodExceptionJustification } = parsed.data;

    // Verificar que el área no tenga ya otro titular activo diferente (evita suplantación)
    const activeInArea = await db
      .select()
      .from(processParticipants)
      .where(
        and(
          eq(processParticipants.processId, processId),
          eq(processParticipants.areaCode, areaCode),
          eq(processParticipants.lifecycleStatus, 'ACTIVE'),
        ),
      );

    if (activeInArea.some((p) => p.userId !== dbUser.id)) {
      res.status(409).json({
        error: `El rol ${AREA_LABELS[areaCode] || areaCode} ya tiene un titular activo asignado en este expediente. Para reemplazarlo se requiere una Subrogación Motivada por la Entidad.`,
      });
      return;
    }

    if (activeInArea.some((p) => p.userId === dbUser.id)) {
      res.status(409).json({ error: 'Ya eres titular activo de este rol en el expediente.' });
      return;
    }

    const allActiveParticipants = await db
      .select({
        userId: processParticipants.userId,
        areaCode: processParticipants.areaCode,
        processRole: processParticipants.processRole,
      })
      .from(processParticipants)
      .where(
        and(
          eq(processParticipants.processId, processId),
          eq(processParticipants.lifecycleStatus, 'ACTIVE'),
        ),
      );

    const sodEval = evaluateParticipantAssignment({
      entitySizeMode: ctx.orgRecord?.entitySizeMode ?? 'SMALL_ENTITY_LT3',
      budgetUsd: Number(ctx.proc.budgetUsd),
      targetUserId: dbUser.id,
      targetAreaCode: areaCode,
      targetProcessRole: processRole,
      existingParticipants: allActiveParticipants,
      sodExceptionApproved,
      sodExceptionJustification: sodExceptionJustification ?? null,
      targetUserSercopCertNumber: dbUser.sercopCertNumber,
      targetUserSercopCertExpiresAt: dbUser.sercopCertExpiresAt,
    });

    if (!sodEval.allowed) {
      res.status(409).json({
        error: sodEval.blockingReason || 'Incompatibilidad de Segregación de Funciones (NCI 401-01).',
        sod: sodEval,
      });
      return;
    }

    const [created] = await db
      .insert(processParticipants)
      .values({
        processId,
        userId: dbUser.id,
        areaCode,
        processRole,
        hasVote: sodEval.effectiveHasVote,
        sodExceptionApproved: sodEval.exceptionApplied,
        sodExceptionJustification: sodEval.exceptionApplied
          ? (sodExceptionJustification ?? null)
          : null,
        lifecycleStatus: 'ACTIVE',
        assignedFromPortal: ctx.proc.organizationId ? 'ENTITY_CONSOLE' : 'INDIVIDUAL_SELF_CLAIM',
      })
      .onConflictDoUpdate({
        target: [
          processParticipants.processId,
          processParticipants.userId,
          processParticipants.areaCode,
        ],
        set: {
          processRole,
          lifecycleStatus: 'ACTIVE',
          endedAt: null,
        },
      })
      .returning();

    await recordAuditEvent({
      organizationId: ctx.proc.organizationId,
      processId,
      actorUserId: dbUser.id,
      actorAreaCode: areaCode,
      action: 'ROLE_NODE_CLAIMED_BIDIRECTIONAL',
      entityType: 'process_participant',
      entityId: String(created.id),
      details: {
        areaCode,
        processRole,
        assignedFromPortal: created.assignedFromPortal,
        hasVote: created.hasVote,
      },
    });

    res.status(201).json({ participant: created, sod: sodEval });
  } catch (error: unknown) {
    console.error('Error en POST /api/governance/processes/:id/claim-role:', error);
    res.status(500).json({ error: 'No se pudo registrar el rol en el grafo del expediente.' });
  }
});

// ============================================================================
// 3. NO INJERENCIA: ENTREGA APPEND-ONLY VERSIONADA CON CADENA SHA-256
// ============================================================================

const createSubmissionSchema = z.object({
  areaCode: z.enum(areaCodeEnum.enumValues),
  submissionType: z.string().trim().min(3).max(80),
  title: z.string().trim().min(4).max(180),
  contentText: z.string().trim().min(10).max(20000),
  structuredDataJson: z.record(z.string(), z.unknown()).optional(),
  attachmentName: z.string().trim().max(180).nullable().optional(),
});

governanceRouter.post('/processes/:id/submissions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = createSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Revisa los campos de la entrega del rol.',
      });
      return;
    }

    const ctx = await resolveGovernanceContext(processId, dbUser.id);
    if (!ctx.proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!ctx.allowed) {
      res.status(403).json({ error: 'No tienes acceso a este expediente.' });
      return;
    }

    const { areaCode, submissionType, title, contentText, structuredDataJson, attachmentName } =
      parsed.data;

    // GUARDIA DURA DE NO INJERENCIA:
    // Ni siquiera el Administrador de Entidad ni la Máxima Autoridad pueden escribir/alterar
    // entregas de un rol cuyo titular activo es otro servidor (Art. 99 LOSNCP / Art. 40 LOCGE / NCI 401-01).
    const [activeOwnership] = await db
      .select()
      .from(processParticipants)
      .where(
        and(
          eq(processParticipants.processId, processId),
          eq(processParticipants.userId, dbUser.id),
          eq(processParticipants.areaCode, areaCode),
          eq(processParticipants.lifecycleStatus, 'ACTIVE'),
        ),
      )
      .limit(1);

    if (!activeOwnership) {
      await recordAuditEvent({
        organizationId: ctx.proc.organizationId,
        processId,
        actorUserId: dbUser.id,
        action: 'NON_INTERFERENCE_WRITE_BLOCKED',
        entityType: 'process_role_submission',
        entityId: `${processId}:${areaCode}`,
        details: {
          attemptedAreaCode: areaCode,
          isEntityAdmin: ctx.isEntityAdmin,
          legalBasis: NON_INTERFERENCE_LEGAL_BASIS,
        },
      });

      res.status(403).json({
        code: 'NON_INTERFERENCE_BLOCKED',
        error: `Bloqueo por Principio de No Injerencia: únicamente el titular activo de ${AREA_LABELS[areaCode] || areaCode} puede cargar o versionar entregas en este rol. Para intervenir sin alterar su responsabilidad individual, emite una Observación Trazable o ejecuta una Subrogación Motivada.`,
        legalBasis: NON_INTERFERENCE_LEGAL_BASIS,
      });
      return;
    }

    // Inserción append-only versionada y encadenada SHA-256 dentro de transacción ACID
    const created = await db.transaction(async (tx) => {
      const [latest] = await tx
        .select()
        .from(processRoleSubmissions)
        .where(
          and(
            eq(processRoleSubmissions.processId, processId),
            eq(processRoleSubmissions.areaCode, areaCode),
          ),
        )
        .orderBy(desc(processRoleSubmissions.versionNumber))
        .limit(1);

      const nextVersion = (latest?.versionNumber ?? 0) + 1;
      const previousHash = latest?.chainSha256 ?? 'GENESIS';
      const cleanStructured = structuredDataJson ?? {};
      const cleanAttachment = attachmentName?.trim() || null;

      const hashes = computeSubmissionHashes({
        processId,
        areaCode,
        versionNumber: nextVersion,
        submissionType,
        title,
        contentText,
        structuredDataJson: cleanStructured,
        attachmentName: cleanAttachment,
        submittedByUserId: dbUser.id,
        previousHash,
      });

      const [inserted] = await tx
        .insert(processRoleSubmissions)
        .values({
          processId,
          participantId: activeOwnership.id,
          areaCode,
          versionNumber: nextVersion,
          submissionType,
          title,
          contentText,
          structuredDataJson: cleanStructured,
          attachmentName: cleanAttachment,
          previousSubmissionId: latest?.id ?? null,
          previousHash,
          contentSha256: hashes.contentSha256,
          chainSha256: hashes.chainSha256,
          submittedByUserId: dbUser.id,
          submittedByCedula: dbUser.cedula ?? null,
        })
        .returning();

      return inserted;
    });

    await recordAuditEvent({
      organizationId: ctx.proc.organizationId,
      processId,
      actorUserId: dbUser.id,
      actorAreaCode: areaCode,
      action: 'ROLE_SUBMISSION_APPENDED_SHA256',
      entityType: 'process_role_submission',
      entityId: String(created.id),
      details: {
        areaCode,
        versionNumber: created.versionNumber,
        submissionType: created.submissionType,
        contentSha256: created.contentSha256,
        chainSha256: created.chainSha256,
        previousHash: created.previousHash,
      },
    });

    res.status(201).json({ submission: created });
  } catch (error: unknown) {
    console.error('Error en POST /api/governance/processes/:id/submissions:', error);
    res.status(500).json({ error: 'No se pudo registrar la entrega versionada del rol.' });
  }
});

governanceRouter.get('/processes/:id/verify-chain', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const ctx = await resolveGovernanceContext(processId, dbUser.id);
    if (!ctx.proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!ctx.allowed) {
      res.status(403).json({ error: 'No tienes permiso para verificar la cadena de este expediente.' });
      return;
    }

    const rows = await db
      .select()
      .from(processRoleSubmissions)
      .where(eq(processRoleSubmissions.processId, processId))
      .orderBy(asc(processRoleSubmissions.versionNumber));

    const summary = verifySubmissionChain(
      rows.map((r) => ({
        id: r.id,
        processId: r.processId,
        areaCode: r.areaCode,
        versionNumber: r.versionNumber,
        submissionType: r.submissionType,
        title: r.title,
        contentText: r.contentText,
        structuredDataJson: r.structuredDataJson,
        attachmentName: r.attachmentName,
        submittedByUserId: r.submittedByUserId,
        previousHash: r.previousHash,
        contentSha256: r.contentSha256,
        chainSha256: r.chainSha256,
      })),
    );

    res.json({
      processId,
      processCode: ctx.proc.code,
      legalBasis: NON_INTERFERENCE_LEGAL_BASIS,
      verification: summary,
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/governance/processes/:id/verify-chain:', error);
    res.status(500).json({ error: 'No se pudo verificar la cadena criptográfica SHA-256.' });
  }
});

// ============================================================================
// 4. OBSERVACIÓN TRAZABLE NO INVASIVA (ENTIDAD / ROLES CON LECTURA CONTEXTUAL)
// ============================================================================

const createObservationSchema = z.object({
  targetSubmissionId: z.number().int().positive(),
  severity: z.enum(['INFO', 'RECOMMENDATION', 'LEGAL_ALERT']).default('RECOMMENDATION'),
  observationText: z.string().trim().min(10).max(4000),
  legalCitation: z.string().trim().max(240).nullable().optional(),
});

governanceRouter.post('/processes/:id/observations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = createObservationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Ingresa una observación trazable válida.',
      });
      return;
    }

    const ctx = await resolveGovernanceContext(processId, dbUser.id);
    if (!ctx.proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!ctx.allowed) {
      res.status(403).json({ error: 'No tienes permiso para observar este expediente.' });
      return;
    }

    const [targetSub] = await db
      .select()
      .from(processRoleSubmissions)
      .where(
        and(
          eq(processRoleSubmissions.id, parsed.data.targetSubmissionId),
          eq(processRoleSubmissions.processId, processId),
        ),
      )
      .limit(1);

    if (!targetSub) {
      res.status(404).json({ error: 'La versión del documento observada no existe en este expediente.' });
      return;
    }

    const matrix = await getEffectiveContextMatrix(ctx.proc.organizationId);
    const readableSet = resolveReadableAreasForUser({
      myActiveAreas: ctx.myActiveAreas,
      canObserveAll: ctx.canObserveAll,
      matrix,
    });

    if (!readableSet.has(targetSub.areaCode)) {
      res.status(403).json({
        error: 'Tu rol actual no tiene lectura contextual sobre esta entrega.',
      });
      return;
    }

    const authorRoleLabel = ctx.isEntityAdmin
      ? 'Supervisión Institucional (Solo Observación)'
      : ctx.myActiveAreas.length > 0
        ? ctx.myActiveAreas.map((a) => AREA_LABELS[a] || a).join(' / ')
        : 'Participante autorizado';

    const [created] = await db
      .insert(processRoleObservations)
      .values({
        processId,
        targetSubmissionId: targetSub.id,
        targetAreaCode: targetSub.areaCode,
        authorUserId: dbUser.id,
        authorRoleLabel,
        severity: parsed.data.severity,
        observationText: parsed.data.observationText,
        legalCitation: parsed.data.legalCitation?.trim() || null,
      })
      .returning();

    await recordAuditEvent({
      organizationId: ctx.proc.organizationId,
      processId,
      actorUserId: dbUser.id,
      action: 'ROLE_OBSERVATION_RECORDED',
      entityType: 'process_role_observation',
      entityId: String(created.id),
      details: {
        targetSubmissionId: targetSub.id,
        targetAreaCode: targetSub.areaCode,
        severity: created.severity,
        authorRoleLabel,
      },
    });

    res.status(201).json({ observation: created });
  } catch (error: unknown) {
    console.error('Error en POST /api/governance/processes/:id/observations:', error);
    res.status(500).json({ error: 'No se pudo registrar la observación trazable.' });
  }
});

// ============================================================================
// 5. SUBROGACIÓN MOTIVADA DE ROL (SIN BORRAR NI ALTERAR AUTORÍA ANTERIOR)
// ============================================================================

const createSubrogationSchema = z.object({
  outgoingParticipantId: z.number().int().positive(),
  incomingUserId: z.number().int().positive(),
  reasonCode: z.enum(subrogationReasonEnum.enumValues),
  administrativeActRef: z.string().trim().min(4).max(160),
  justification: z.string().trim().min(20).max(2000),
  sodExceptionApproved: z.boolean().default(false),
  sodExceptionJustification: z.string().trim().max(800).optional(),
});

governanceRouter.post('/processes/:id/subrogations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = createSubrogationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Completa los campos obligatorios de subrogación.',
      });
      return;
    }

    const ctx = await resolveGovernanceContext(processId, dbUser.id);
    if (!ctx.proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!ctx.canSubrogate || !ctx.proc.organizationId) {
      res.status(403).json({
        error:
          'Solo el Administrador Central o la Máxima Autoridad de la Entidad Pública puede ejecutar una Subrogación Motivada.',
      });
      return;
    }

    const input = parsed.data;

    const [outgoing] = await db
      .select()
      .from(processParticipants)
      .where(
        and(
          eq(processParticipants.id, input.outgoingParticipantId),
          eq(processParticipants.processId, processId),
          eq(processParticipants.lifecycleStatus, 'ACTIVE'),
        ),
      )
      .limit(1);

    if (!outgoing) {
      res.status(404).json({
        error: 'El titular saliente seleccionado ya no se encuentra activo en este rol.',
      });
      return;
    }

    if (outgoing.userId === input.incomingUserId) {
      res.status(400).json({
        error: 'El servidor entrante debe ser diferente al titular saliente.',
      });
      return;
    }

    const [incomingUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, input.incomingUserId))
      .limit(1);

    if (!incomingUser) {
      res.status(404).json({ error: 'El servidor entrante seleccionado no existe.' });
      return;
    }

    // Verificar que el entrante pertenezca a la entidad
    const incomingAccess = await assertUserCanAccessOrg(incomingUser.id, ctx.proc.organizationId);
    if (!incomingAccess.allowed) {
      res.status(403).json({
        error: 'El servidor entrante debe pertenecer activamente a esta Entidad Pública.',
      });
      return;
    }

    // Validar Segregación de Funciones (NCI 401-01) para el servidor entrante
    const activeOthers = await db
      .select({
        userId: processParticipants.userId,
        areaCode: processParticipants.areaCode,
        processRole: processParticipants.processRole,
      })
      .from(processParticipants)
      .where(
        and(
          eq(processParticipants.processId, processId),
          eq(processParticipants.lifecycleStatus, 'ACTIVE'),
          ne(processParticipants.id, outgoing.id),
        ),
      );

    const sodEval = evaluateParticipantAssignment({
      entitySizeMode: ctx.orgRecord?.entitySizeMode ?? 'STRICT_CORPORATE',
      budgetUsd: Number(ctx.proc.budgetUsd),
      targetUserId: incomingUser.id,
      targetAreaCode: outgoing.areaCode,
      targetProcessRole: outgoing.processRole,
      existingParticipants: activeOthers,
      sodExceptionApproved: input.sodExceptionApproved,
      sodExceptionJustification: input.sodExceptionJustification ?? null,
      targetUserSercopCertNumber: incomingUser.sercopCertNumber,
      targetUserSercopCertExpiresAt: incomingUser.sercopCertExpiresAt,
    });

    if (!sodEval.allowed) {
      res.status(409).json({
        error:
          sodEval.blockingReason ||
          'El servidor entrante presenta una incompatibilidad SoD (NCI 401-01) en este expediente.',
        sod: sodEval,
      });
      return;
    }

    const now = new Date();
    const handoverHash = computeHandoverHash({
      processId,
      areaCode: outgoing.areaCode,
      outgoingUserId: outgoing.userId,
      incomingUserId: incomingUser.id,
      reasonCode: input.reasonCode,
      administrativeActRef: input.administrativeActRef,
      justification: input.justification,
      executedByUserId: dbUser.id,
      executedAtIso: now.toISOString(),
    });

    const result = await db.transaction(async (tx) => {
      // 1. Cerrar titularidad saliente conservando su historial y SHA-256 congelados
      await tx
        .update(processParticipants)
        .set({
          lifecycleStatus:
            input.reasonCode === 'EXCUSA_CONFLICTO_INTERES' ? 'EXCUSED' : 'SUBROGATED',
          endedAt: now,
          excuseObjectionReason:
            input.reasonCode === 'EXCUSA_CONFLICTO_INTERES' ? input.justification : outgoing.excuseObjectionReason,
        })
        .where(eq(processParticipants.id, outgoing.id));

      // 2. Activar titularidad entrante enlazada al saliente
      const [incomingPart] = await tx
        .insert(processParticipants)
        .values({
          processId,
          userId: incomingUser.id,
          areaCode: outgoing.areaCode,
          processRole: `${outgoing.processRole} (Subrogante)`,
          hasVote: sodEval.effectiveHasVote,
          sodExceptionApproved: sodEval.exceptionApplied,
          sodExceptionJustification: sodEval.exceptionApplied
            ? (input.sodExceptionJustification ?? null)
            : null,
          lifecycleStatus: 'ACTIVE',
          assignedFromPortal: 'ENTITY_CONSOLE',
          subrogatedFromParticipantId: outgoing.id,
          assignedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            processParticipants.processId,
            processParticipants.userId,
            processParticipants.areaCode,
          ],
          set: {
            processRole: `${outgoing.processRole} (Subrogante)`,
            hasVote: sodEval.effectiveHasVote,
            lifecycleStatus: 'ACTIVE',
            subrogatedFromParticipantId: outgoing.id,
            endedAt: null,
          },
        })
        .returning();

      // 3. Registrar acta de subrogación inmutable
      const [subrog] = await tx
        .insert(processRoleSubrogations)
        .values({
          processId,
          areaCode: outgoing.areaCode,
          outgoingParticipantId: outgoing.id,
          incomingParticipantId: incomingPart.id,
          reasonCode: input.reasonCode,
          administrativeActRef: input.administrativeActRef,
          justification: input.justification,
          handoverHash,
          executedByUserId: dbUser.id,
        })
        .returning();

      return { incomingPart, subrog };
    });

    await recordAuditEvent({
      organizationId: ctx.proc.organizationId,
      processId,
      actorUserId: dbUser.id,
      actorAreaCode: outgoing.areaCode,
      action: 'ROLE_SUBROGATION_EXECUTED',
      entityType: 'process_role_subrogation',
      entityId: String(result.subrog.id),
      details: {
        areaCode: outgoing.areaCode,
        outgoingParticipantId: outgoing.id,
        incomingParticipantId: result.incomingPart.id,
        reasonCode: input.reasonCode,
        administrativeActRef: input.administrativeActRef,
        handoverHash,
      },
    });

    res.status(201).json({
      subrogation: result.subrog,
      incomingParticipant: result.incomingPart,
      sod: sodEval,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/governance/processes/:id/subrogations:', error);
    res.status(500).json({ error: 'No se pudo ejecutar la subrogación motivada del rol.' });
  }
});

// ============================================================================
// 6. MATRIZ DE LECTURA CONTEXTUAL (CONSULTA Y PARAMETRIZACIÓN MULTI-TENANT)
// ============================================================================

governanceRouter.get('/context-matrix', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const orgId = parsePositiveInt(req.query['orgId']);

    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la matriz de esta organización.' });
        return;
      }
    }

    const rules = await getEffectiveContextMatrix(orgId);
    res.json({ organizationId: orgId, rules });
  } catch (error: unknown) {
    console.error('Error en GET /api/governance/context-matrix:', error);
    res.status(500).json({ error: 'No se pudo consultar la matriz de lectura contextual.' });
  }
});

const updateMatrixRuleSchema = z.object({
  readerAreaCode: z.enum(areaCodeEnum.enumValues),
  sourceAreaCode: z.enum(areaCodeEnum.enumValues),
  canRead: z.boolean(),
  rationale: z.string().trim().min(5).max(300),
});

governanceRouter.put('/context-matrix/:orgId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const orgId = parsePositiveInt(req.params['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'ID de organización inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({
        error: 'Solo un Administrador Central puede personalizar la matriz de lectura contextual.',
      });
      return;
    }

    const parsed = updateMatrixRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Regla de matriz contextual inválida.',
      });
      return;
    }

    const { readerAreaCode, sourceAreaCode, canRead, rationale } = parsed.data;
    if (readerAreaCode === sourceAreaCode) {
      res.status(400).json({ error: 'Cada rol siempre tiene lectura sobre sus propias entregas.' });
      return;
    }

    // Protección: Auditoría Interna nunca pierde lectura (LOCGE Art. 14)
    if (readerAreaCode === 'AUDITORIA_INTERNA' && !canRead) {
      res.status(409).json({
        error:
          'Bloqueo legal (LOCGE Art. 14): no se puede restringir el acceso de lectura posterior a Auditoría Interna.',
      });
      return;
    }

    const [saved] = await db
      .insert(roleContextReadMatrix)
      .values({
        organizationId: orgId,
        readerAreaCode,
        sourceAreaCode,
        canRead,
        rationale,
        updatedByUserId: dbUser.id,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          roleContextReadMatrix.organizationId,
          roleContextReadMatrix.readerAreaCode,
          roleContextReadMatrix.sourceAreaCode,
        ],
        set: {
          canRead,
          rationale,
          updatedByUserId: dbUser.id,
          updatedAt: new Date(),
        },
      })
      .returning();

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: dbUser.id,
      action: 'CONTEXT_READ_MATRIX_UPDATED',
      entityType: 'role_context_read_matrix',
      entityId: String(saved.id),
      details: { readerAreaCode, sourceAreaCode, canRead, rationale },
    });

    const rules = await getEffectiveContextMatrix(orgId);
    res.json({ saved, rules });
  } catch (error: unknown) {
    console.error('Error en PUT /api/governance/context-matrix/:orgId:', error);
    res.status(500).json({ error: 'No se pudo actualizar la matriz de lectura contextual.' });
  }
});

// ============================================================================
// 7. CONSOLIDACIÓN FEDERADA CON CONSENTIMIENTO EXPLÍCITO LOPDP
// ============================================================================

/**
 * Descubrimiento seguro por RUC (solo metadatos mínimos de expedientes INSTITUTIONAL_WORK
 * aún sin organización vinculada; NUNCA expone PERSONAL_DRAFT ni contenido privado).
 */
governanceRouter.get('/federation/discover/:orgId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const orgId = parsePositiveInt(req.params['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'ID de entidad inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({
        error:
          'Solo el Administrador Central de la Entidad Pública puede descubrir expedientes elegibles para consolidación.',
      });
      return;
    }

    const [org] = await db
      .select()
      .from(organizations)
      .where(and(eq(organizations.id, orgId), eq(organizations.type, 'ENTITY')))
      .limit(1);

    if (!org) {
      res.status(404).json({ error: 'Entidad Pública no encontrada.' });
      return;
    }

    // Solo expedientes creados en modo individual (organizationId IS NULL),
    // marcados explícitamente como INSTITUTIONAL_WORK, y cuyo entityRuc coincide con el RUC verificado de la entidad.
    const candidates = await db
      .select({
        processId: processes.id,
        code: processes.code,
        soceCode: processes.soceCode,
        title: processes.title,
        procedureType: processes.procedureType,
        cpcCode: processes.cpcCode,
        budgetUsd: processes.budgetUsd,
        fiscalYear: processes.fiscalYear,
        entityRuc: processes.entityRuc,
        entityName: processes.entityName,
        ownerUserId: processes.ownerUserId,
        ownerName: users.fullName,
        ownerEmail: users.email,
        createdAt: processes.createdAt,
      })
      .from(processes)
      .innerJoin(users, eq(processes.ownerUserId, users.id))
      .where(
        and(
          isNull(processes.organizationId),
          eq(processes.entityRuc, org.ruc),
          eq(processes.workScope, 'INSTITUTIONAL_WORK'),
        ),
      )
      .orderBy(desc(processes.createdAt))
      .limit(50);

    const procIds = candidates.map((c) => c.processId);

    const [parts, subs, existingReqs] =
      procIds.length > 0
        ? await Promise.all([
            db
              .select({
                processId: processParticipants.processId,
                areaCode: processParticipants.areaCode,
              })
              .from(processParticipants)
              .where(inArray(processParticipants.processId, procIds)),
            db
              .select({
                processId: processRoleSubmissions.processId,
              })
              .from(processRoleSubmissions)
              .where(inArray(processRoleSubmissions.processId, procIds)),
            db
              .select()
              .from(federationConsolidationRequests)
              .where(
                and(
                  eq(federationConsolidationRequests.organizationId, org.id),
                  inArray(federationConsolidationRequests.processId, procIds),
                ),
              )
              .orderBy(desc(federationConsolidationRequests.createdAt)),
          ])
        : [[], [], []];

    const areasByProc = new Map<number, string[]>();
    for (const p of parts) {
      const list = areasByProc.get(p.processId) ?? [];
      if (!list.includes(p.areaCode)) list.push(p.areaCode);
      areasByProc.set(p.processId, list);
    }

    const subCountByProc = new Map<number, number>();
    for (const s of subs) {
      subCountByProc.set(s.processId, (subCountByProc.get(s.processId) ?? 0) + 1);
    }

    const latestReqByProc = new Map<number, typeof federationConsolidationRequests.$inferSelect>();
    for (const r of existingReqs) {
      if (!latestReqByProc.has(r.processId)) {
        latestReqByProc.set(r.processId, r);
      }
    }

    const discoverable = candidates
      .filter((c) => c.ownerUserId !== null && c.entityRuc !== null)
      .map((c) => ({
        processId: c.processId,
        code: c.code,
        soceCode: c.soceCode,
        title: c.title,
        procedureType: c.procedureType,
        cpcCode: c.cpcCode,
        budgetUsd: Number(c.budgetUsd),
        fiscalYear: c.fiscalYear,
        entityRuc: c.entityRuc!,
        entityName: c.entityName,
        ownerUserId: c.ownerUserId!,
        ownerName: c.ownerName || 'Funcionario',
        ownerEmailMasked: maskEmail(c.ownerEmail),
        participantAreas: (areasByProc.get(c.processId) ?? []).map((a) => AREA_LABELS[a] || a),
        submissionCount: subCountByProc.get(c.processId) ?? 0,
        existingRequestStatus: latestReqByProc.get(c.processId)?.status ?? null,
        createdAt: c.createdAt.toISOString(),
      }));

    // Historial de solicitudes emitidas por la entidad
    const orgRequests = await db
      .select({
        id: federationConsolidationRequests.id,
        processId: federationConsolidationRequests.processId,
        processCode: processes.code,
        processTitle: processes.title,
        soceCode: processes.soceCode,
        entityRuc: federationConsolidationRequests.entityRuc,
        organizationId: federationConsolidationRequests.organizationId,
        targetUserId: federationConsolidationRequests.targetUserId,
        targetUserName: users.fullName,
        targetUserEmail: users.email,
        administrativeActRef: federationConsolidationRequests.administrativeActRef,
        requestMessage: federationConsolidationRequests.requestMessage,
        status: federationConsolidationRequests.status,
        decisionNote: federationConsolidationRequests.decisionNote,
        consentReceiptHash: federationConsolidationRequests.consentReceiptHash,
        respondedAt: federationConsolidationRequests.respondedAt,
        createdAt: federationConsolidationRequests.createdAt,
      })
      .from(federationConsolidationRequests)
      .innerJoin(processes, eq(federationConsolidationRequests.processId, processes.id))
      .innerJoin(users, eq(federationConsolidationRequests.targetUserId, users.id))
      .where(eq(federationConsolidationRequests.organizationId, org.id))
      .orderBy(desc(federationConsolidationRequests.createdAt))
      .limit(50);

    res.json({
      organization: { id: org.id, name: org.name, ruc: org.ruc },
      lopdpLegalBasis: LOPDP_CONSENT_LEGAL_BASIS,
      discoverable,
      sentRequests: orgRequests.map((r) => ({
        ...r,
        organizationName: org.name,
        organizationRuc: org.ruc,
        requestedByName: dbUser.fullName || dbUser.email,
        lopdpLegalBasis: LOPDP_CONSENT_LEGAL_BASIS,
        respondedAt: r.respondedAt ? r.respondedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/governance/federation/discover/:orgId:', error);
    res.status(500).json({ error: 'No se pudo consultar los expedientes elegibles para consolidación.' });
  }
});

const createFederationRequestSchema = z.object({
  organizationId: z.number().int().positive(),
  processId: z.number().int().positive(),
  administrativeActRef: z.string().trim().min(4).max(160),
  requestMessage: z.string().trim().min(15).max(1500),
});

governanceRouter.post('/federation/requests', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = createFederationRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Completa la solicitud de consolidación.',
      });
      return;
    }

    const { organizationId, processId, administrativeActRef, requestMessage } = parsed.data;

    const access = await assertUserCanAccessOrg(dbUser.id, organizationId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({
        error: 'Solo un Administrador Central de la Entidad puede emitir solicitudes de consolidación.',
      });
      return;
    }

    const [org] = await db
      .select()
      .from(organizations)
      .where(and(eq(organizations.id, organizationId), eq(organizations.type, 'ENTITY')))
      .limit(1);

    if (!org) {
      res.status(404).json({ error: 'Entidad Pública no encontrada.' });
      return;
    }

    const [proc] = await db
      .select()
      .from(processes)
      .where(eq(processes.id, processId))
      .limit(1);

    if (!proc || proc.organizationId !== null || proc.workScope !== 'INSTITUTIONAL_WORK' || proc.entityRuc !== org.ruc || !proc.ownerUserId) {
      res.status(400).json({
        error:
          'El expediente no es elegible para consolidación (debe corresponder al mismo RUC institucional, no estar consolidado y no ser un borrador personal).',
      });
      return;
    }

    const [existingPending] = await db
      .select()
      .from(federationConsolidationRequests)
      .where(
        and(
          eq(federationConsolidationRequests.processId, processId),
          eq(federationConsolidationRequests.organizationId, organizationId),
          eq(federationConsolidationRequests.status, 'PENDING_CONSENT'),
        ),
      )
      .limit(1);

    if (existingPending) {
      res.status(409).json({
        error: 'Ya existe una solicitud de consolidación pendiente de consentimiento LOPDP para este expediente.',
      });
      return;
    }

    const [created] = await db
      .insert(federationConsolidationRequests)
      .values({
        processId: proc.id,
        organizationId: org.id,
        entityRuc: org.ruc,
        targetUserId: proc.ownerUserId,
        requestedByUserId: dbUser.id,
        administrativeActRef,
        requestMessage,
        status: 'PENDING_CONSENT',
      })
      .returning();

    await recordAuditEvent({
      organizationId: org.id,
      processId: proc.id,
      actorUserId: dbUser.id,
      action: 'FEDERATION_CONSOLIDATION_REQUESTED',
      entityType: 'federation_consolidation_request',
      entityId: String(created.id),
      details: {
        entityRuc: org.ruc,
        targetUserId: proc.ownerUserId,
        administrativeActRef,
      },
    });

    res.status(201).json({ request: created });
  } catch (error: unknown) {
    console.error('Error en POST /api/governance/federation/requests:', error);
    res.status(500).json({ error: 'No se pudo enviar la solicitud de consolidación LOPDP.' });
  }
});

/**
 * Bandeja del Funcionario: consulta solicitudes de consolidación LOPDP recibidas.
 */
governanceRouter.get('/federation/my-requests', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const rows = await db
      .select({
        id: federationConsolidationRequests.id,
        processId: federationConsolidationRequests.processId,
        processCode: processes.code,
        processTitle: processes.title,
        soceCode: processes.soceCode,
        entityRuc: federationConsolidationRequests.entityRuc,
        organizationId: federationConsolidationRequests.organizationId,
        organizationName: organizations.name,
        organizationRuc: organizations.ruc,
        targetUserId: federationConsolidationRequests.targetUserId,
        requestedByUserId: federationConsolidationRequests.requestedByUserId,
        administrativeActRef: federationConsolidationRequests.administrativeActRef,
        requestMessage: federationConsolidationRequests.requestMessage,
        status: federationConsolidationRequests.status,
        decisionNote: federationConsolidationRequests.decisionNote,
        consentReceiptHash: federationConsolidationRequests.consentReceiptHash,
        respondedAt: federationConsolidationRequests.respondedAt,
        createdAt: federationConsolidationRequests.createdAt,
      })
      .from(federationConsolidationRequests)
      .innerJoin(processes, eq(federationConsolidationRequests.processId, processes.id))
      .innerJoin(organizations, eq(federationConsolidationRequests.organizationId, organizations.id))
      .where(eq(federationConsolidationRequests.targetUserId, dbUser.id))
      .orderBy(desc(federationConsolidationRequests.createdAt));

    const requesterIds = Array.from(new Set(rows.map((r) => r.requestedByUserId)));
    const requesterRows =
      requesterIds.length > 0
        ? await db
            .select({ id: users.id, fullName: users.fullName, email: users.email })
            .from(users)
            .where(inArray(users.id, requesterIds))
        : [];
    const requesterMap = new Map(requesterRows.map((u) => [u.id, u.fullName || u.email]));

    res.json({
      lopdpLegalBasis: LOPDP_CONSENT_LEGAL_BASIS,
      requests: rows.map((r) => ({
        id: r.id,
        processId: r.processId,
        processCode: r.processCode,
        processTitle: r.processTitle,
        soceCode: r.soceCode,
        entityRuc: r.entityRuc,
        organizationId: r.organizationId,
        organizationName: r.organizationName,
        organizationRuc: r.organizationRuc,
        targetUserId: r.targetUserId,
        targetUserName: dbUser.fullName || dbUser.email,
        targetUserEmail: dbUser.email,
        requestedByName: requesterMap.get(r.requestedByUserId) || 'Administrador de Entidad',
        administrativeActRef: r.administrativeActRef,
        requestMessage: r.requestMessage,
        lopdpLegalBasis: LOPDP_CONSENT_LEGAL_BASIS,
        status: r.status,
        decisionNote: r.decisionNote,
        consentReceiptHash: r.consentReceiptHash,
        respondedAt: r.respondedAt ? r.respondedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/governance/federation/my-requests:', error);
    res.status(500).json({ error: 'No se pudo cargar tu bandeja de consentimiento LOPDP.' });
  }
});

const respondFederationSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  decisionNote: z.string().trim().max(1000).optional(),
  confirmLopdpConsent: z.boolean(),
});

governanceRouter.post(
  '/federation/requests/:requestId/respond',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const requestId = parsePositiveInt(req.params['requestId']);
      if (!requestId) {
        res.status(400).json({ error: 'ID de solicitud inválido.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

      const parsed = respondFederationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Respuesta de consentimiento LOPDP inválida.' });
        return;
      }

      const { decision, decisionNote, confirmLopdpConsent } = parsed.data;
      if (decision === 'APPROVE' && !confirmLopdpConsent) {
        res.status(400).json({
          error:
            'Debes confirmar explícitamente tu consentimiento informado bajo la LOPDP para consolidar el expediente.',
        });
        return;
      }

      const [requestRow] = await db
        .select()
        .from(federationConsolidationRequests)
        .where(eq(federationConsolidationRequests.id, requestId))
        .limit(1);

      if (!requestRow) {
        res.status(404).json({ error: 'Solicitud de consolidación no encontrada.' });
        return;
      }

      // Guardia estricto: SOLO el funcionario titular del expediente puede decidir
      if (requestRow.targetUserId !== dbUser.id) {
        res.status(403).json({
          error: 'Solo el funcionario titular del expediente puede otorgar o rechazar el consentimiento LOPDP.',
        });
        return;
      }

      if (requestRow.status !== 'PENDING_CONSENT') {
        res.status(409).json({ error: 'Esta solicitud ya fue respondida anteriormente.' });
        return;
      }

      const now = new Date();
      const ipAddress = req.ip || 'unknown';
      const consentReceiptHash = computeLopdpConsentHash({
        requestId: requestRow.id,
        processId: requestRow.processId,
        organizationId: requestRow.organizationId,
        targetUserId: dbUser.id,
        decision,
        consentTextVersion: requestRow.consentTextVersion,
        decidedAtIso: now.toISOString(),
        ipAddress,
      });

      const updated = await db.transaction(async (tx) => {
        const nextStatus = decision === 'APPROVE' ? 'APPROVED_CONSOLIDATED' : 'REJECTED';

        const [savedReq] = await tx
          .update(federationConsolidationRequests)
          .set({
            status: nextStatus,
            decisionNote: decisionNote?.trim() || null,
            consentReceiptHash,
            consentIpAddress: ipAddress,
            respondedAt: now,
          })
          .where(eq(federationConsolidationRequests.id, requestRow.id))
          .returning();

        if (decision === 'APPROVE') {
          // 1. Consolidar expediente en la organización preservando ownerUserId, participantes y SHA-256 originales
          await tx
            .update(processes)
            .set({
              organizationId: requestRow.organizationId,
              originMode: 'CONSOLIDATED_FROM_INDIVIDUAL',
              updatedAt: now,
            })
            .where(eq(processes.id, requestRow.processId));

          // 2. Asegurar membresía operativa del funcionario en la entidad (sin escalar a Admin)
          const myProcessParts = await tx
            .select({ areaCode: processParticipants.areaCode })
            .from(processParticipants)
            .where(
              and(
                eq(processParticipants.processId, requestRow.processId),
                eq(processParticipants.userId, dbUser.id),
                eq(processParticipants.lifecycleStatus, 'ACTIVE'),
              ),
            );

          const areaToLink = myProcessParts[0]?.areaCode ?? 'REQUIRENTE';

          await tx
            .insert(organizationMemberships)
            .values({
              organizationId: requestRow.organizationId,
              userId: dbUser.id,
              areaCode: areaToLink,
              jobTitle: 'Servidor consolidado por expediente',
              isOrgAdmin: false,
              isActive: true,
            })
            .onConflictDoNothing();
        }

        return savedReq;
      });

      await recordAuditEvent({
        organizationId: requestRow.organizationId,
        processId: requestRow.processId,
        actorUserId: dbUser.id,
        action:
          decision === 'APPROVE'
            ? 'FEDERATION_CONSOLIDATED_WITH_LOPDP_CONSENT'
            : 'FEDERATION_CONSOLIDATION_REJECTED',
        entityType: 'federation_consolidation_request',
        entityId: String(updated.id),
        details: {
          decision,
          consentReceiptHash,
          consentTextVersion: updated.consentTextVersion,
          legalBasis: LOPDP_CONSENT_LEGAL_BASIS,
        },
      });

      res.json({
        request: updated,
        consentReceiptHash,
        message:
          decision === 'APPROVE'
            ? 'Expediente consolidado con éxito bajo consentimiento LOPDP. Tu autoría histórica y sellos SHA-256 permanecen intactos.'
            : 'Solicitud rechazada. Tu expediente permanece privado en tu espacio individual.',
      });
    } catch (error: unknown) {
      console.error('Error en POST /api/governance/federation/requests/:requestId/respond:', error);
      res.status(500).json({ error: 'No se pudo procesar tu respuesta de consentimiento LOPDP.' });
    }
  },
);