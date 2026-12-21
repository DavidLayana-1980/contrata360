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
  tenantConfigurations,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { appConfig, isEntityPortalEnabledServer } from '../lib/config.ts';
import { isFirebaseAdminConfigured } from '../lib/firebase-admin.ts';
import {
  clearSessionCookie,
  createPersistedSession,
  extractCookieToken,
  hashPassword,
  revokeAllUserSessions,
  revokeSessionByJti,
  verifyPassword,
  verifyPersistedSession,
} from '../lib/local-auth.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { authRateLimit, sriLookupRateLimit } from '../middleware/security.ts';
import { assertUserCanAccessOrg, recordAuditEvent } from '../services/entitlements.ts';
import {
  inspectEcuadorIdStructure,
  lookupEcuadorIdentification,
} from '../services/ecuador-id-lookup.ts';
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

function normalizeDigits(raw: string | undefined): string {
  return (raw ?? '').replace(/\D/g, '');
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; cause?: { code?: unknown } };
  return record.code === '23505' || record.cause?.code === '23505';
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

  const txOutcome = await db.transaction(
    async (
      tx,
    ): Promise<
      RedemptionResult & {
        auditPayload?: {
          orgId: number;
          processId: number;
          grantId: number;
          accessCode: string;
          areaCode: (typeof areaCodeEnum.enumValues)[number];
          processRole: string;
          processCode: string;
        };
      }
    > => {
      const [grant] = await tx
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

      const [proc] = await tx
        .select()
        .from(processes)
        .where(eq(processes.id, grant.processId))
        .limit(1);

      if (!proc) {
        return { ok: false, statusCode: 404, error: 'El expediente asociado ya no existe.' };
      }

      const [org] = proc.organizationId
        ? await tx
            .select()
            .from(organizations)
            .where(eq(organizations.id, proc.organizationId))
            .limit(1)
        : [];

      const existingParticipants = await tx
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

        await tx.insert(processParticipants).values({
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
        await tx
          .update(processAccessGrants)
          .set({
            redeemedByUserId: targetUser.id,
            redeemedAt: new Date(),
          })
          .where(eq(processAccessGrants.id, grant.id));
      }

      return {
        ok: true,
        processId: proc.id,
        processCode: proc.code,
        processTitle: proc.title,
        areaCode: grant.areaCode,
        processRole: grant.processRole,
        warnings,
        auditPayload: {
          orgId: grant.organizationId,
          processId: proc.id,
          grantId: grant.id,
          accessCode: grant.accessCode,
          areaCode: grant.areaCode,
          processRole: grant.processRole,
          processCode: proc.code,
        },
      };
    },
  );

  if (txOutcome.ok && txOutcome.auditPayload) {
    const ap = txOutcome.auditPayload;
    await recordAuditEvent({
      organizationId: ap.orgId,
      processId: ap.processId,
      actorUserId: targetUser.id,
      actorAreaCode: ap.areaCode,
      action: 'PROCESS_ACCESS_GRANT_REDEEMED',
      entityType: 'process_access_grant',
      entityId: String(ap.grantId),
      details: {
        accessCode: ap.accessCode,
        areaCode: ap.areaCode,
        processRole: ap.processRole,
        processCode: ap.processCode,
      },
    });
  }

  return txOutcome;
}

// ============================================================================
// CONFIGURACIÓN PÚBLICA, SESIÓN ACTIVA Y VERIFICACIÓN SRI
// ============================================================================

authRouter.get('/config', (_req, res) => {
  res.json({
    appName: appConfig.appName,
    localAuthEnabled: true,
    googleSsoConfigured: isFirebaseAdminConfigured,
    entityPortalEnabled: isEntityPortalEnabledServer(),
  });
});

// Restaura la sesión autenticada desde cookie HttpOnly al recargar el navegador (F5)
authRouter.get('/session', async (req, res) => {
  try {
    const cookieToken = extractCookieToken(req);
    if (!cookieToken) {
      res.status(200).json({ authenticated: false, user: null });
      return;
    }

    const verified = await verifyPersistedSession(cookieToken);
    const [userRow] = await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        cedula: users.cedula,
        fullName: users.fullName,
        defaultMode: users.defaultMode,
      })
      .from(users)
      .where(eq(users.uid, verified.uid))
      .limit(1);

    if (!userRow) {
      clearSessionCookie(req, res);
      res.status(200).json({ authenticated: false, user: null });
      return;
    }

    res.json({
      authenticated: true,
      user: userRow,
      entityPortalEnabled: isEntityPortalEnabledServer(),
    });
  } catch {
    clearSessionCookie(req, res);
    res.status(200).json({ authenticated: false, user: null });
  }
});

authRouter.post('/logout', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const token =
      authHeader?.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : extractCookieToken(req);

    if (token && token.startsWith('local.')) {
      try {
        const verified = await verifyPersistedSession(token);
        if (verified.jti) {
          await revokeSessionByJti(verified.jti);
        }
      } catch {
        // Sesión ya vencida o inválida; igualmente limpiamos cookie
      }
    }

    clearSessionCookie(req, res);
    res.json({ ok: true });
  } catch {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  }
});

authRouter.post('/logout-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    await revokeAllUserSessions(dbUser.id);
    clearSessionCookie(req, res);

    await recordAuditEvent({
      actorUserId: dbUser.id,
      action: 'ALL_SESSIONS_REVOKED',
      entityType: 'users',
      entityId: String(dbUser.id),
      details: { reason: 'user_requested_global_logout' },
    });

    res.json({ ok: true, message: 'Todas las sesiones activas fueron cerradas correctamente.' });
  } catch (error: unknown) {
    console.error('Error en POST /api/auth/logout-all:', error);
    res.status(500).json({ error: 'No se pudieron revocar las sesiones activas.' });
  }
});

authRouter.get('/lookup-id/:id', sriLookupRateLimit, async (req, res) => {
  try {
    const rawId = normalizeDigits(String(req.params['id'] ?? ''));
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
// REGISTRO UNIFICADO CON 3 PORTALES DIFERENCIADOS + CÉDULA OBLIGATORIA + ACID
// ============================================================================

const registerSchema = z.object({
  portal: z.enum(['ENTITY_CONSOLE', 'SERVANT_PROCESS', 'SUPPLIER_PORTAL']),
  cedula: z
    .string()
    .trim()
    .transform((v) => normalizeDigits(v))
    .refine((v) => /^\d{10}$/.test(v), 'Ingresa tu cédula ecuatoriana de 10 dígitos.'),
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres.')
    .max(120, 'Contraseña demasiado extensa.'),
  fullName: z.string().trim().min(3, 'Ingresa tu nombre completo.').max(140),
  orgName: z.string().trim().max(160).optional(),
  ruc: z
    .string()
    .trim()
    .transform((v) => normalizeDigits(v))
    .optional(),
  entitySizeMode: z.enum(entitySizeModeEnum.enumValues).optional(),
  areaCode: z.enum(areaCodeEnum.enumValues).optional(),
  jobTitle: z.string().trim().max(120).optional(),
  individualRole: z.string().trim().max(60).optional(),
  sercopCertNumber: z.string().trim().max(60).optional(),
  processAccessCode: z.string().trim().max(40).optional(),
  supplierKind: z.enum(['SUPPLIER', 'CONSULTANT']).optional(),
});

authRouter.post('/register', authRateLimit, async (req, res) => {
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

    if (input.portal === 'ENTITY_CONSOLE' && !isEntityPortalEnabledServer()) {
      res.status(403).json({
        error:
          'El portal institucional de Entidades Públicas se encuentra deshabilitado en este entorno. Ingresa por Funcionarios por Proceso o Oferentes y Proveedores.',
      });
      return;
    }

    const cedulaCheck = inspectEcuadorIdStructure(input.cedula);
    if (!cedulaCheck.validChecksum) {
      res.status(400).json({
        error:
          'La cédula ingresada no supera la validación del dígito verificador ecuatoriano. Verifica los 10 dígitos.',
      });
      return;
    }

    const normalizedEmail = input.email.toLowerCase();
    const cleanedRuc = input.ruc || '';

    if (input.portal === 'ENTITY_CONSOLE') {
      if (!input.orgName || input.orgName.trim().length < 3) {
        res.status(400).json({ error: 'Ingresa el nombre oficial de la Entidad Pública.' });
        return;
      }
      if (!/^\d{13}$/.test(cleanedRuc)) {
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
      if (!/^\d{13}$/.test(cleanedRuc)) {
        res.status(400).json({ error: 'El RUC del oferente debe tener exactamente 13 dígitos.' });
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

    const txResult = await db.transaction(async (tx) => {
      const [existingUser] = await tx
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (existingUser && (existingUser.passwordHash || !existingUser.uid.startsWith('invited:'))) {
        return {
          conflict: 409 as const,
          error: 'Ya existe una cuenta registrada con ese correo. Inicia sesión con tu contraseña.',
        };
      }

      const [existingByCedula] = await tx
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(eq(users.cedula, input.cedula))
        .limit(1);

      if (existingByCedula && (!existingUser || existingByCedula.id !== existingUser.id)) {
        return {
          conflict: 409 as const,
          error:
            'Ya existe una cuenta registrada con esa cédula de identidad. Inicia sesión con tu correo registrado.',
        };
      }

      if ((input.portal === 'ENTITY_CONSOLE' || input.portal === 'SUPPLIER_PORTAL') && cleanedRuc) {
        const targetOrgType = input.portal === 'ENTITY_CONSOLE' ? 'ENTITY' : 'SUPPLIER';
        const [existingOrg] = await tx
          .select({ id: organizations.id, name: organizations.name })
          .from(organizations)
          .where(and(eq(organizations.ruc, cleanedRuc), eq(organizations.type, targetOrgType)))
          .limit(1);

        if (existingOrg) {
          return {
            conflict: 409 as const,
            error: `El RUC ${cleanedRuc} ya se encuentra registrado bajo "${existingOrg.name}". Si perteneces a esta organización, solicita al administrador que te asigne un rol o un código de acceso por proceso.`,
          };
        }
      }

      let userRow: typeof users.$inferSelect;
      if (existingUser) {
        const [updated] = await tx
          .update(users)
          .set({
            uid: `local:${crypto.randomUUID()}`,
            cedula: input.cedula,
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
        const [inserted] = await tx
          .insert(users)
          .values({
            uid: `local:${crypto.randomUUID()}`,
            email: normalizedEmail,
            cedula: input.cedula,
            fullName: input.fullName,
            passwordHash,
            defaultMode,
            sercopCertNumber: input.sercopCertNumber || null,
          })
          .returning();
        userRow = inserted;
      }

      let activeOrgId: number | null = null;
      let createdOrgMeta: { id: number; type: string; ruc: string; entitySizeMode: string } | null =
        null;

      if (input.portal === 'ENTITY_CONSOLE' && input.orgName && cleanedRuc) {
        const [createdOrg] = await tx
          .insert(organizations)
          .values({
            type: 'ENTITY',
            name: input.orgName.trim(),
            ruc: cleanedRuc,
            entitySizeMode: input.entitySizeMode ?? 'STRICT_CORPORATE',
            genEnabled: false,
            createdByUserId: userRow.id,
          })
          .returning();

        activeOrgId = createdOrg.id;
        createdOrgMeta = {
          id: createdOrg.id,
          type: 'ENTITY',
          ruc: createdOrg.ruc,
          entitySizeMode: createdOrg.entitySizeMode,
        };

        await tx.insert(tenantConfigurations).values({
          organizationId: createdOrg.id,
          sodPolicyOverridesJson: {
            entitySizeMode: createdOrg.entitySizeMode,
            enforceSercopCertBlocking: false,
            voiceNoVoteThresholdUsd: 500000,
            allowDelegatedAuthoritySignoff: true,
          },
          brandingConfigJson: {
            displayName: createdOrg.name,
            shortCode: createdOrg.ruc.slice(-4),
            primaryColor: '#0f172a',
            accentColor: '#0284c7',
            logoUrl: null,
            documentHeaderTitle: createdOrg.name,
            documentFooterText: `RUC ${createdOrg.ruc} · Gestión de Contratación Pública`,
          },
          updatedByUserId: userRow.id,
        });

        await tx.insert(organizationMemberships).values({
          organizationId: createdOrg.id,
          userId: userRow.id,
          areaCode: input.areaCode ?? 'COMPRAS_PUBLICAS',
          jobTitle: input.jobTitle?.trim() || 'Administrador Central de Contratación',
          isOrgAdmin: true,
          isActive: true,
        });
      } else if (input.portal === 'SUPPLIER_PORTAL' && input.orgName && cleanedRuc) {
        const [createdOrg] = await tx
          .insert(organizations)
          .values({
            type: input.supplierKind === 'CONSULTANT' ? 'CONSULTANT' : 'SUPPLIER',
            name: input.orgName.trim(),
            ruc: cleanedRuc,
            entitySizeMode: 'STRICT_CORPORATE',
            genEnabled: false,
            createdByUserId: userRow.id,
          })
          .returning();

        activeOrgId = createdOrg.id;
        createdOrgMeta = {
          id: createdOrg.id,
          type: createdOrg.type,
          ruc: createdOrg.ruc,
          entitySizeMode: createdOrg.entitySizeMode,
        };

        await tx.insert(organizationMemberships).values({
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
      }

      return { conflict: null, userRow, activeOrgId, createdOrgMeta };
    });

    if (txResult.conflict) {
      res.status(txResult.conflict).json({ error: txResult.error });
      return;
    }

    const { userRow, activeOrgId, createdOrgMeta } = txResult;

    if (createdOrgMeta) {
      await recordAuditEvent({
        organizationId: createdOrgMeta.id,
        actorUserId: userRow.id,
        actorAreaCode:
          input.portal === 'ENTITY_CONSOLE' ? (input.areaCode ?? 'COMPRAS_PUBLICAS') : undefined,
        action:
          input.portal === 'ENTITY_CONSOLE'
            ? 'ENTITY_CONSOLE_REGISTERED'
            : 'SUPPLIER_PORTAL_REGISTERED',
        entityType: 'organization',
        entityId: String(createdOrgMeta.id),
        details: {
          ruc: createdOrgMeta.ruc,
          type: createdOrgMeta.type,
          entitySizeMode: createdOrgMeta.entitySizeMode,
        },
      });
    }

    let redirectedProcessId: number | null = null;
    let grantWarning: string | null = null;

    if (input.portal === 'SERVANT_PROCESS' && input.processAccessCode?.trim()) {
      const redemption = await redeemProcessCodeForUser(input.processAccessCode, userRow);
      if (!redemption.ok) {
        grantWarning = redemption.error ?? 'No se pudo canjear el código de proceso.';
      } else {
        redirectedProcessId = redemption.processId ?? null;
      }
    }

    const session = await createPersistedSession({
      userId: userRow.id,
      uid: userRow.uid,
      email: userRow.email,
      name: userRow.fullName,
      tokenVersion: userRow.tokenVersion,
      req,
      res,
    });

    res.status(201).json({
      token: session.token,
      user: {
        id: userRow.id,
        uid: userRow.uid,
        email: userRow.email,
        cedula: userRow.cedula,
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
// INICIO DE SESIÓN LOCAL (CORREO + CONTRASEÑA + COOKIE HttpOnly REVOCABLE)
// ============================================================================

const loginSchema = z.object({
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  password: z.string().min(1, 'Ingresa tu contraseña.'),
  portal: z.enum(['ENTITY_CONSOLE', 'SERVANT_PROCESS', 'SUPPLIER_PORTAL']).optional(),
  processAccessCode: z.string().trim().max(40).optional(),
});

authRouter.post('/login', authRateLimit, async (req, res) => {
  try {
    await ensureCatalogSeeded();
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Credenciales inválidas.',
      });
      return;
    }

    if (parsed.data.portal === 'ENTITY_CONSOLE' && !isEntityPortalEnabledServer()) {
      res.status(403).json({
        error:
          'El acceso a Entidades Públicas no está habilitado en este entorno. Ingresa por Funcionarios por Proceso o Oferentes y Proveedores.',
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

    const entityPortalEnabled = isEntityPortalEnabledServer();
    let resolvedMode = userRow.defaultMode;
    let activeOrgId: number | null = null;

    if (parsed.data.portal === 'ENTITY_CONSOLE' && entityPortalEnabled) {
      const entityOrg = memberships.find((m) => m.orgType === 'ENTITY');
      if (entityOrg) {
        resolvedMode = 'ENTITY_MULTIAREA';
        activeOrgId = entityOrg.organizationId;
      }
    } else if (parsed.data.portal === 'SERVANT_PROCESS') {
      resolvedMode = 'INDIVIDUAL_SERVANT';
      activeOrgId = null;
    } else if (parsed.data.portal === 'SUPPLIER_PORTAL') {
      const supplierOrg = memberships.find(
        (m) => m.orgType === 'SUPPLIER' || m.orgType === 'CONSULTANT',
      );
      resolvedMode =
        userRow.defaultMode === 'CONSULTANT_MULTI_RUC' || supplierOrg?.orgType === 'CONSULTANT'
          ? 'CONSULTANT_MULTI_RUC'
          : 'SUPPLIER';
      activeOrgId = supplierOrg?.organizationId ?? null;
    } else {
      if (!entityPortalEnabled && resolvedMode === 'ENTITY_MULTIAREA') {
        resolvedMode = 'INDIVIDUAL_SERVANT';
        activeOrgId = null;
      } else if (memberships.length > 0) {
        activeOrgId = memberships[0].organizationId;
      }
    }

    const session = await createPersistedSession({
      userId: userRow.id,
      uid: userRow.uid,
      email: userRow.email,
      name: userRow.fullName,
      tokenVersion: userRow.tokenVersion,
      req,
      res,
    });

    res.json({
      token: session.token,
      user: {
        id: userRow.id,
        uid: userRow.uid,
        email: userRow.email,
        cedula: userRow.cedula,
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
// PORTAL 2: CANJEAR CÓDIGO DE ACCESO POR PROCESO (SESIÓN ACTIVA)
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
// PORTAL 1: CONSOLA CENTRAL DE ROLES Y CÓDIGOS POR PROCESO (ENTIDAD PÚBLICA)
// ============================================================================

function requireEntityPortalEnabled(
  _req: AuthRequest,
  res: import('express').Response,
  next: import('express').NextFunction,
): void {
  if (!isEntityPortalEnabledServer()) {
    res.status(403).json({
      error: 'La consola de Entidades Públicas no está habilitada en este entorno.',
    });
    return;
  }
  next();
}

authRouter.get(
  '/entity-roles/:orgId',
  requireAuth,
  requireEntityPortalEnabled,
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
            cedula: users.cedula,
            sercopCertNumber: users.sercopCertNumber,
            passwordHash: users.passwordHash,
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
          cedula: m.cedula,
          sercopCertNumber: m.sercopCertNumber,
          hasLocalPassword: Boolean(m.passwordHash),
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
  },
);

const createMemberSchema = z.object({
  email: z.string().trim().email('Correo institucional inválido.'),
  cedula: z
    .string()
    .trim()
    .transform((v) => normalizeDigits(v))
    .refine((v) => v === '' || /^\d{10}$/.test(v), 'La cédula debe tener 10 dígitos.')
    .optional(),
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

authRouter.post(
  '/entity-roles/:orgId/members',
  requireAuth,
  requireEntityPortalEnabled,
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
      const cleanedCedula = input.cedula && input.cedula.length === 10 ? input.cedula : null;

      if (cleanedCedula) {
        const cedulaCheck = inspectEcuadorIdStructure(cleanedCedula);
        if (!cedulaCheck.validChecksum) {
          res.status(400).json({
            error: 'La cédula del funcionario no supera el dígito verificador ecuatoriano.',
          });
          return;
        }
      }

      const outcome = await db.transaction(async (tx) => {
        let [targetUser] = await tx
          .select()
          .from(users)
          .where(eq(users.email, normalizedEmail))
          .limit(1);

        if (!targetUser) {
          const hasPass = Boolean(input.initialPassword);
          const [inserted] = await tx
            .insert(users)
            .values({
              uid: hasPass
                ? `local:${crypto.randomUUID()}`
                : `invited:${crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 24)}`,
              email: normalizedEmail,
              cedula: cleanedCedula,
              fullName: input.fullName,
              passwordHash: input.initialPassword ? hashPassword(input.initialPassword) : null,
              sercopCertNumber: input.sercopCertNumber || null,
              defaultMode: 'ENTITY_MULTIAREA',
            })
            .returning();
          targetUser = inserted;
        } else if (
          (input.initialPassword && !targetUser.passwordHash) ||
          (cleanedCedula && !targetUser.cedula)
        ) {
          const [updated] = await tx
            .update(users)
            .set({
              ...(input.initialPassword && !targetUser.passwordHash
                ? { passwordHash: hashPassword(input.initialPassword) }
                : {}),
              ...(cleanedCedula && !targetUser.cedula ? { cedula: cleanedCedula } : {}),
              fullName: targetUser.fullName || input.fullName,
              sercopCertNumber: input.sercopCertNumber || targetUser.sercopCertNumber,
              updatedAt: new Date(),
            })
            .where(eq(users.id, targetUser.id))
            .returning();
          targetUser = updated;
        }

        const [existingMembership] = await tx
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
          const [reactivated] = await tx
            .update(organizationMemberships)
            .set({
              jobTitle: input.jobTitle?.trim() || existingMembership.jobTitle,
              isOrgAdmin: input.isOrgAdmin,
              isActive: true,
            })
            .where(eq(organizationMemberships.id, existingMembership.id))
            .returning();

          return { membership: reactivated, targetUser, updated: true };
        }

        const [createdMembership] = await tx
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

        return { membership: createdMembership, targetUser, updated: false };
      });

      await recordAuditEvent({
        organizationId: orgId,
        actorUserId: dbUser.id,
        actorAreaCode: input.areaCode,
        action: outcome.updated ? 'ENTITY_MEMBER_REACTIVATED' : 'ENTITY_MEMBER_PROVISIONED',
        entityType: 'organization_membership',
        entityId: String(outcome.membership.id),
        details: {
          targetUserId: outcome.targetUser.id,
          email: outcome.targetUser.email,
          cedula: outcome.targetUser.cedula,
          areaCode: input.areaCode,
          isOrgAdmin: input.isOrgAdmin,
        },
      });

      res.status(outcome.updated ? 200 : 201).json({
        membership: outcome.membership,
        updated: outcome.updated,
      });
    } catch (error: unknown) {
      console.error('Error en POST /api/auth/entity-roles/:orgId/members:', error);
      res.status(500).json({ error: 'No se pudo asignar el funcionario a la entidad.' });
    }
  },
);

const updateMemberSchema = z.object({
  areaCode: z.enum(areaCodeEnum.enumValues).optional(),
  jobTitle: z.string().trim().max(120).optional(),
  isOrgAdmin: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

authRouter.patch(
  '/entity-roles/:orgId/members/:membershipId',
  requireAuth,
  requireEntityPortalEnabled,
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
  invitedEmail: z
    .string()
    .trim()
    .email('Correo restringido inválido.')
    .optional()
    .or(z.literal('')),
  expiresInDays: z.number().int().min(1).max(180).default(15),
});

authRouter.post(
  '/entity-roles/:orgId/process-grants',
  requireAuth,
  requireEntityPortalEnabled,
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
  requireEntityPortalEnabled,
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