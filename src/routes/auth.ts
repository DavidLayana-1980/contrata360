import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  areaCodeEnum,
  entitySizeModeEnum,
  organizationMemberships,
  organizations,
  processAccessGrants,
  processParticipants,
  processes,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { isFirebaseAdminConfigured } from '../lib/firebase-admin.ts';
import {
  hashPassword,
  signLocalSessionToken,
  verifyPassword,
} from '../lib/local-auth.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { assertUserCanAccessOrg, recordAuditEvent } from '../services/entitlements.ts';
import { lookupEcuadorIdentification } from '../services/ecuador-id-lookup.ts';
import { AREA_LABELS, evaluateParticipantAssignment } from '../services/sod-engine.ts';

export const authRouter = Router();

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function generateAccessCode(): string {
  const partA = crypto.randomBytes(2).toString('hex').toUpperCase();
  const partB = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `PRC-${partA}-${partB}`;
}

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

interface RedemptionResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
  processId?: number;
  processCode?: string;
  processTitle?: string;
  areaCode?: string;
  processRole?: string;
  warnings?: string[];
}

async function redeemProcessCodeForUser(
  rawCode: string,
  targetUser: typeof users.$inferSelect,
): Promise<RedemptionResult> {
  const code = normalizeCode(rawCode);
  const [grant] = await db
    .select()
    .from(processAccessGrants)
    .where(eq(processAccessGrants.accessCode, code))
    .limit(1);

  if (!grant) {
    return {
      ok: false,
      statusCode: 404,
      error: `El código de proceso "${code}" no existe. Verifica con el Administrador de tu entidad.`,
    };
  }

  if (!grant.isActive) {
    return {
      ok: false,
      statusCode: 410,
      error: 'Este código de acceso por proceso fue revocado por la entidad.',
    };
  }

  if (grant.expiresAt && grant.expiresAt.getTime() < Date.now()) {
    return {
      ok: false,
      statusCode: 410,
      error: 'Este código de acceso por proceso expiró. Solicita uno nuevo a Compras Públicas.',
    };
  }

  if (grant.redeemedByUserId && grant.redeemedByUserId !== targetUser.id) {
    return {
      ok: false,
      statusCode: 409,
      error: 'Este código de delegación ya fue canjeado por otro funcionario.',
    };
  }

  if (
    grant.invitedEmail &&
    grant.invitedEmail.trim().toLowerCase() !== targetUser.email.trim().toLowerCase()
  ) {
    return {
      ok: false,
      statusCode: 403,
      error: `Este código está restringido al correo institucional ${grant.invitedEmail}.`,
    };
  }

  const [proc] = await db
    .select()
    .from(processes)
    .where(eq(processes.id, grant.processId))
    .limit(1);

  if (!proc) {
    return { ok: false, statusCode: 404, error: 'El expediente asociado ya no existe.' };
  }

  const [org] = proc.organizationId
    ? await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, proc.organizationId))
        .limit(1)
    : [];

  const existingParticipants = await db
    .select({
      userId: processParticipants.userId,
      areaCode: processParticipants.areaCode,
      processRole: processParticipants.processRole,
    })
    .from(processParticipants)
    .where(eq(processParticipants.processId, proc.id));

  const alreadyAssignedSameArea = existingParticipants.some(
    (p) => p.userId === targetUser.id && p.areaCode === grant.areaCode,
  );

  let warnings: string[] = [];

  if (!alreadyAssignedSameArea) {
    const sodResult = evaluateParticipantAssignment({
      entitySizeMode: org?.entitySizeMode ?? 'STRICT_CORPORATE',
      budgetUsd: Number(proc.budgetUsd),
      targetUserId: targetUser.id,
      targetAreaCode: grant.areaCode,
      targetProcessRole: grant.processRole,
      existingParticipants,
      targetUserSercopCertNumber: targetUser.sercopCertNumber,
      targetUserSercopCertExpiresAt: targetUser.sercopCertExpiresAt,
    });

    if (!sodResult.allowed) {
      return {
        ok: false,
        statusCode: 409,
        error:
          sodResult.blockingReason ||
          'El código no puede canjearse porque genera un conflicto de Segregación de Funciones (NCI 401-01) en este expediente.',
      };
    }

    warnings = sodResult.warnings;

    await db.insert(processParticipants).values({
      processId: proc.id,
      userId: targetUser.id,
      areaCode: grant.areaCode,
      processRole: grant.processRole,
      hasVote: sodResult.effectiveHasVote,
      sodExceptionApproved: false,
      sodExceptionJustification: null,
    });
  }

  if (!grant.redeemedByUserId) {
    await db
      .update(processAccessGrants)
      .set({
        redeemedByUserId: targetUser.id,
        redeemedAt: new Date(),
      })
      .where(eq(processAccessGrants.id, grant.id));
  }

  await recordAuditEvent({
    organizationId: grant.organizationId,
    processId: proc.id,
    actorUserId: targetUser.id,
    actorAreaCode: grant.areaCode,
    action: 'PROCESS_ACCESS_GRANT_REDEEMED',
    entityType: 'process_access_grant',
    entityId: String(grant.id),
    details: {
      accessCode: grant.accessCode,
      areaCode: grant.areaCode,
      processRole: grant.processRole,
      processCode: proc.code,
    },
  });

  return {
    ok: true,
    processId: proc.id,
    processCode: proc.code,
    processTitle: proc.title,
    areaCode: grant.areaCode,
    processRole: grant.processRole,
    warnings,
  };
}

// ============================================================================
// CONFIGURACIÓN PÚBLICA Y VERIFICACIÓN DE CÉDULA / RUC EN EL SRI
// ============================================================================

authRouter.get('/config', (_req, res) => {
  res.json({
    appName: process.env['APP_NAME'] || 'Contrata 360',
    localAuthEnabled: true,
    googleSsoConfigured: isFirebaseAdminConfigured,
  });
});

authRouter.get('/lookup-id/:id', async (req, res) => {
  try {
    const rawId = String(req.params['id'] ?? '').replace(/\D/g, '');
    if (rawId.length !== 10 && rawId.length !== 13) {
      res.status(400).json({
        error: 'Ingresa una cédula de 10 dígitos o un RUC de 13 dígitos para verificar.',
      });
      return;
    }

    const result = await lookupEcuadorIdentification(rawId);
    res.json(result);
  } catch (error: unknown) {
    console.error('Error en GET /api/auth/lookup-id/:id:', error);
    res.status(502).json({
      error:
        'No se pudo consultar el servicio de verificación en este momento. Puedes ingresar los datos manualmente.',
    });
  }
});

// ============================================================================
// REGISTRO UNIFICADO CON 3 PORTALES DIFERENCIADOS
// ============================================================================

const registerSchema = z.object({
  portal: z.enum(['ENTITY_CONSOLE', 'SERVANT_PROCESS', 'SUPPLIER_PORTAL']),
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres.')
    .max(120, 'Contraseña demasiado extensa.'),
  fullName: z.string().trim().min(3, 'Ingresa tu nombre completo.').max(140),
  orgName: z.string().trim().max(160).optional(),
  ruc: z.string().trim().max(13).optional(),
  entitySizeMode: z.enum(entitySizeModeEnum.enumValues).optional(),
  areaCode: z.enum(areaCodeEnum.enumValues).optional(),
  jobTitle: z.string().trim().max(120).optional(),
  individualRole: z.string().trim().max(60).optional(),
  sercopCertNumber: z.string().trim().max(60).optional(),
  processAccessCode: z.string().trim().max(40).optional(),
  supplierKind: z.enum(['SUPPLIER', 'CONSULTANT']).optional(),
});

authRouter.post('/register', async (req, res) => {
  try {
    await ensureCatalogSeeded();
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Revisa los datos del formulario de registro.',
      });
      return;
    }

    const input = parsed.data;
    const normalizedEmail = input.email.toLowerCase();

    if (input.portal === 'ENTITY_CONSOLE') {
      if (!input.orgName || input.orgName.trim().length < 3) {
        res.status(400).json({ error: 'Ingresa el nombre oficial de la Entidad Pública.' });
        return;
      }
      if (!input.ruc || !/^\d{13}$/.test(input.ruc)) {
        res.status(400).json({ error: 'El RUC institucional debe tener exactamente 13 dígitos.' });
        return;
      }
    }

    if (input.portal === 'SUPPLIER_PORTAL') {
      if (!input.orgName || input.orgName.trim().length < 3) {
        res.status(400).json({
          error: 'Ingresa la razón social o nombre comercial del Proveedor / Consultora.',
        });
        return;
      }
      if (!input.ruc || !/^\d{13}$/.test(input.ruc)) {
        res.status(400).json({ error: 'El RUC del oferente debe tener exactamente 13 dígitos.' });
        return;
      }
    }

    const [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existingUser && (existingUser.passwordHash || !existingUser.uid.startsWith('invited:'))) {
      res.status(409).json({
        error: 'Ya existe una cuenta registrada con ese correo. Inicia sesión con tu contraseña.',
      });
      return;
    }

    if ((input.portal === 'ENTITY_CONSOLE' || input.portal === 'SUPPLIER_PORTAL') && input.ruc) {
      const targetOrgType = input.portal === 'ENTITY_CONSOLE' ? 'ENTITY' : 'SUPPLIER';
      const [existingOrg] = await db
        .select({ id: organizations.id, name: organizations.name })
        .from(organizations)
        .where(and(eq(organizations.ruc, input.ruc), eq(organizations.type, targetOrgType)))
        .limit(1);

      if (existingOrg) {
        res.status(409).json({
          error: `El RUC ${input.ruc} ya se encuentra registrado bajo "${existingOrg.name}". Si perteneces a esta organización, solicita al administrador que te asigne un rol o un código de delegación.`,
        });
        return;
      }
    }

    const defaultMode =
      input.portal === 'ENTITY_CONSOLE'
        ? 'ENTITY_MULTIAREA'
        : input.portal === 'SERVANT_PROCESS'
          ? 'INDIVIDUAL_SERVANT'
          : input.supplierKind === 'CONSULTANT'
            ? 'CONSULTANT_MULTI_RUC'
            : 'SUPPLIER';

    const passwordHash = hashPassword(input.password);
    let userRow: typeof users.$inferSelect;

    if (existingUser) {
      const [updated] = await db
        .update(users)
        .set({
          uid: `local:${crypto.randomUUID()}`,
          fullName: input.fullName,
          passwordHash,
          defaultMode,
          sercopCertNumber: input.sercopCertNumber || existingUser.sercopCertNumber,
          updatedAt: new Date(),
        })
        .where(eq(users.id, existingUser.id))
        .returning();
      userRow = updated;
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          uid: `local:${crypto.randomUUID()}`,
          email: normalizedEmail,
          fullName: input.fullName,
          passwordHash,
          defaultMode,
          sercopCertNumber: input.sercopCertNumber || null,
        })
        .returning();
      userRow = inserted;
    }

    let activeOrgId: number | null = null;
    let redirectedProcessId: number | null = null;
    let grantWarning: string | null = null;

    if (input.portal === 'ENTITY_CONSOLE' && input.orgName && input.ruc) {
      const [createdOrg] = await db
        .insert(organizations)
        .values({
          type: 'ENTITY',
          name: input.orgName.trim(),
          ruc: input.ruc.trim(),
          entitySizeMode: input.entitySizeMode ?? 'STRICT_CORPORATE',
          genEnabled: false,
          createdByUserId: userRow.id,
        })
        .returning();

      activeOrgId = createdOrg.id;

      await db.insert(organizationMemberships).values({
        organizationId: createdOrg.id,
        userId: userRow.id,
        areaCode: input.areaCode ?? 'COMPRAS_PUBLICAS',
        jobTitle: input.jobTitle?.trim() || 'Administrador Central de Contratación',
        isOrgAdmin: true,
        isActive: true,
      });

      await recordAuditEvent({
        organizationId: createdOrg.id,
        actorUserId: userRow.id,
        actorAreaCode: input.areaCode ?? 'COMPRAS_PUBLICAS',
        action: 'ENTITY_CONSOLE_REGISTERED',
        entityType: 'organization',
        entityId: String(createdOrg.id),
        details: { ruc: createdOrg.ruc, entitySizeMode: createdOrg.entitySizeMode },
      });
    } else if (input.portal === 'SUPPLIER_PORTAL' && input.orgName && input.ruc) {
      const [createdOrg] = await db
        .insert(organizations)
        .values({
          type: 'SUPPLIER',
          name: input.orgName.trim(),
          ruc: input.ruc.trim(),
          entitySizeMode: 'STRICT_CORPORATE',
          genEnabled: false,
          createdByUserId: userRow.id,
        })
        .returning();

      activeOrgId = createdOrg.id;

      await db.insert(organizationMemberships).values({
        organizationId: createdOrg.id,
        userId: userRow.id,
        areaCode: 'PROVEEDOR_GERENCIA',
        jobTitle:
          input.supplierKind === 'CONSULTANT'
            ? 'Consultor Multi-RUC'
            : 'Representante / Oferente',
        isOrgAdmin: true,
        isActive: true,
      });

      await recordAuditEvent({
        organizationId: createdOrg.id,
        actorUserId: userRow.id,
        action: 'SUPPLIER_PORTAL_REGISTERED',
        entityType: 'organization',
        entityId: String(createdOrg.id),
        details: { ruc: createdOrg.ruc, supplierKind: input.supplierKind ?? 'SUPPLIER' },
      });
    } else if (input.portal === 'SERVANT_PROCESS' && input.processAccessCode?.trim()) {
      const redemption = await redeemProcessCodeForUser(input.processAccessCode, userRow);
      if (!redemption.ok) {
        grantWarning = redemption.error ?? 'No se pudo canjear el código de proceso.';
      } else {
        redirectedProcessId = redemption.processId ?? null;
      }
    }

    const token = signLocalSessionToken({
      uid: userRow.uid,
      email: userRow.email,
      name: userRow.fullName,
    });

    res.status(201).json({
      token,
      user: {
        id: userRow.id,
        uid: userRow.uid,
        email: userRow.email,
        fullName: userRow.fullName,
        defaultMode: userRow.defaultMode,
      },
      defaultMode,
      activeOrgId,
      redirectedProcessId,
      activeRoleScope:
        input.portal === 'SERVANT_PROCESS'
          ? input.individualRole || 'ADMINISTRADOR_CONTRATO'
          : undefined,
      grantWarning,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/auth/register:', error);
    res.status(500).json({ error: 'No se pudo completar el registro. Intenta nuevamente.' });
  }
});

// ============================================================================
// INICIO DE SESIÓN (CORREO + CONTRASEÑA + CANJE OPCIONAL DE CÓDIGO)
// ============================================================================

const loginSchema = z.object({
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  password: z.string().min(1, 'Ingresa tu contraseña.'),
  portal: z.enum(['ENTITY_CONSOLE', 'SERVANT_PROCESS', 'SUPPLIER_PORTAL']).optional(),
  processAccessCode: z.string().trim().max(40).optional(),
});

authRouter.post('/login', async (req, res) => {
  try {
    await ensureCatalogSeeded();
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Credenciales inválidas.',
      });
      return;
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!userRow || !verifyPassword(parsed.data.password, userRow.passwordHash)) {
      res.status(401).json({
        error:
          'Correo o contraseña incorrectos. Si aún no tienes cuenta, utiliza la pestaña "Crear cuenta".',
      });
      return;
    }

    let redirectedProcessId: number | null = null;
    let grantWarning: string | null = null;

    if (parsed.data.processAccessCode?.trim()) {
      const redemption = await redeemProcessCodeForUser(parsed.data.processAccessCode, userRow);
      if (!redemption.ok) {
        grantWarning = redemption.error ?? 'No se pudo canjear el código de proceso.';
      } else {
        redirectedProcessId = redemption.processId ?? null;
      }
    }

    const memberships = await db
      .select({
        organizationId: organizationMemberships.organizationId,
        orgType: organizations.type,
      })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMemberships.userId, userRow.id),
          eq(organizationMemberships.isActive, true),
        ),
      );

    let resolvedMode = userRow.defaultMode;
    let activeOrgId: number | null = null;

    if (parsed.data.portal === 'ENTITY_CONSOLE') {
      const entityOrg = memberships.find((m) => m.orgType === 'ENTITY');
      if (entityOrg) {
        resolvedMode = 'ENTITY_MULTIAREA';
        activeOrgId = entityOrg.organizationId;
      }
    } else if (parsed.data.portal === 'SERVANT_PROCESS') {
      resolvedMode = 'INDIVIDUAL_SERVANT';
      activeOrgId = null;
    } else if (parsed.data.portal === 'SUPPLIER_PORTAL') {
      const supplierOrg = memberships.find((m) => m.orgType === 'SUPPLIER');
      resolvedMode =
        userRow.defaultMode === 'CONSULTANT_MULTI_RUC' ? 'CONSULTANT_MULTI_RUC' : 'SUPPLIER';
      activeOrgId = supplierOrg?.organizationId ?? null;
    } else if (memberships.length > 0) {
      activeOrgId = memberships[0].organizationId;
    }

    const token = signLocalSessionToken({
      uid: userRow.uid,
      email: userRow.email,
      name: userRow.fullName,
    });

    res.json({
      token,
      user: {
        id: userRow.id,
        uid: userRow.uid,
        email: userRow.email,
        fullName: userRow.fullName,
        defaultMode: userRow.defaultMode,
      },
      defaultMode: resolvedMode,
      activeOrgId,
      redirectedProcessId,
      grantWarning,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/auth/login:', error);
    res.status(500).json({ error: 'No se pudo iniciar sesión.' });
  }
});

// ============================================================================
// CANJEAR CÓDIGO DE ACCESO POR PROCESO (SESIÓN ACTIVA)
// ============================================================================

const redeemCodeSchema = z.object({
  accessCode: z.string().trim().min(5, 'Ingresa un código válido (ej. PRC-XXXX-YYYY).').max(40),
});

authRouter.post('/redeem-process-code', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = redeemCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Código de acceso inválido.',
      });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const result = await redeemProcessCodeForUser(parsed.data.accessCode, dbUser);
    if (!result.ok) {
      res.status(result.statusCode ?? 400).json({ error: result.error });
      return;
    }

    res.json({
      processId: result.processId,
      processCode: result.processCode,
      processTitle: result.processTitle,
      areaCode: result.areaCode,
      areaLabel: result.areaCode ? AREA_LABELS[result.areaCode] || result.areaCode : '',
      processRole: result.processRole,
      warnings: result.warnings ?? [],
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/auth/redeem-process-code:', error);
    res.status(500).json({ error: 'No se pudo canjear el código de delegación.' });
  }
});

// ============================================================================
// CONSOLA CENTRAL DE ROLES Y CÓDIGOS POR PROCESO (ENTIDAD PÚBLICA)
// ============================================================================

authRouter.get('/entity-roles/:orgId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const orgId = parsePositiveInt(req.params['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'ID de entidad inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes acceso a la consola de esta entidad.' });
      return;
    }

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org || org.type !== 'ENTITY') {
      res.status(404).json({ error: 'Entidad pública no encontrada.' });
      return;
    }

    const [members, orgProcesses, grants] = await Promise.all([
      db
        .select({
          membershipId: organizationMemberships.id,
          userId: users.id,
          fullName: users.fullName,
          email: users.email,
          sercopCertNumber: users.sercopCertNumber,
          hasPassword: users.passwordHash,
          areaCode: organizationMemberships.areaCode,
          jobTitle: organizationMemberships.jobTitle,
          isOrgAdmin: organizationMemberships.isOrgAdmin,
          isActive: organizationMemberships.isActive,
          createdAt: organizationMemberships.createdAt,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(eq(organizationMemberships.organizationId, orgId))
        .orderBy(desc(organizationMemberships.isOrgAdmin), asc(users.fullName)),

      db
        .select({
          id: processes.id,
          code: processes.code,
          title: processes.title,
          currentPhase: processes.currentPhase,
          currentAreaCode: processes.currentAreaCode,
          budgetUsd: processes.budgetUsd,
        })
        .from(processes)
        .where(eq(processes.organizationId, orgId))
        .orderBy(desc(processes.createdAt))
        .limit(50),

      db
        .select({
          id: processAccessGrants.id,
          processId: processAccessGrants.processId,
          processCode: processes.code,
          processTitle: processes.title,
          accessCode: processAccessGrants.accessCode,
          areaCode: processAccessGrants.areaCode,
          processRole: processAccessGrants.processRole,
          invitedEmail: processAccessGrants.invitedEmail,
          redeemedByUserId: processAccessGrants.redeemedByUserId,
          redeemedAt: processAccessGrants.redeemedAt,
          expiresAt: processAccessGrants.expiresAt,
          isActive: processAccessGrants.isActive,
          createdAt: processAccessGrants.createdAt,
        })
        .from(processAccessGrants)
        .innerJoin(processes, eq(processAccessGrants.processId, processes.id))
        .where(eq(processAccessGrants.organizationId, orgId))
        .orderBy(desc(processAccessGrants.createdAt))
        .limit(80),
    ]);

    res.json({
      organization: {
        id: org.id,
        name: org.name,
        ruc: org.ruc,
        entitySizeMode: org.entitySizeMode,
      },
      currentUserIsOrgAdmin: access.isOrgAdmin,
      members: members.map((m) => ({
        membershipId: m.membershipId,
        userId: m.userId,
        fullName: m.fullName,
        email: m.email,
        sercopCertNumber: m.sercopCertNumber,
        hasLocalPassword: Boolean(m.hasPassword),
        areaCode: m.areaCode,
        areaLabel: AREA_LABELS[m.areaCode] || m.areaCode,
        jobTitle: m.jobTitle,
        isOrgAdmin: m.isOrgAdmin,
        isActive: m.isActive,
        createdAt: m.createdAt.toISOString(),
      })),
      processes: orgProcesses.map((p) => ({
        ...p,
        budgetUsd: Number(p.budgetUsd),
      })),
      grants: grants.map((g) => ({
        ...g,
        areaLabel: AREA_LABELS[g.areaCode] || g.areaCode,
        redeemedAt: g.redeemedAt ? g.redeemedAt.toISOString() : null,
        expiresAt: g.expiresAt ? g.expiresAt.toISOString() : null,
        createdAt: g.createdAt.toISOString(),
      })),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/auth/entity-roles/:orgId:', error);
    res.status(500).json({ error: 'No se pudo cargar la consola de roles.' });
  }
});

const createMemberSchema = z.object({
  email: z.string().trim().email('Correo institucional inválido.'),
  fullName: z.string().trim().min(3, 'Ingresa el nombre del funcionario.').max(140),
  areaCode: z.enum(areaCodeEnum.enumValues),
  jobTitle: z.string().trim().max(120).optional(),
  isOrgAdmin: z.boolean().default(false),
  sercopCertNumber: z.string().trim().max(60).optional(),
  initialPassword: z
    .string()
    .min(8, 'La clave inicial debe tener al menos 8 caracteres.')
    .max(120)
    .optional(),
});

authRouter.post('/entity-roles/:orgId/members', requireAuth, async (req: AuthRequest, res) => {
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
        error: 'Solo un Administrador de la Entidad puede crear o asignar funcionarios.',
      });
      return;
    }

    const parsed = createMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos inválidos para registrar el funcionario.',
      });
      return;
    }

    const input = parsed.data;
    const normalizedEmail = input.email.toLowerCase();

    let [targetUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (!targetUser) {
      const hasPass = Boolean(input.initialPassword);
      const [inserted] = await db
        .insert(users)
        .values({
          uid: hasPass
            ? `local:${crypto.randomUUID()}`
            : `invited:${crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 24)}`,
          email: normalizedEmail,
          fullName: input.fullName,
          passwordHash: input.initialPassword ? hashPassword(input.initialPassword) : null,
          sercopCertNumber: input.sercopCertNumber || null,
          defaultMode: 'ENTITY_MULTIAREA',
        })
        .returning();
      targetUser = inserted;
    } else if (input.initialPassword && !targetUser.passwordHash) {
      const [updated] = await db
        .update(users)
        .set({
          passwordHash: hashPassword(input.initialPassword),
          fullName: targetUser.fullName || input.fullName,
          sercopCertNumber: input.sercopCertNumber || targetUser.sercopCertNumber,
          updatedAt: new Date(),
        })
        .where(eq(users.id, targetUser.id))
        .returning();
      targetUser = updated;
    }

    const [existingMembership] = await db
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, targetUser.id),
          eq(organizationMemberships.areaCode, input.areaCode),
        ),
      )
      .limit(1);

    if (existingMembership) {
      const [reactivated] = await db
        .update(organizationMemberships)
        .set({
          jobTitle: input.jobTitle?.trim() || existingMembership.jobTitle,
          isOrgAdmin: input.isOrgAdmin,
          isActive: true,
        })
        .where(eq(organizationMemberships.id, existingMembership.id))
        .returning();

      res.json({ membership: reactivated, updated: true });
      return;
    }

    const [createdMembership] = await db
      .insert(organizationMemberships)
      .values({
        organizationId: orgId,
        userId: targetUser.id,
        areaCode: input.areaCode,
        jobTitle: input.jobTitle?.trim() || AREA_LABELS[input.areaCode] || input.areaCode,
        isOrgAdmin: input.isOrgAdmin,
        isActive: true,
      })
      .returning();

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: dbUser.id,
      actorAreaCode: input.areaCode,
      action: 'ENTITY_MEMBER_PROVISIONED',
      entityType: 'organization_membership',
      entityId: String(createdMembership.id),
      details: {
        targetUserId: targetUser.id,
        email: targetUser.email,
        areaCode: input.areaCode,
        isOrgAdmin: input.isOrgAdmin,
      },
    });

    res.status(201).json({ membership: createdMembership });
  } catch (error: unknown) {
    console.error('Error en POST /api/auth/entity-roles/:orgId/members:', error);
    res.status(500).json({ error: 'No se pudo asignar el funcionario a la entidad.' });
  }
});

const updateMemberSchema = z.object({
  areaCode: z.enum(areaCodeEnum.enumValues).optional(),
  jobTitle: z.string().trim().max(120).optional(),
  isOrgAdmin: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

authRouter.patch(
  '/entity-roles/:orgId/members/:membershipId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const orgId = parsePositiveInt(req.params['orgId']);
      const membershipId = parsePositiveInt(req.params['membershipId']);
      if (!orgId || !membershipId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed || !access.isOrgAdmin) {
        res.status(403).json({
          error: 'Solo un Administrador de la Entidad puede modificar roles internos.',
        });
        return;
      }

      const parsed = updateMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos de actualización inválidos.' });
        return;
      }

      const [target] = await db
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, orgId),
          ),
        )
        .limit(1);

      if (!target) {
        res.status(404).json({ error: 'Membresía no encontrada en esta entidad.' });
        return;
      }

      const removingAdminPrivilege =
        target.isOrgAdmin &&
        target.isActive &&
        (parsed.data.isOrgAdmin === false || parsed.data.isActive === false);

      if (removingAdminPrivilege) {
        const activeAdmins = await db
          .select({ id: organizationMemberships.id })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, orgId),
              eq(organizationMemberships.isOrgAdmin, true),
              eq(organizationMemberships.isActive, true),
            ),
          );
        if (activeAdmins.length <= 1) {
          res.status(409).json({
            error: 'La entidad debe conservar al menos un Administrador Central activo.',
          });
          return;
        }
      }

      const [updated] = await db
        .update(organizationMemberships)
        .set({
          ...(parsed.data.areaCode !== undefined ? { areaCode: parsed.data.areaCode } : {}),
          ...(parsed.data.jobTitle !== undefined ? { jobTitle: parsed.data.jobTitle } : {}),
          ...(parsed.data.isOrgAdmin !== undefined ? { isOrgAdmin: parsed.data.isOrgAdmin } : {}),
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
        })
        .where(eq(organizationMemberships.id, membershipId))
        .returning();

      await recordAuditEvent({
        organizationId: orgId,
        actorUserId: dbUser.id,
        action: 'ENTITY_MEMBER_ROLE_UPDATED',
        entityType: 'organization_membership',
        entityId: String(membershipId),
        details: parsed.data,
      });

      res.json({ membership: updated });
    } catch (error: unknown) {
      console.error('Error en PATCH /api/auth/entity-roles/:orgId/members/:membershipId:', error);
      res.status(500).json({ error: 'No se pudo actualizar el rol del funcionario.' });
    }
  },
);

const createProcessGrantSchema = z.object({
  processId: z.number().int().positive(),
  areaCode: z.enum(areaCodeEnum.enumValues),
  processRole: z.string().trim().min(3, 'Indica el rol dentro del expediente.').max(140),
  invitedEmail: z.string().trim().email('Correo restringido inválido.').optional().or(z.literal('')),
  expiresInDays: z.number().int().min(1).max(180).default(15),
});

authRouter.post(
  '/entity-roles/:orgId/process-grants',
  requireAuth,
  async (req: AuthRequest, res) => {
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
          error: 'Solo un Administrador de la Entidad puede emitir códigos de acceso por proceso.',
        });
        return;
      }

      const parsed = createProcessGrantSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Datos inválidos para generar el código.',
        });
        return;
      }

      const [proc] = await db
        .select()
        .from(processes)
        .where(and(eq(processes.id, parsed.data.processId), eq(processes.organizationId, orgId)))
        .limit(1);

      if (!proc) {
        res.status(404).json({ error: 'Expediente no encontrado en esta entidad.' });
        return;
      }

      const accessCode = generateAccessCode();
      const expiresAt = new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000);

      const [created] = await db
        .insert(processAccessGrants)
        .values({
          processId: proc.id,
          organizationId: orgId,
          accessCode,
          areaCode: parsed.data.areaCode,
          processRole: parsed.data.processRole,
          invitedEmail: parsed.data.invitedEmail ? parsed.data.invitedEmail.toLowerCase() : null,
          createdByUserId: dbUser.id,
          expiresAt,
          isActive: true,
        })
        .returning();

      await recordAuditEvent({
        organizationId: orgId,
        processId: proc.id,
        actorUserId: dbUser.id,
        actorAreaCode: parsed.data.areaCode,
        action: 'PROCESS_ACCESS_GRANT_CREATED',
        entityType: 'process_access_grant',
        entityId: String(created.id),
        details: {
          accessCode: created.accessCode,
          areaCode: created.areaCode,
          processRole: created.processRole,
          invitedEmail: created.invitedEmail,
          expiresAt: expiresAt.toISOString(),
        },
      });

      res.status(201).json({ grant: created });
    } catch (error: unknown) {
      console.error('Error en POST /api/auth/entity-roles/:orgId/process-grants:', error);
      res.status(500).json({ error: 'No se pudo emitir el código de acceso por proceso.' });
    }
  },
);

authRouter.patch(
  '/entity-roles/:orgId/process-grants/:grantId/revoke',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const orgId = parsePositiveInt(req.params['orgId']);
      const grantId = parsePositiveInt(req.params['grantId']);
      if (!orgId || !grantId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed || !access.isOrgAdmin) {
        res.status(403).json({
          error: 'Solo un Administrador de la Entidad puede revocar códigos de proceso.',
        });
        return;
      }

      const [updated] = await db
        .update(processAccessGrants)
        .set({ isActive: false })
        .where(
          and(
            eq(processAccessGrants.id, grantId),
            eq(processAccessGrants.organizationId, orgId),
          ),
        )
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Código de proceso no encontrado.' });
        return;
      }

      await recordAuditEvent({
        organizationId: orgId,
        processId: updated.processId,
        actorUserId: dbUser.id,
        action: 'PROCESS_ACCESS_GRANT_REVOKED',
        entityType: 'process_access_grant',
        entityId: String(grantId),
        details: { accessCode: updated.accessCode },
      });

      res.json({ grant: updated });
    } catch (error: unknown) {
      console.error(
        'Error en PATCH /api/auth/entity-roles/:orgId/process-grants/:grantId/revoke:',
        error,
      );
      res.status(500).json({ error: 'No se pudo revocar el código.' });
    }
  },
);