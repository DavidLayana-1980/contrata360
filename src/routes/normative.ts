import { Router } from 'express';
import { and, asc, eq, ilike, or } from 'drizzle-orm';
import { z } from 'zod';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import { db } from '../db/index.ts';
import {
  cpcCatalog,
  normativeRules,
  organizations,
  processes,
  processParticipants,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { assertUserCanAccessOrg, recordAuditEvent } from '../services/entitlements.ts';
import {
  buildAnnualRadarReport,
  evaluateGenEligibility,
  getCurrentNormativeVersion,
  runProcedureSimulation,
  SERCOP_04_RETENTION_THRESHOLD_USD,
} from '../services/normative-engine.ts';

export const normativeRouter = Router();
normativeRouter.use(requireAuth);

const phaseSchema = z.enum(['PREPARATORIA', 'PRECONTRACTUAL', 'CONTRACTUAL', 'CIERRE_EVALUACION']);
const procedureSchema = z.enum([
  'CATALOGO_ELECTRONICO',
  'INFIMA_CUANTIA',
  'SUBASTA_INVERSA',
  'LICITACION',
  'CONCURSO_CONSULTORIA',
  'GIRO_ESPECIFICO_NEGOCIO',
  'REGIMEN_ESPECIAL',
]);
const levelSchema = z.enum(['LEGAL', 'INTERNAL_POLICY', 'BEST_PRACTICE']);

const createCpcSchema = z.object({
  code: z.string().regex(/^\d{9}$/, 'El código CPC Nivel 9 debe tener exactamente 9 dígitos numéricos.'),
  description: z.string().trim().min(5).max(240),
  isCatalogoElectronico: z.boolean().default(false),
  isRestricted: z.boolean().default(false),
  requiresDesbloqueoFlow: z.boolean().default(false),
  isNormalized: z.boolean().default(true),
  isConsultoria: z.boolean().default(false),
});

const simulateSchema = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  objectType: z.enum(['BIENES', 'SERVICIOS', 'CONSULTORIA', 'OBRA']),
  isNormalized: z.boolean().default(true),
  budgetUsd: z.number().positive().max(1_000_000_000),
  cpcCode: z
    .string()
    .trim()
    .regex(/^\d{5,9}$/, 'El CPC debe contener entre 5 y 9 dígitos numéricos.')
    .nullable()
    .optional()
    .or(z.literal('')),
  wantsGen: z.boolean().default(false),
  fiscalYear: z.number().int().min(2024).max(2035).default(new Date().getFullYear()),
  proposedSupplierRuc: z
    .string()
    .trim()
    .regex(/^\d{13}$/, 'El RUC del proveedor debe tener 13 dígitos.')
    .nullable()
    .optional()
    .or(z.literal('')),
});

const updateGenWhitelistSchema = z.object({
  organizationId: z.number().int().positive(),
  genEnabled: z.boolean(),
  genSercopResolution: z.string().trim().max(120).nullable().optional(),
  genReglamentoPublishedAt: z.string().datetime().nullable().optional(),
  genAllowedCpcs: z.array(z.string().regex(/^\d{9}$/, 'Cada CPC GEN debe ser Nivel 9 (9 dígitos).')).max(300),
});

const createRadarEntrySchema = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(4).max(180),
  cpcCode: z.string().regex(/^\d{9}$/, 'El código CPC Nivel 9 debe tener 9 dígitos.'),
  procedureType: procedureSchema,
  budgetUsd: z.number().positive().max(1_000_000_000),
  fiscalYear: z.number().int().min(2024).max(2035).default(new Date().getFullYear()),
  isGenProcess: z.boolean().default(false),
  awardedSupplierRuc: z
    .string()
    .trim()
    .regex(/^\d{13}$/, 'El RUC debe tener 13 dígitos.')
    .nullable()
    .optional()
    .or(z.literal('')),
  awardedSupplierName: z.string().trim().max(160).nullable().optional(),
});

// GET /api/normative/rules — Referente normativo literal versionado
normativeRouter.get('/rules', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const version = await getCurrentNormativeVersion();
    if (!version) {
      res.json({ version: null, rules: [] });
      return;
    }

    const conditions = [eq(normativeRules.normativeVersionId, version.id)];

    const phaseParsed = phaseSchema.safeParse(req.query['phase']);
    if (phaseParsed.success) {
      conditions.push(eq(normativeRules.phase, phaseParsed.data));
    }

    const procParsed = procedureSchema.safeParse(req.query['procedureType']);
    if (procParsed.success) {
      conditions.push(eq(normativeRules.procedureType, procParsed.data));
    }

    const levelParsed = levelSchema.safeParse(req.query['level']);
    if (levelParsed.success) {
      conditions.push(eq(normativeRules.level, levelParsed.data));
    }

    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(normativeRules.ruleCode, pattern),
          ilike(normativeRules.citation, pattern),
          ilike(normativeRules.literalText, pattern),
          ilike(normativeRules.whatProceeds, pattern),
          ilike(normativeRules.whatDoesNotProceed, pattern),
        )!,
      );
    }

    const rules = await db
      .select()
      .from(normativeRules)
      .where(and(...conditions))
      .orderBy(asc(normativeRules.id));

    res.json({
      version: {
        id: version.id,
        code: version.code,
        title: version.title,
        effectiveFrom: version.effectiveFrom.toISOString(),
        summary: version.summary,
      },
      rules,
    });
  } catch (error) {
    console.error('Error in GET /api/normative/rules:', error);
    res.status(500).json({ error: 'No se pudo consultar el referente normativo.' });
  }
});

// GET /api/normative/cpcs — Buscador Asistente CPC Nivel 9
normativeRouter.get('/cpcs', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);

    const orgIdRaw = req.query['orgId'];
    let orgGenCpcs: string[] = [];
    if (typeof orgIdRaw === 'string' && /^\d+$/.test(orgIdRaw)) {
      const orgId = Number(orgIdRaw);
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la organización indicada.' });
        return;
      }
      const [org] = await db
        .select({ genAllowedCpcs: organizations.genAllowedCpcs })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      orgGenCpcs = org?.genAllowedCpcs ?? [];
    }

    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    const filter = typeof req.query['filter'] === 'string' ? req.query['filter'] : 'ALL';

    const conditions = [];
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(cpcCatalog.code, pattern),
          ilike(cpcCatalog.parentCode5, pattern),
          ilike(cpcCatalog.description, pattern),
        )!,
      );
    }
    if (filter === 'CATALOGO') {
      conditions.push(eq(cpcCatalog.isCatalogoElectronico, true));
    } else if (filter === 'RESTRICTED') {
      conditions.push(eq(cpcCatalog.isRestricted, true));
    } else if (filter === 'CONSULTORIA') {
      conditions.push(eq(cpcCatalog.isConsultoria, true));
    }

    const rows = await db
      .select()
      .from(cpcCatalog)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(cpcCatalog.code))
      .limit(100);

    const genSet = new Set(orgGenCpcs);
    const enriched = rows
      .map((r) => ({
        ...r,
        inActiveOrgGenWhitelist: genSet.has(r.code),
      }))
      .filter((r) => (filter === 'GEN_ALLOWED' ? r.inActiveOrgGenWhitelist : true));

    res.json({ cpcs: enriched });
  } catch (error) {
    console.error('Error in GET /api/normative/cpcs:', error);
    res.status(500).json({ error: 'No se pudo consultar el catálogo CPC Nivel 9.' });
  }
});

// POST /api/normative/cpcs — Registrar un CPC Nivel 9 adicional en el catálogo
normativeRouter.post('/cpcs', async (req: AuthRequest, res) => {
  try {
    const parsed = createCpcSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de CPC inválidos.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const input = parsed.data;
    const parentCode5 = input.code.slice(0, 5);

    const [saved] = await db
      .insert(cpcCatalog)
      .values({
        code: input.code,
        parentCode5,
        description: input.description,
        isCatalogoElectronico: input.isCatalogoElectronico,
        isRestricted: input.isRestricted,
        requiresDesbloqueoFlow: input.isCatalogoElectronico ? true : input.requiresDesbloqueoFlow,
        isNormalized: input.isConsultoria ? false : input.isNormalized,
        isConsultoria: input.isConsultoria,
      })
      .onConflictDoUpdate({
        target: cpcCatalog.code,
        set: {
          description: input.description,
          isCatalogoElectronico: input.isCatalogoElectronico,
          isRestricted: input.isRestricted,
          requiresDesbloqueoFlow: input.isCatalogoElectronico ? true : input.requiresDesbloqueoFlow,
          isNormalized: input.isConsultoria ? false : input.isNormalized,
          isConsultoria: input.isConsultoria,
          updatedAt: new Date(),
        },
      })
      .returning();

    await recordAuditEvent({
      actorUserId: dbUser.id,
      action: 'CPC_CATALOG_UPSERTED',
      entityType: 'cpc_catalog',
      entityId: saved.code,
      details: {
        code: saved.code,
        isCatalogoElectronico: saved.isCatalogoElectronico,
        isRestricted: saved.isRestricted,
      },
    });

    res.status(201).json({ cpc: saved });
  } catch (error) {
    console.error('Error in POST /api/normative/cpcs:', error);
    res.status(500).json({ error: 'No se pudo registrar el código CPC.' });
  }
});

// POST /api/normative/simulate — Simulador determinista de procedimiento, GEN, fraccionamiento y recurrencia
normativeRouter.post('/simulate', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const parsed = simulateSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Parámetros de simulación inválidos.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const input = parsed.data;
    const orgId = input.organizationId ?? null;

    if (orgId !== null) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la organización indicada.' });
        return;
      }
    }

    const result = await runProcedureSimulation({
      userId: dbUser.id,
      organizationId: orgId,
      objectType: input.objectType,
      isNormalized: input.isNormalized,
      budgetUsd: input.budgetUsd,
      cpcCode: input.cpcCode || null,
      wantsGen: input.wantsGen,
      fiscalYear: input.fiscalYear,
      proposedSupplierRuc: input.proposedSupplierRuc || null,
    });

    res.json(result);
  } catch (error) {
    console.error('Error in POST /api/normative/simulate:', error);
    res.status(500).json({ error: 'No se pudo ejecutar el simulador normativo.' });
  }
});

// GET /api/normative/gen-status — Estado de Gobierno GEN de la entidad activa
normativeRouter.get('/gen-status', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const orgIdRaw = req.query['orgId'];
    const cpcCode = typeof req.query['cpcCode'] === 'string' ? req.query['cpcCode'].trim() : null;

    if (typeof orgIdRaw !== 'string' || !/^\d+$/.test(orgIdRaw)) {
      res.status(400).json({ error: 'Debes indicar una entidad contratante válida.' });
      return;
    }
    const orgId = Number(orgIdRaw);
    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes acceso a esta entidad.' });
      return;
    }

    const [org] = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        ruc: organizations.ruc,
        type: organizations.type,
        genEnabled: organizations.genEnabled,
        genSercopResolution: organizations.genSercopResolution,
        genReglamentoPublishedAt: organizations.genReglamentoPublishedAt,
        genAllowedCpcs: organizations.genAllowedCpcs,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) {
      res.status(404).json({ error: 'Organización no encontrada.' });
      return;
    }

    const evaluation = await evaluateGenEligibility(orgId, cpcCode);
    res.json({
      organization: {
        ...org,
        genReglamentoPublishedAt: org.genReglamentoPublishedAt?.toISOString() ?? null,
      },
      evaluation,
    });
  } catch (error) {
    console.error('Error in GET /api/normative/gen-status:', error);
    res.status(500).json({ error: 'No se pudo consultar el gobierno GEN.' });
  }
});

// PUT /api/normative/gen-whitelist — Actualizar resolución, reglamento 30 días y lista blanca CPC Nivel 9
normativeRouter.put('/gen-whitelist', async (req: AuthRequest, res) => {
  try {
    const parsed = updateGenWhitelistSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de gobierno GEN inválidos.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const input = parsed.data;
    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({ error: 'Solo el administrador institucional puede modificar la lista blanca GEN.' });
      return;
    }

    const uniqueCpcs = Array.from(new Set(input.genAllowedCpcs));
    const canBeEnabled =
      input.genEnabled &&
      Boolean(input.genSercopResolution) &&
      Boolean(input.genReglamentoPublishedAt) &&
      uniqueCpcs.length > 0;

    const [updated] = await db
      .update(organizations)
      .set({
        genEnabled: canBeEnabled,
        genSercopResolution: input.genSercopResolution ?? null,
        genReglamentoPublishedAt: input.genReglamentoPublishedAt
          ? new Date(input.genReglamentoPublishedAt)
          : null,
        genAllowedCpcs: uniqueCpcs,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, input.organizationId))
      .returning();

    await recordAuditEvent({
      organizationId: input.organizationId,
      actorUserId: dbUser.id,
      action: 'GEN_WHITELIST_UPDATED',
      entityType: 'organizations',
      entityId: String(input.organizationId),
      details: {
        genEnabled: updated.genEnabled,
        resolution: updated.genSercopResolution,
        cpcCount: updated.genAllowedCpcs.length,
      },
    });

    res.json({
      organization: {
        id: updated.id,
        name: updated.name,
        genEnabled: updated.genEnabled,
        genSercopResolution: updated.genSercopResolution,
        genReglamentoPublishedAt: updated.genReglamentoPublishedAt?.toISOString() ?? null,
        genAllowedCpcs: updated.genAllowedCpcs,
      },
    });
  } catch (error) {
    console.error('Error in PUT /api/normative/gen-whitelist:', error);
    res.status(500).json({ error: 'No se pudo actualizar la configuración GEN.' });
  }
});

// GET /api/normative/radar — Radar anual Anti-Fraccionamiento y Recurrencia DE 193
normativeRouter.get('/radar', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const orgIdRaw = req.query['orgId'];
    let orgId: number | null = null;

    if (typeof orgIdRaw === 'string' && /^\d+$/.test(orgIdRaw)) {
      orgId = Number(orgIdRaw);
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la organización indicada.' });
        return;
      }
    }

    const yearRaw = req.query['fiscalYear'];
    const fiscalYear =
      typeof yearRaw === 'string' && /^20\d{2}$/.test(yearRaw)
        ? Number(yearRaw)
        : new Date().getFullYear();

    const report = await buildAnnualRadarReport({
      userId: dbUser.id,
      organizationId: orgId,
      fiscalYear,
    });

    res.json(report);
  } catch (error) {
    console.error('Error in GET /api/normative/radar:', error);
    res.status(500).json({ error: 'No se pudo generar el radar anti-fraccionamiento.' });
  }
});

// POST /api/normative/radar/entries — Registrar compra/proceso del año fiscal para monitoreo de fraccionamiento y recurrencia
normativeRouter.post('/radar/entries', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const parsed = createRadarEntrySchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Datos de registro de compra inválidos.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const input = parsed.data;
    const orgId = input.organizationId ?? null;

    if (orgId !== null) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la organización indicada.' });
        return;
      }
    }

    // Validar carril GEN si la compra intenta registrarse como GEN
    if (input.isGenProcess || input.procedureType === 'GIRO_ESPECIFICO_NEGOCIO') {
      const genCheck = await evaluateGenEligibility(orgId, input.cpcCode);
      if (!genCheck.allowed) {
        res.status(400).json({
          error: `Bloqueo GEN: ${genCheck.blockingReasons.join(' ')}`,
        });
        return;
      }
    }

    const currentVersion = await getCurrentNormativeVersion();
    if (!currentVersion) {
      res.status(500).json({ error: 'No existe versión normativa vigente configurada.' });
      return;
    }

    const code = `RAD-${input.fiscalYear}-${Date.now().toString(36).toUpperCase()}`;

    const [created] = await db
      .insert(processes)
      .values({
        organizationId: orgId,
        ownerUserId: dbUser.id,
        code,
        title: input.title,
        objectDescription: input.title,
        procedureType: input.procedureType,
        normativeVersionId: currentVersion.id,
        cpcCode: input.cpcCode,
        budgetUsd: input.budgetUsd.toFixed(2),
        fiscalYear: input.fiscalYear,
        isGenProcess: input.isGenProcess || input.procedureType === 'GIRO_ESPECIFICO_NEGOCIO',
        awardedSupplierRuc: input.awardedSupplierRuc || null,
        awardedSupplierName: input.awardedSupplierName?.trim() || null,
        requiresSercop04Retention: input.budgetUsd >= SERCOP_04_RETENTION_THRESHOLD_USD,
      })
      .returning();

    // Registrar al usuario actual como participante interviniente para el Radar de Recurrencia DE 193
    await db
      .insert(processParticipants)
      .values({
        processId: created.id,
        userId: dbUser.id,
        areaCode: 'REQUIRENTE',
        processRole: 'Servidor interviniente',
        hasVote: true,
      })
      .onConflictDoNothing();

    await recordAuditEvent({
      organizationId: orgId,
      processId: created.id,
      actorUserId: dbUser.id,
      action: 'RADAR_PROCESS_LOGGED',
      entityType: 'processes',
      entityId: String(created.id),
      details: {
        code: created.code,
        cpcCode: created.cpcCode,
        procedureType: created.procedureType,
        budgetUsd: input.budgetUsd,
        awardedSupplierRuc: created.awardedSupplierRuc,
      },
    });

    res.status(201).json({ process: created });
  } catch (error) {
    console.error('Error in POST /api/normative/radar/entries:', error);
    res.status(500).json({ error: 'No se pudo registrar el proceso en el radar anual.' });
  }
});