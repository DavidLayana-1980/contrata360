import { Router } from 'express';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  organizations,
  precontractualBids,
  precontractualConvalidations,
  precontractualQualificationActs,
  precontractualQuestions,
  processParticipants,
  processes,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  assertUserCanAccessOrg,
  getUserOrganizationsAndClients,
  recordAuditEvent,
} from '../services/entitlements.ts';
import { PROCEDURE_LABELS, type RecommendedProcedure } from '../services/normative-engine.ts';
import {
  addEcuadorBusinessDays,
  classifyConvalidationDefect,
  computeConvalidationSha256,
  computeEffectiveConvalidationStatus,
  computeQualificationActSha256,
  computeQuestionSha256,
  detectObjectModificationRisk,
  evaluatePrecontractualBid,
} from '../services/precontractual-engine.ts';
import { buildCleanDocxBuffer } from '../services/template-antivirus.ts';
import {
  BID_STATUS_LABELS,
  CONVALIDATION_CLASS_LABELS,
  QA_CATEGORY_LABELS,
  QA_STATUS_LABELS,
  RECOMMENDATION_LABELS,
  type PrecontractualOverviewResponse,
  type QaCategory,
} from '../types/precontractual.ts';

export const precontractualRouter = Router();
precontractualRouter.use(requireAuth);

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function sanitizeFileName(name: string, ext: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
  return safe.endsWith(ext) ? safe : `${safe}${ext}`;
}

interface ProcessAccessContext {
  allowed: boolean;
  canManageCommission: boolean;
  userSupplierRucs: string[];
  process: typeof processes.$inferSelect | null;
}

async function resolveProcessAccess(
  dbUserId: number,
  processId: number,
): Promise<ProcessAccessContext> {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) {
    return { allowed: false, canManageCommission: false, userSupplierRucs: [], process: null };
  }

  const { memberships, clientRucs } = await getUserOrganizationsAndClients(dbUserId);
  const supplierOrgIds = Array.from(
    new Set([
      ...memberships.filter((m) => m.type === 'SUPPLIER').map((m) => m.organizationId),
      ...clientRucs.map((c) => c.supplierOrgId),
    ]),
  );

  const supplierOrgs =
    supplierOrgIds.length > 0
      ? await db
          .select({ ruc: organizations.ruc })
          .from(organizations)
          .where(inArray(organizations.id, supplierOrgIds))
      : [];
  const userSupplierRucs = supplierOrgs.map((s) => s.ruc).filter(Boolean);

  // Gestión de comisión: dueño del proceso, miembro de la entidad contratante, o participante asignado
  if (proc.ownerUserId !== null && proc.ownerUserId === dbUserId) {
    return { allowed: true, canManageCommission: true, userSupplierRucs, process: proc };
  }

  if (proc.organizationId) {
    const orgAccess = await assertUserCanAccessOrg(dbUserId, proc.organizationId);
    if (orgAccess.allowed) {
      const isEntityOrg = memberships.some(
        (m) => m.organizationId === proc.organizationId && m.type === 'ENTITY',
      );
      return {
        allowed: true,
        canManageCommission: isEntityOrg || orgAccess.isOrgAdmin,
        userSupplierRucs,
        process: proc,
      };
    }
  }

  const [participant] = await db
    .select({ id: processParticipants.id, areaCode: processParticipants.areaCode })
    .from(processParticipants)
    .where(and(eq(processParticipants.processId, processId), eq(processParticipants.userId, dbUserId)))
    .limit(1);

  if (participant) {
    const isSupplierArea = participant.areaCode.startsWith('PROVEEDOR_');
    return {
      allowed: true,
      canManageCommission: !isSupplierArea,
      userSupplierRucs,
      process: proc,
    };
  }

  // Oferente con RUC registrado en ofertas del proceso o adjudicatario
  if (userSupplierRucs.length > 0) {
    if (proc.awardedSupplierRuc && userSupplierRucs.includes(proc.awardedSupplierRuc)) {
      return { allowed: true, canManageCommission: false, userSupplierRucs, process: proc };
    }
    const [matchingBid] = await db
      .select({ id: precontractualBids.id })
      .from(precontractualBids)
      .where(
        and(
          eq(precontractualBids.processId, processId),
          inArray(precontractualBids.supplierRuc, userSupplierRucs),
        ),
      )
      .limit(1);
    if (matchingBid) {
      return { allowed: true, canManageCommission: false, userSupplierRucs, process: proc };
    }
  }

  return { allowed: false, canManageCommission: false, userSupplierRucs, process: null };
}

// ============================================================================
// 1. OVERVIEW BILATERAL DE FASE PRECONTRACTUAL
// ============================================================================

precontractualRouter.get('/overview', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    const requestedProcessId = parsePositiveInt(req.query['processId']);

    const { memberships, clientRucs } = await getUserOrganizationsAndClients(dbUser.id);
    const entityOrgIds = memberships
      .filter((m) => m.type === 'ENTITY')
      .map((m) => m.organizationId);
    const supplierOrgIds = Array.from(
      new Set([
        ...memberships.filter((m) => m.type === 'SUPPLIER').map((m) => m.organizationId),
        ...clientRucs.map((c) => c.supplierOrgId),
      ]),
    );

    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a esta organización.' });
        return;
      }
    }

    const supplierOrgs =
      supplierOrgIds.length > 0
        ? await db
            .select({ id: organizations.id, ruc: organizations.ruc })
            .from(organizations)
            .where(inArray(organizations.id, supplierOrgIds))
        : [];
    const userSupplierRucs = supplierOrgs.map((s) => s.ruc).filter(Boolean);

    const participantRows = await db
      .select({ processId: processParticipants.processId })
      .from(processParticipants)
      .where(eq(processParticipants.userId, dbUser.id));
    const participantProcIds = participantRows.map((p) => p.processId);

    const bidProcRows =
      userSupplierRucs.length > 0
        ? await db
            .select({ processId: precontractualBids.processId })
            .from(precontractualBids)
            .where(inArray(precontractualBids.supplierRuc, userSupplierRucs))
        : [];
    const bidProcIds = bidProcRows.map((b) => b.processId);

    const procConds = [eq(processes.ownerUserId, dbUser.id)];
    if (orgId && entityOrgIds.includes(orgId)) {
      procConds.push(eq(processes.organizationId, orgId));
    } else if (entityOrgIds.length > 0) {
      procConds.push(inArray(processes.organizationId, entityOrgIds));
    }
    if (participantProcIds.length > 0) {
      procConds.push(inArray(processes.id, participantProcIds));
    }
    if (bidProcIds.length > 0) {
      procConds.push(inArray(processes.id, bidProcIds));
    }
    if (userSupplierRucs.length > 0) {
      procConds.push(inArray(processes.awardedSupplierRuc, userSupplierRucs));
    }

    const visibleProcesses = await db
      .select()
      .from(processes)
      .where(or(...procConds))
      .orderBy(desc(processes.updatedAt))
      .limit(50);

    const processSummaries = visibleProcesses.map((p) => {
      const canManage =
        p.ownerUserId === dbUser.id ||
        (p.organizationId !== null && entityOrgIds.includes(p.organizationId));
      return {
        id: p.id,
        code: p.code,
        title: p.title,
        procedureType: p.procedureType,
        procedureLabel:
          PROCEDURE_LABELS[p.procedureType as RecommendedProcedure] ?? p.procedureType,
        cpcCode: p.cpcCode,
        budgetUsd: Number(p.budgetUsd),
        currentPhase: p.currentPhase,
        status: p.status,
        canManageCommission: canManage,
      };
    });

    const selectedProcess =
      (requestedProcessId
        ? processSummaries.find((p) => p.id === requestedProcessId)
        : processSummaries[0]) ?? null;

    if (!selectedProcess) {
      const emptyPayload: PrecontractualOverviewResponse = {
        processes: processSummaries,
        selectedProcess: null,
        summary: {
          questionsTotal: 0,
          questionsPending: 0,
          questionsWithObjectWarning: 0,
          bidsReceived: 0,
          bidsQualified: 0,
          bidsDisqualified: 0,
          convalidationsOpen: 0,
          actsIssued: 0,
        },
        questions: [],
        bids: [],
        convalidations: [],
        acts: [],
      };
      res.json(emptyPayload);
      return;
    }

    const [questionRows, bidRows, convRows, actRows] = await Promise.all([
      db
        .select({
          q: precontractualQuestions,
          answererName: users.fullName,
          answererEmail: users.email,
        })
        .from(precontractualQuestions)
        .leftJoin(users, eq(precontractualQuestions.answeredByUserId, users.id))
        .where(eq(precontractualQuestions.processId, selectedProcess.id))
        .orderBy(precontractualQuestions.questionNumber),
      db
        .select()
        .from(precontractualBids)
        .where(eq(precontractualBids.processId, selectedProcess.id))
        .orderBy(desc(precontractualBids.totalScore), precontractualBids.economicOfferUsd),
      db
        .select()
        .from(precontractualConvalidations)
        .where(eq(precontractualConvalidations.processId, selectedProcess.id))
        .orderBy(desc(precontractualConvalidations.createdAt)),
      db
        .select({
          act: precontractualQualificationActs,
          issuerName: users.fullName,
          issuerEmail: users.email,
        })
        .from(precontractualQualificationActs)
        .innerJoin(users, eq(precontractualQualificationActs.issuedByUserId, users.id))
        .where(eq(precontractualQualificationActs.processId, selectedProcess.id))
        .orderBy(desc(precontractualQualificationActs.issuedAt)),
    ]);

    const bidMap = new Map(bidRows.map((b) => [b.id, b]));
    const openConvByBid = new Map<number, number>();
    const now = new Date();

    const convalidationsDto = convRows.map((c) => {
      const bid = bidMap.get(c.bidId);
      const { effectiveStatus, daysRemaining } = computeEffectiveConvalidationStatus(
        c.status,
        c.dueAt,
        now,
      );
      if (effectiveStatus === 'REQUESTED' || effectiveStatus === 'RESPONDED') {
        openConvByBid.set(c.bidId, (openConvByBid.get(c.bidId) ?? 0) + 1);
      }
      const supplierMatches = Boolean(bid && userSupplierRucs.includes(bid.supplierRuc));
      return {
        id: c.id,
        processId: c.processId,
        bidId: c.bidId,
        bidCode: bid?.bidCode ?? `OF-${c.bidId}`,
        supplierRuc: bid?.supplierRuc ?? '',
        supplierName: bid?.supplierName ?? 'Oferente',
        convalidationNumber: c.convalidationNumber,
        errorClass: c.errorClass,
        legalBasis: c.legalBasis,
        defectDescription: c.defectDescription,
        requiredEvidence: c.requiredEvidence,
        businessDaysGranted: c.businessDaysGranted,
        dueAt: c.dueAt.toISOString(),
        effectiveStatus,
        daysRemaining,
        supplierResponseText: c.supplierResponseText,
        supplierEvidenceRef: c.supplierEvidenceRef,
        respondedAt: c.respondedAt ? c.respondedAt.toISOString() : null,
        commissionDecisionNote: c.commissionDecisionNote,
        decidedAt: c.decidedAt ? c.decidedAt.toISOString() : null,
        sha256Hash: c.sha256Hash,
        canSupplierRespond:
          (effectiveStatus === 'REQUESTED' || effectiveStatus === 'RESPONDED') &&
          (supplierMatches || selectedProcess.canManageCommission),
        createdAt: c.createdAt.toISOString(),
      };
    });

    const bidsDto = bidRows.map((b) => ({
      id: b.id,
      processId: b.processId,
      supplierRuc: b.supplierRuc,
      supplierName: b.supplierName,
      bidCode: b.bidCode,
      submittedAt: b.submittedAt.toISOString(),
      economicOfferUsd: Number(b.economicOfferUsd),
      vaeDeclaredPct: Number(b.vaeDeclaredPct),
      meetsIntegrity: b.meetsIntegrity,
      meetsTechnical: b.meetsTechnical,
      meetsExperience: b.meetsExperience,
      meetsFinancial: b.meetsFinancial,
      meetsVaeThreshold: b.meetsVaeThreshold,
      technicalScore: Number(b.technicalScore),
      economicScore: Number(b.economicScore),
      vaeBonusScore: Number(b.vaeBonusScore),
      totalScore: Number(b.totalScore),
      status: b.status,
      disqualificationReason: b.disqualificationReason,
      evaluationNotes: b.evaluationNotes,
      evaluatedAt: b.evaluatedAt ? b.evaluatedAt.toISOString() : null,
      integritySha256: b.integritySha256,
      openConvalidationsCount: openConvByBid.get(b.id) ?? 0,
    }));

    const questionsDto = questionRows.map((row) => ({
      id: row.q.id,
      processId: row.q.processId,
      questionNumber: row.q.questionNumber,
      askedByLabel: row.q.askedByLabel,
      askedByRuc: row.q.askedByRuc,
      category: row.q.category,
      questionText: row.q.questionText,
      answerText: row.q.answerText,
      modifiesObjectWarning: row.q.modifiesObjectWarning,
      status: row.q.status,
      answeredByName: row.answererName || row.answererEmail || null,
      answeredAt: row.q.answeredAt ? row.q.answeredAt.toISOString() : null,
      sha256Hash: row.q.sha256Hash,
      createdAt: row.q.createdAt.toISOString(),
    }));

    const actsDto = actRows.map((row) => ({
      id: row.act.id,
      processId: row.act.processId,
      actNumber: row.act.actNumber,
      commissionChairName: row.act.commissionChairName,
      commissionMembers: row.act.commissionMembersJson,
      recommendation: row.act.recommendation,
      recommendedBidId: row.act.recommendedBidId,
      recommendedSupplierRuc: row.act.recommendedSupplierRuc,
      recommendedSupplierName: row.act.recommendedSupplierName,
      recommendedAmountUsd: row.act.recommendedAmountUsd
        ? Number(row.act.recommendedAmountUsd)
        : null,
      totalBidsReceived: row.act.totalBidsReceived,
      totalBidsQualified: row.act.totalBidsQualified,
      legalMotivation: row.act.legalMotivation,
      sha256Hash: row.act.sha256Hash,
      issuedByName: row.issuerName || row.issuerEmail,
      issuedAt: row.act.issuedAt.toISOString(),
    }));

    const payload: PrecontractualOverviewResponse = {
      processes: processSummaries,
      selectedProcess,
      summary: {
        questionsTotal: questionsDto.length,
        questionsPending: questionsDto.filter((q) => q.status === 'PENDING').length,
        questionsWithObjectWarning: questionsDto.filter((q) => q.modifiesObjectWarning).length,
        bidsReceived: bidsDto.length,
        bidsQualified: bidsDto.filter(
          (b) => b.status === 'QUALIFIED' || b.status === 'RECOMMENDED_AWARD',
        ).length,
        bidsDisqualified: bidsDto.filter((b) => b.status === 'DISQUALIFIED').length,
        convalidationsOpen: convalidationsDto.filter(
          (c) => c.effectiveStatus === 'REQUESTED' || c.effectiveStatus === 'RESPONDED',
        ).length,
        actsIssued: actsDto.length,
      },
      questions: questionsDto,
      bids: bidsDto,
      convalidations: convalidationsDto,
      acts: actsDto,
    };

    res.json(payload);
  } catch (error: unknown) {
    console.error('Error en GET /api/precontractual/overview:', error);
    res.status(500).json({ error: 'No se pudo cargar el espacio de Fase Precontractual.' });
  }
});

// ============================================================================
// 2. PREGUNTAS, RESPUESTAS Y ACLARACIONES (RGLOSNCP Art. 72)
// ============================================================================

const createQuestionSchema = z.object({
  category: z.enum(['TECNICA', 'LEGAL', 'ECONOMICA', 'PLAZOS', 'GARANTIAS']).default('TECNICA'),
  askedByLabel: z.string().trim().min(2).max(160).optional(),
  askedByRuc: z.string().trim().max(20).nullable().optional(),
  questionText: z.string().trim().min(10).max(1500),
  isOficio: z.boolean().optional().default(false),
  answerText: z.string().trim().min(10).max(2000).optional(),
});

precontractualRouter.post('/processes/:processId/questions', async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de expediente inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const access = await resolveProcessAccess(dbUser.id, processId);
    if (!access.allowed || !access.process) {
      res.status(403).json({ error: 'No tienes acceso a este expediente.' });
      return;
    }

    const parsed = createQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos de la pregunta/aclaración.',
      });
      return;
    }

    if (parsed.data.isOficio && !access.canManageCommission) {
      res.status(403).json({ error: 'Solo la Comisión Técnica puede emitir aclaraciones de oficio.' });
      return;
    }

    const existing = await db
      .select({ questionNumber: precontractualQuestions.questionNumber })
      .from(precontractualQuestions)
      .where(eq(precontractualQuestions.processId, processId))
      .orderBy(desc(precontractualQuestions.questionNumber))
      .limit(1);

    const nextNum = (existing[0]?.questionNumber ?? 0) + 1;
    const now = new Date();

    const isAnsweredOficio = Boolean(parsed.data.isOficio && parsed.data.answerText);
    const status = isAnsweredOficio ? 'CLARIFIED_OFICIO' : 'PENDING';
    const answerText = isAnsweredOficio ? parsed.data.answerText! : null;
    const riskCheck = answerText
      ? detectObjectModificationRisk(answerText)
      : { warning: false, matchedTerms: [] };

    const sha256Hash = computeQuestionSha256({
      processId,
      questionNumber: nextNum,
      category: parsed.data.category,
      questionText: parsed.data.questionText,
      answerText,
      status,
    });

    const [created] = await db
      .insert(precontractualQuestions)
      .values({
        processId,
        organizationId: access.process.organizationId,
        questionNumber: nextNum,
        askedByLabel:
          parsed.data.askedByLabel ||
          (parsed.data.isOficio ? 'Comisión Técnica (De Oficio)' : dbUser.fullName || 'Oferente SOCE'),
        askedByRuc: parsed.data.askedByRuc ?? (access.userSupplierRucs[0] || null),
        askedByUserId: dbUser.id,
        category: parsed.data.category,
        questionText: parsed.data.questionText,
        answerText,
        modifiesObjectWarning: riskCheck.warning,
        status,
        answeredByUserId: isAnsweredOficio ? dbUser.id : null,
        answeredAt: isAnsweredOficio ? now : null,
        sha256Hash,
      })
      .returning();

    await recordAuditEvent({
      organizationId: access.process.organizationId,
      processId,
      actorUserId: dbUser.id,
      action: isAnsweredOficio ? 'PRECONTRACTUAL_OFICIO_CLARIFICATION' : 'PRECONTRACTUAL_QUESTION_CREATED',
      entityType: 'precontractual_questions',
      entityId: String(created.id),
      details: {
        questionNumber: nextNum,
        category: parsed.data.category,
        modifiesObjectWarning: riskCheck.warning,
        sha256Hash,
      },
    });

    res.status(201).json({ question: created, objectModificationWarning: riskCheck });
  } catch (error: unknown) {
    console.error('Error en POST /api/precontractual/processes/:processId/questions:', error);
    res.status(500).json({ error: 'No se pudo registrar la pregunta o aclaración.' });
  }
});

const answerQuestionSchema = z.object({
  answerText: z.string().trim().min(10).max(2000),
});

precontractualRouter.patch('/questions/:questionId/answer', async (req: AuthRequest, res) => {
  try {
    const questionId = parsePositiveInt(req.params['questionId']);
    if (!questionId) {
      res.status(400).json({ error: 'Identificador de pregunta inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const [question] = await db
      .select()
      .from(precontractualQuestions)
      .where(eq(precontractualQuestions.id, questionId))
      .limit(1);

    if (!question) {
      res.status(404).json({ error: 'Pregunta no encontrada.' });
      return;
    }

    const access = await resolveProcessAccess(dbUser.id, question.processId);
    if (!access.allowed || !access.canManageCommission) {
      res.status(403).json({ error: 'Solo la Comisión Técnica puede responder preguntas.' });
      return;
    }

    const parsed = answerQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Ingresa una respuesta técnica fundamentada.',
      });
      return;
    }

    const riskCheck = detectObjectModificationRisk(parsed.data.answerText);
    const now = new Date();
    const sha256Hash = computeQuestionSha256({
      processId: question.processId,
      questionNumber: question.questionNumber,
      category: question.category,
      questionText: question.questionText,
      answerText: parsed.data.answerText,
      status: 'ANSWERED',
    });

    const [updated] = await db
      .update(precontractualQuestions)
      .set({
        answerText: parsed.data.answerText,
        modifiesObjectWarning: riskCheck.warning,
        status: 'ANSWERED',
        answeredByUserId: dbUser.id,
        answeredAt: now,
        sha256Hash,
        updatedAt: now,
      })
      .where(eq(precontractualQuestions.id, question.id))
      .returning();

    await recordAuditEvent({
      organizationId: question.organizationId,
      processId: question.processId,
      actorUserId: dbUser.id,
      action: 'PRECONTRACTUAL_QUESTION_ANSWERED',
      entityType: 'precontractual_questions',
      entityId: String(question.id),
      details: {
        questionNumber: question.questionNumber,
        modifiesObjectWarning: riskCheck.warning,
        sha256Hash,
      },
    });

    res.json({ question: updated, objectModificationWarning: riskCheck });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/precontractual/questions/:questionId/answer:', error);
    res.status(500).json({ error: 'No se pudo guardar la respuesta en el acta.' });
  }
});

precontractualRouter.get('/processes/:processId/qa-docx', async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de expediente inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const access = await resolveProcessAccess(dbUser.id, processId);
    if (!access.allowed || !access.process) {
      res.status(403).json({ error: 'No tienes acceso a este expediente.' });
      return;
    }

    const rows = await db
      .select()
      .from(precontractualQuestions)
      .where(eq(precontractualQuestions.processId, processId))
      .orderBy(precontractualQuestions.questionNumber);

    const qaLines =
      rows.length === 0
        ? ['No se registraron preguntas ni aclaraciones durante la etapa precontractual.']
        : rows.map((q) => {
            const catLabel = QA_CATEGORY_LABELS[q.category as QaCategory] ?? q.category;
            const warn = q.modifiesObjectWarning
              ? ' [ALERTA ART. 72: REVISAR POSIBLE ALTERACIÓN DEL OBJETO/PRESUPUESTO]'
              : '';
            return [
              `Pregunta #${q.questionNumber} [${catLabel}] · ${QA_STATUS_LABELS[q.status]} · Solicitante: ${q.askedByLabel}`,
              `Consulta: ${q.questionText}`,
              `Respuesta / Aclaración: ${q.answerText ?? 'PENDIENTE DE RESPUESTA'}${warn}`,
              `Sello SHA-256: ${q.sha256Hash}`,
              '',
            ].join('\n');
          });

    const bodyText = [
      'ACTA DE PREGUNTAS, RESPUESTAS Y ACLARACIONES',
      'Base legal: Art. 72 del Reglamento General de la LOSNCP (DE 193) y Normativa Secundaria SERCOP.',
      '',
      'Código de Proceso: {{proc_code}}',
      'Objeto Contractual: {{proc_title}}',
      'Procedimiento: {{proc_type}} · CPC: {{cpc_code}} · Presupuesto Referencial: USD {{budget_usd}}',
      'Fecha de Generación: {{generated_at}}',
      '',
      'DETALLE DE PREGUNTAS Y ACLARACIONES:',
      '{{qa_block}}',
      'Nota Legal Art. 72 RGLOSNCP: Ninguna aclaración modifica el objeto de la contratación ni el presupuesto referencial publicado.',
    ].join('\n');

    const docxBuffer = await buildCleanDocxBuffer({
      title: `Acta de Preguntas y Aclaraciones ${access.process.code}`,
      isoCode: `ACTA-QA-${access.process.code}`,
      bodyText,
      values: {
        proc_code: access.process.code,
        proc_title: access.process.title,
        proc_type:
          PROCEDURE_LABELS[access.process.procedureType as RecommendedProcedure] ??
          access.process.procedureType,
        cpc_code: access.process.cpcCode,
        budget_usd: Number(access.process.budgetUsd).toFixed(2),
        generated_at: new Date().toISOString(),
        qa_block: qaLines.join('\n'),
      },
    });

    const filename = sanitizeFileName(`Acta_Preguntas_Aclaraciones_${access.process.code}`, '.docx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(docxBuffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/precontractual/processes/:processId/qa-docx:', error);
    res.status(500).json({ error: 'No se pudo generar el Acta de Preguntas y Aclaraciones.' });
  }
});

// ============================================================================
// 3. RECEPCIÓN Y EVALUACIÓN DE OFERTAS (CUMPLE / NO CUMPLE + PUNTAJE)
// ============================================================================

const createBidSchema = z.object({
  supplierRuc: z
    .string()
    .trim()
    .regex(/^\d{10,13}$/, 'Ingresa un RUC/Cédula numérico válido (10 a 13 dígitos).'),
  supplierName: z.string().trim().min(3).max(200),
  bidCode: z.string().trim().min(2).max(50),
  economicOfferUsd: z.number().positive().max(1_000_000_000),
  vaeDeclaredPct: z.number().min(0).max(100).default(0),
  evaluationNotes: z.string().trim().max(1000).optional().default(''),
});

precontractualRouter.post('/processes/:processId/bids', async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de expediente inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const access = await resolveProcessAccess(dbUser.id, processId);
    if (!access.allowed || !access.process) {
      res.status(403).json({ error: 'No tienes acceso a este expediente.' });
      return;
    }

    const parsed = createBidSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos de la oferta recibida.',
      });
      return;
    }

    if (!access.canManageCommission && !access.userSupplierRucs.includes(parsed.data.supplierRuc)) {
      res.status(403).json({
        error: 'Solo la Comisión Técnica o el propio oferente autorizado puede registrar esta oferta.',
      });
      return;
    }

    const processBudgetUsd = Number(access.process.budgetUsd);
    const initialEval = evaluatePrecontractualBid({
      processId,
      processBudgetUsd,
      supplierRuc: parsed.data.supplierRuc,
      bidCode: parsed.data.bidCode.toUpperCase(),
      economicOfferUsd: parsed.data.economicOfferUsd,
      vaeDeclaredPct: parsed.data.vaeDeclaredPct,
      meetsIntegrity: true,
      meetsTechnical: true,
      meetsExperience: true,
      meetsFinancial: true,
      meetsVaeThreshold: true,
      technicalScore: 0,
      economicScore: 0,
      vaeBonusScore: 0,
      hasOpenConvalidation: false,
    });

    const initialStatus =
      initialEval.status === 'DISQUALIFIED' ? 'DISQUALIFIED' : 'RECEIVED';

    const [created] = await db
      .insert(precontractualBids)
      .values({
        processId,
        organizationId: access.process.organizationId,
        supplierRuc: parsed.data.supplierRuc,
        supplierName: parsed.data.supplierName,
        bidCode: parsed.data.bidCode.toUpperCase(),
        economicOfferUsd: parsed.data.economicOfferUsd.toFixed(2),
        vaeDeclaredPct: parsed.data.vaeDeclaredPct.toFixed(2),
        status: initialStatus,
        disqualificationReason: initialEval.disqualificationReason,
        evaluationNotes: parsed.data.evaluationNotes,
        integritySha256: initialEval.integritySha256,
      })
      .returning();

    await recordAuditEvent({
      organizationId: access.process.organizationId,
      processId,
      actorUserId: dbUser.id,
      action: 'PRECONTRACTUAL_BID_REGISTERED',
      entityType: 'precontractual_bids',
      entityId: String(created.id),
      details: {
        bidCode: created.bidCode,
        supplierRuc: created.supplierRuc,
        economicOfferUsd: parsed.data.economicOfferUsd,
        initialStatus,
      },
    });

    res.status(201).json({ bid: created });
  } catch (error: unknown) {
    console.error('Error en POST /api/precontractual/processes/:processId/bids:', error);
    res.status(400).json({
      error: 'No se pudo registrar la oferta (verifica que el RUC no esté duplicado en este proceso).',
    });
  }
});

const evaluateBidSchema = z.object({
  meetsIntegrity: z.boolean(),
  meetsTechnical: z.boolean(),
  meetsExperience: z.boolean(),
  meetsFinancial: z.boolean(),
  meetsVaeThreshold: z.boolean(),
  technicalScore: z.number().min(0).max(60),
  economicScore: z.number().min(0).max(30),
  vaeBonusScore: z.number().min(0).max(10),
  evaluationNotes: z.string().trim().max(1200).optional().default(''),
  explicitDisqualificationReason: z.string().trim().max(500).nullable().optional(),
});

precontractualRouter.patch('/bids/:bidId/evaluate', async (req: AuthRequest, res) => {
  try {
    const bidId = parsePositiveInt(req.params['bidId']);
    if (!bidId) {
      res.status(400).json({ error: 'Identificador de oferta inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const [bid] = await db
      .select()
      .from(precontractualBids)
      .where(eq(precontractualBids.id, bidId))
      .limit(1);
    if (!bid) {
      res.status(404).json({ error: 'Oferta no encontrada.' });
      return;
    }

    const access = await resolveProcessAccess(dbUser.id, bid.processId);
    if (!access.allowed || !access.canManageCommission || !access.process) {
      res.status(403).json({ error: 'Solo la Comisión Técnica puede calificar ofertas.' });
      return;
    }

    const parsed = evaluateBidSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los puntajes y criterios de calificación.',
      });
      return;
    }

    const openConvs = await db
      .select({ id: precontractualConvalidations.id })
      .from(precontractualConvalidations)
      .where(
        and(
          eq(precontractualConvalidations.bidId, bid.id),
          inArray(precontractualConvalidations.status, ['REQUESTED', 'RESPONDED']),
        ),
      );

    const evaluated = evaluatePrecontractualBid({
      processId: bid.processId,
      processBudgetUsd: Number(access.process.budgetUsd),
      supplierRuc: bid.supplierRuc,
      bidCode: bid.bidCode,
      economicOfferUsd: Number(bid.economicOfferUsd),
      vaeDeclaredPct: Number(bid.vaeDeclaredPct),
      meetsIntegrity: parsed.data.meetsIntegrity,
      meetsTechnical: parsed.data.meetsTechnical,
      meetsExperience: parsed.data.meetsExperience,
      meetsFinancial: parsed.data.meetsFinancial,
      meetsVaeThreshold: parsed.data.meetsVaeThreshold,
      technicalScore: parsed.data.technicalScore,
      economicScore: parsed.data.economicScore,
      vaeBonusScore: parsed.data.vaeBonusScore,
      hasOpenConvalidation: openConvs.length > 0,
      explicitDisqualificationReason: parsed.data.explicitDisqualificationReason,
    });

    const now = new Date();
    const [updated] = await db
      .update(precontractualBids)
      .set({
        meetsIntegrity: parsed.data.meetsIntegrity,
        meetsTechnical: parsed.data.meetsTechnical,
        meetsExperience: parsed.data.meetsExperience,
        meetsFinancial: parsed.data.meetsFinancial,
        meetsVaeThreshold: parsed.data.meetsVaeThreshold,
        technicalScore: evaluated.technicalScore.toFixed(2),
        economicScore: evaluated.economicScore.toFixed(2),
        vaeBonusScore: evaluated.vaeBonusScore.toFixed(2),
        totalScore: evaluated.totalScore.toFixed(2),
        status: evaluated.status,
        disqualificationReason: evaluated.disqualificationReason,
        evaluationNotes: parsed.data.evaluationNotes,
        evaluatedByUserId: dbUser.id,
        evaluatedAt: now,
        integritySha256: evaluated.integritySha256,
        updatedAt: now,
      })
      .where(eq(precontractualBids.id, bid.id))
      .returning();

    await recordAuditEvent({
      organizationId: bid.organizationId,
      processId: bid.processId,
      actorUserId: dbUser.id,
      action: 'PRECONTRACTUAL_BID_EVALUATED',
      entityType: 'precontractual_bids',
      entityId: String(bid.id),
      details: {
        bidCode: bid.bidCode,
        totalScore: evaluated.totalScore,
        status: evaluated.status,
        integritySha256: evaluated.integritySha256,
      },
    });

    res.json({ bid: updated });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/precontractual/bids/:bidId/evaluate:', error);
    res.status(500).json({ error: 'No se pudo guardar la evaluación de la oferta.' });
  }
});

// ============================================================================
// 4. CONVALIDACIÓN DE ERRORES DE FORMA (RGLOSNCP Art. 79)
// ============================================================================

const requestConvalidationSchema = z.object({
  defectDescription: z.string().trim().min(10).max(1200),
  requiredEvidence: z.string().trim().min(6).max(800),
  businessDaysGranted: z.number().int().min(2).max(5).default(2),
  overrideErrorClass: z
    .enum(['ERROR_FORMA_CONVALIDABLE', 'ERROR_FONDO_NO_CONVALIDABLE'])
    .optional(),
});

precontractualRouter.post('/bids/:bidId/convalidations', async (req: AuthRequest, res) => {
  try {
    const bidId = parsePositiveInt(req.params['bidId']);
    if (!bidId) {
      res.status(400).json({ error: 'Identificador de oferta inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const [bid] = await db
      .select()
      .from(precontractualBids)
      .where(eq(precontractualBids.id, bidId))
      .limit(1);
    if (!bid) {
      res.status(404).json({ error: 'Oferta no encontrada.' });
      return;
    }

    const access = await resolveProcessAccess(dbUser.id, bid.processId);
    if (!access.allowed || !access.canManageCommission || !access.process) {
      res.status(403).json({
        error: 'Solo la Comisión Técnica puede solicitar convalidación de errores.',
      });
      return;
    }

    const parsed = requestConvalidationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos de convalidación (2 a 5 días hábiles).',
      });
      return;
    }

    const classification = classifyConvalidationDefect(parsed.data.defectDescription);
    const errorClass = parsed.data.overrideErrorClass ?? classification.suggestedClass;

    const now = new Date();
    const dueAt = addEcuadorBusinessDays(now, parsed.data.businessDaysGranted);
    const existingCount = await db
      .select({ id: precontractualConvalidations.id })
      .from(precontractualConvalidations)
      .where(eq(precontractualConvalidations.processId, bid.processId));

    const convalidationNumber = `CONV-${access.process.code}-${String(existingCount.length + 1).padStart(2, '0')}`;
    const initialStatus =
      errorClass === 'ERROR_FONDO_NO_CONVALIDABLE' ? 'REJECTED_UNCORRECTED' : 'REQUESTED';

    const sha256Hash = computeConvalidationSha256({
      processId: bid.processId,
      bidId: bid.id,
      convalidationNumber,
      errorClass,
      defectDescription: parsed.data.defectDescription,
      requiredEvidence: parsed.data.requiredEvidence,
      dueAtIso: dueAt.toISOString(),
      status: initialStatus,
      supplierResponseText: null,
      commissionDecisionNote:
        errorClass === 'ERROR_FONDO_NO_CONVALIDABLE' ? classification.rationale : null,
    });

    const created = await db.transaction(async (tx) => {
      const [conv] = await tx
        .insert(precontractualConvalidations)
        .values({
          processId: bid.processId,
          bidId: bid.id,
          organizationId: bid.organizationId,
          convalidationNumber,
          errorClass,
          legalBasis:
            errorClass === 'ERROR_FONDO_NO_CONVALIDABLE'
              ? 'RGLOSNCP Art. 79 (Error de fondo no convalidable)'
              : 'RGLOSNCP Art. 79 (Convalidación de errores de forma · 2 a 5 días hábiles)',
          defectDescription: parsed.data.defectDescription,
          requiredEvidence: parsed.data.requiredEvidence,
          businessDaysGranted: parsed.data.businessDaysGranted,
          dueAt,
          status: initialStatus,
          commissionDecisionNote:
            errorClass === 'ERROR_FONDO_NO_CONVALIDABLE' ? classification.rationale : null,
          decidedByUserId: errorClass === 'ERROR_FONDO_NO_CONVALIDABLE' ? dbUser.id : null,
          decidedAt: errorClass === 'ERROR_FONDO_NO_CONVALIDABLE' ? now : null,
          sha256Hash,
          createdByUserId: dbUser.id,
        })
        .returning();

      await tx
        .update(precontractualBids)
        .set({
          status:
            errorClass === 'ERROR_FONDO_NO_CONVALIDABLE' ? 'DISQUALIFIED' : 'IN_CONVALIDATION',
          disqualificationReason:
            errorClass === 'ERROR_FONDO_NO_CONVALIDABLE'
              ? `Error de fondo no convalidable (${convalidationNumber}): ${classification.rationale}`
              : bid.disqualificationReason,
          updatedAt: now,
        })
        .where(eq(precontractualBids.id, bid.id));

      return conv;
    });

    await recordAuditEvent({
      organizationId: bid.organizationId,
      processId: bid.processId,
      actorUserId: dbUser.id,
      action: 'PRECONTRACTUAL_CONVALIDATION_REQUESTED',
      entityType: 'precontractual_convalidations',
      entityId: String(created.id),
      details: {
        convalidationNumber,
        errorClass,
        businessDaysGranted: parsed.data.businessDaysGranted,
        dueAt: dueAt.toISOString(),
        sha256Hash,
      },
    });

    res.status(201).json({ convalidation: created, classification });
  } catch (error: unknown) {
    console.error('Error en POST /api/precontractual/bids/:bidId/convalidations:', error);
    res.status(500).json({ error: 'No se pudo emitir la solicitud de convalidación.' });
  }
});

const respondConvalidationSchema = z.object({
  supplierResponseText: z.string().trim().min(10).max(2000),
  supplierEvidenceRef: z.string().trim().min(3).max(200),
});

precontractualRouter.post(
  '/convalidations/:convalidationId/respond',
  async (req: AuthRequest, res) => {
    try {
      const convalidationId = parsePositiveInt(req.params['convalidationId']);
      if (!convalidationId) {
        res.status(400).json({ error: 'Identificador de convalidación inválido.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const [conv] = await db
        .select()
        .from(precontractualConvalidations)
        .where(eq(precontractualConvalidations.id, convalidationId))
        .limit(1);
      if (!conv) {
        res.status(404).json({ error: 'Solicitud de convalidación no encontrada.' });
        return;
      }

      const [bid] = await db
        .select()
        .from(precontractualBids)
        .where(eq(precontractualBids.id, conv.bidId))
        .limit(1);
      const access = await resolveProcessAccess(dbUser.id, conv.processId);

      const isAuthorizedResponder =
        access.allowed &&
        (access.canManageCommission ||
          Boolean(bid && access.userSupplierRucs.includes(bid.supplierRuc)));

      if (!isAuthorizedResponder) {
        res.status(403).json({ error: 'No tienes permiso para responder esta convalidación.' });
        return;
      }

      if (conv.status !== 'REQUESTED' && conv.status !== 'RESPONDED') {
        res.status(409).json({ error: 'Esta convalidación ya fue cerrada por la Comisión Técnica.' });
        return;
      }

      if (!access.canManageCommission && conv.dueAt.getTime() < Date.now()) {
        res.status(409).json({
          error: 'El término legal de convalidación (Art. 79 RGLOSNCP) ha vencido.',
        });
        return;
      }

      const parsed = respondConvalidationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Ingresa tu respuesta y referencia del anexo.',
        });
        return;
      }

      const now = new Date();
      const sha256Hash = computeConvalidationSha256({
        processId: conv.processId,
        bidId: conv.bidId,
        convalidationNumber: conv.convalidationNumber,
        errorClass: conv.errorClass,
        defectDescription: conv.defectDescription,
        requiredEvidence: conv.requiredEvidence,
        dueAtIso: conv.dueAt.toISOString(),
        status: 'RESPONDED',
        supplierResponseText: parsed.data.supplierResponseText,
        commissionDecisionNote: conv.commissionDecisionNote,
      });

      const [updated] = await db
        .update(precontractualConvalidations)
        .set({
          status: 'RESPONDED',
          supplierResponseText: parsed.data.supplierResponseText,
          supplierEvidenceRef: parsed.data.supplierEvidenceRef,
          respondedAt: now,
          sha256Hash,
        })
        .where(eq(precontractualConvalidations.id, conv.id))
        .returning();

      await recordAuditEvent({
        organizationId: conv.organizationId,
        processId: conv.processId,
        actorUserId: dbUser.id,
        action: 'PRECONTRACTUAL_CONVALIDATION_RESPONDED',
        entityType: 'precontractual_convalidations',
        entityId: String(conv.id),
        details: {
          convalidationNumber: conv.convalidationNumber,
          supplierEvidenceRef: parsed.data.supplierEvidenceRef,
          sha256Hash,
        },
      });

      res.json({ convalidation: updated });
    } catch (error: unknown) {
      console.error('Error en POST /api/precontractual/convalidations/:id/respond:', error);
      res.status(500).json({ error: 'No se pudo registrar la respuesta de convalidación.' });
    }
  },
);

const decideConvalidationSchema = z.object({
  decision: z.enum(['ACCEPTED', 'REJECTED_UNCORRECTED']),
  commissionDecisionNote: z.string().trim().min(8).max(1000),
});

precontractualRouter.post(
  '/convalidations/:convalidationId/decide',
  async (req: AuthRequest, res) => {
    try {
      const convalidationId = parsePositiveInt(req.params['convalidationId']);
      if (!convalidationId) {
        res.status(400).json({ error: 'Identificador de convalidación inválido.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const [conv] = await db
        .select()
        .from(precontractualConvalidations)
        .where(eq(precontractualConvalidations.id, convalidationId))
        .limit(1);
      if (!conv) {
        res.status(404).json({ error: 'Convalidación no encontrada.' });
        return;
      }

      const access = await resolveProcessAccess(dbUser.id, conv.processId);
      if (!access.allowed || !access.canManageCommission) {
        res.status(403).json({
          error: 'Solo la Comisión Técnica puede resolver una convalidación.',
        });
        return;
      }

      const parsed = decideConvalidationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Motiva la decisión de la Comisión Técnica.',
        });
        return;
      }

      const now = new Date();
      const sha256Hash = computeConvalidationSha256({
        processId: conv.processId,
        bidId: conv.bidId,
        convalidationNumber: conv.convalidationNumber,
        errorClass: conv.errorClass,
        defectDescription: conv.defectDescription,
        requiredEvidence: conv.requiredEvidence,
        dueAtIso: conv.dueAt.toISOString(),
        status: parsed.data.decision,
        supplierResponseText: conv.supplierResponseText,
        commissionDecisionNote: parsed.data.commissionDecisionNote,
      });

      const updated = await db.transaction(async (tx) => {
        const [decided] = await tx
          .update(precontractualConvalidations)
          .set({
            status: parsed.data.decision,
            commissionDecisionNote: parsed.data.commissionDecisionNote,
            decidedByUserId: dbUser.id,
            decidedAt: now,
            sha256Hash,
          })
          .where(eq(precontractualConvalidations.id, conv.id))
          .returning();

        if (parsed.data.decision === 'REJECTED_UNCORRECTED') {
          await tx
            .update(precontractualBids)
            .set({
              status: 'DISQUALIFIED',
              disqualificationReason: `Convalidación ${conv.convalidationNumber} rechazada: ${parsed.data.commissionDecisionNote}`,
              updatedAt: now,
            })
            .where(eq(precontractualBids.id, conv.bidId));
        } else {
          const remainingOpen = await tx
            .select({ id: precontractualConvalidations.id })
            .from(precontractualConvalidations)
            .where(
              and(
                eq(precontractualConvalidations.bidId, conv.bidId),
                inArray(precontractualConvalidations.status, ['REQUESTED', 'RESPONDED']),
              ),
            );
          if (remainingOpen.length === 0) {
            await tx
              .update(precontractualBids)
              .set({ status: 'QUALIFIED', updatedAt: now })
              .where(eq(precontractualBids.id, conv.bidId));
          }
        }

        return decided;
      });

      await recordAuditEvent({
        organizationId: conv.organizationId,
        processId: conv.processId,
        actorUserId: dbUser.id,
        action: 'PRECONTRACTUAL_CONVALIDATION_DECIDED',
        entityType: 'precontractual_convalidations',
        entityId: String(conv.id),
        details: {
          convalidationNumber: conv.convalidationNumber,
          decision: parsed.data.decision,
          sha256Hash,
        },
      });

      res.json({ convalidation: updated });
    } catch (error: unknown) {
      console.error('Error en POST /api/precontractual/convalidations/:id/decide:', error);
      res.status(500).json({ error: 'No se pudo resolver la convalidación.' });
    }
  },
);

// ============================================================================
// 5. ACTA DE CALIFICACIÓN Y RECOMENDACIÓN DE ADJUDICACIÓN / DESIERTO (Word .docx)
// ============================================================================

const issueQualificationActSchema = z.object({
  actNumber: z.string().trim().min(3).max(80),
  commissionChairName: z.string().trim().min(4).max(160),
  commissionMembers: z.array(z.string().trim().min(3).max(160)).min(1).max(8),
  recommendation: z.enum([
    'ADJUDICAR',
    'DECLARAR_DESIERTO_SIN_OFERTAS',
    'DECLARAR_DESIERTO_INHABILITADOS',
    'DECLARAR_DESIERTO_INCONVENIENTE',
    'CANCELAR_ART34',
  ]),
  recommendedBidId: z.number().int().positive().nullable().optional(),
  legalMotivation: z.string().trim().min(20).max(2000),
});

precontractualRouter.post(
  '/processes/:processId/qualification-act',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      if (!processId) {
        res.status(400).json({ error: 'Identificador de expediente inválido.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const access = await resolveProcessAccess(dbUser.id, processId);
      if (!access.allowed || !access.canManageCommission || !access.process) {
        res.status(403).json({
          error: 'Solo la Comisión Técnica puede emitir el Acta de Calificación y Recomendación.',
        });
        return;
      }

      const parsed = issueQualificationActSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Verifica los datos del Acta de Calificación.',
        });
        return;
      }

      const allBids = await db
        .select()
        .from(precontractualBids)
        .where(eq(precontractualBids.processId, processId))
        .orderBy(desc(precontractualBids.totalScore), precontractualBids.economicOfferUsd);

      const qualifiedBids = allBids.filter(
        (b) => b.status === 'QUALIFIED' || b.status === 'RECOMMENDED_AWARD',
      );

      let recommendedBid: (typeof allBids)[number] | null = null;
      if (parsed.data.recommendation === 'ADJUDICAR') {
        if (!parsed.data.recommendedBidId) {
          res.status(400).json({
            error: 'Selecciona la oferta habilitada recomendada para adjudicación.',
          });
          return;
        }
        recommendedBid = qualifiedBids.find((b) => b.id === parsed.data.recommendedBidId) ?? null;
        if (!recommendedBid) {
          res.status(409).json({
            error:
              'La oferta seleccionada no está habilitada (QUALIFIED). Califica y cierra sus convalidaciones antes de recomendar adjudicación.',
          });
          return;
        }
      }

      const sha256Hash = computeQualificationActSha256({
        processId,
        actNumber: parsed.data.actNumber.toUpperCase(),
        commissionChairName: parsed.data.commissionChairName,
        commissionMembers: parsed.data.commissionMembers,
        recommendation: parsed.data.recommendation,
        recommendedSupplierRuc: recommendedBid?.supplierRuc ?? null,
        recommendedAmountUsd: recommendedBid ? Number(recommendedBid.economicOfferUsd) : null,
        totalBidsReceived: allBids.length,
        totalBidsQualified: qualifiedBids.length,
        legalMotivation: parsed.data.legalMotivation,
      });

      const snapshot = allBids.map((b) => ({
        bidCode: b.bidCode,
        supplierRuc: b.supplierRuc,
        supplierName: b.supplierName,
        economicOfferUsd: Number(b.economicOfferUsd),
        totalScore: Number(b.totalScore),
        status: b.status,
      }));

      const now = new Date();
      const created = await db.transaction(async (tx) => {
        const [act] = await tx
          .insert(precontractualQualificationActs)
          .values({
            processId,
            organizationId: access.process!.organizationId,
            actNumber: parsed.data.actNumber.toUpperCase(),
            commissionChairName: parsed.data.commissionChairName,
            commissionMembersJson: parsed.data.commissionMembers,
            recommendation: parsed.data.recommendation,
            recommendedBidId: recommendedBid?.id ?? null,
            recommendedSupplierRuc: recommendedBid?.supplierRuc ?? null,
            recommendedSupplierName: recommendedBid?.supplierName ?? null,
            recommendedAmountUsd: recommendedBid?.economicOfferUsd ?? null,
            totalBidsReceived: allBids.length,
            totalBidsQualified: qualifiedBids.length,
            legalMotivation: parsed.data.legalMotivation,
            evaluationSnapshotJson: snapshot,
            sha256Hash,
            issuedByUserId: dbUser.id,
            issuedAt: now,
          })
          .returning();

        if (recommendedBid) {
          await tx
            .update(precontractualBids)
            .set({ status: 'RECOMMENDED_AWARD', updatedAt: now })
            .where(eq(precontractualBids.id, recommendedBid.id));

          await tx
            .update(processes)
            .set({
              awardedSupplierRuc: recommendedBid.supplierRuc,
              awardedSupplierName: recommendedBid.supplierName,
              updatedAt: now,
            })
            .where(eq(processes.id, processId));
        }

        return act;
      });

      await recordAuditEvent({
        organizationId: access.process.organizationId,
        processId,
        actorUserId: dbUser.id,
        action: 'PRECONTRACTUAL_QUALIFICATION_ACT_ISSUED',
        entityType: 'precontractual_qualification_acts',
        entityId: String(created.id),
        details: {
          actNumber: created.actNumber,
          recommendation: parsed.data.recommendation,
          recommendedSupplierRuc: recommendedBid?.supplierRuc ?? null,
          sha256Hash,
        },
      });

      res.status(201).json({ act: created });
    } catch (error: unknown) {
      console.error('Error en POST /api/precontractual/processes/:processId/qualification-act:', error);
      res.status(400).json({
        error: 'No se pudo emitir el Acta de Calificación (verifica que el número de acta no esté repetido).',
      });
    }
  },
);

precontractualRouter.get('/qualification-acts/:actId/docx', async (req: AuthRequest, res) => {
  try {
    const actId = parsePositiveInt(req.params['actId']);
    if (!actId) {
      res.status(400).json({ error: 'Identificador de acta inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const [act] = await db
      .select()
      .from(precontractualQualificationActs)
      .where(eq(precontractualQualificationActs.id, actId))
      .limit(1);
    if (!act) {
      res.status(404).json({ error: 'Acta de Calificación no encontrada.' });
      return;
    }

    const access = await resolveProcessAccess(dbUser.id, act.processId);
    if (!access.allowed || !access.process) {
      res.status(403).json({ error: 'No tienes permiso para descargar esta acta.' });
      return;
    }

    const snapshotLines =
      act.evaluationSnapshotJson.length === 0
        ? ['Sin ofertas recibidas.']
        : act.evaluationSnapshotJson.map((item, idx) => {
            const code = String(item['bidCode'] ?? '');
            const name = String(item['supplierName'] ?? '');
            const ruc = String(item['supplierRuc'] ?? '');
            const usd = Number(item['economicOfferUsd'] ?? 0).toFixed(2);
            const score = Number(item['totalScore'] ?? 0).toFixed(2);
            const st =
              BID_STATUS_LABELS[item['status'] as keyof typeof BID_STATUS_LABELS] ??
              String(item['status'] ?? '');
            return `${idx + 1}. ${code} · ${name} (RUC ${ruc}) · Oferta: USD ${usd} · Puntaje: ${score}/100 · Estado: ${st}`;
          });

    const bodyText = [
      'ACTA DE CALIFICACIÓN DE OFERTAS Y RECOMENDACIÓN DE LA COMISIÓN TÉCNICA',
      'Base legal: Art. 18 RGLOSNCP (Comisión Técnica), Arts. 32, 33 y 34 LOSNCP.',
      '',
      'Número de Acta: {{act_number}}',
      'Código de Proceso: {{proc_code}} · Objeto: {{proc_title}}',
      'Presupuesto Referencial: USD {{budget_usd}} · CPC: {{cpc_code}}',
      'Presidente de Comisión Técnica: {{chair_name}}',
      'Miembros Integrantes: {{members_list}}',
      'Fecha de Emisión: {{issued_at}}',
      '',
      '1. RESUMEN DE EVALUACIÓN DE OFERTAS',
      'Ofertas recibidas: {{received_count}} · Ofertas habilitadas: {{qualified_count}}',
      '{{snapshot_block}}',
      '',
      '2. RECOMENDACIÓN EXPRESA A LA MÁXIMA AUTORIDAD',
      'Resolución recomendada: {{recommendation_label}}',
      '{{award_block}}',
      '',
      '3. MOTIVACIÓN JURÍDICA Y TÉCNICA',
      '{{legal_motivation}}',
      '',
      '4. SELLO CRIPTOGRÁFICO DE INTEGRIDAD (SHA-256 CONTRATA 360)',
      '{{sha256}}',
    ].join('\n');

    const awardBlock = act.recommendedSupplierName
      ? `Oferente recomendado: ${act.recommendedSupplierName} (RUC ${act.recommendedSupplierRuc}) · Monto ofertado: USD ${Number(act.recommendedAmountUsd ?? 0).toFixed(2)}`
      : 'No aplica adjudicación conforme la causal legal motivada.';

    const docxBuffer = await buildCleanDocxBuffer({
      title: `Acta de Calificación ${act.actNumber}`,
      isoCode: act.actNumber,
      bodyText,
      values: {
        act_number: act.actNumber,
        proc_code: access.process.code,
        proc_title: access.process.title,
        budget_usd: Number(access.process.budgetUsd).toFixed(2),
        cpc_code: access.process.cpcCode,
        chair_name: act.commissionChairName,
        members_list: act.commissionMembersJson.join(', '),
        issued_at: act.issuedAt.toISOString(),
        received_count: String(act.totalBidsReceived),
        qualified_count: String(act.totalBidsQualified),
        snapshot_block: snapshotLines.join('\n'),
        recommendation_label: RECOMMENDATION_LABELS[act.recommendation],
        award_block: awardBlock,
        legal_motivation: act.legalMotivation,
        sha256: act.sha256Hash,
      },
    });

    const filename = sanitizeFileName(`Acta_Calificacion_${act.actNumber}`, '.docx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(docxBuffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/precontractual/qualification-acts/:actId/docx:', error);
    res.status(500).json({ error: 'No se pudo generar el Word del Acta de Calificación.' });
  }
});

const classifyConvalidationSchema = z.object({
  defectDescription: z.string().trim().max(2000).default(''),
});

// Helper de clasificación previa Art. 79 (para feedback inmediato en UI)
precontractualRouter.post('/classify-convalidation', async (req: AuthRequest, res) => {
  const parsed = classifyConvalidationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Descripción de observación demasiado extensa o inválida.' });
    return;
  }
  const result = classifyConvalidationDefect(parsed.data.defectDescription);
  res.json({
    ...result,
    label: CONVALIDATION_CLASS_LABELS[result.suggestedClass],
  });
});