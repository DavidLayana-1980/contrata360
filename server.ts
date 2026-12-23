import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { checkDatabaseHealth, closeDatabasePool } from './src/db/index.ts';
import { getOrCreateUser, getUserWithSubscriptions } from './src/db/users.ts';
import { appConfig, isEntityPortalEnabledServer } from './src/lib/config.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  apiRateLimit,
  corsMiddleware,
  csrfOriginGuard,
  securityHeadersMiddleware,
} from './src/middleware/security.ts';
import { authRouter } from './src/routes/auth.ts';
import { workspaceRouter } from './src/routes/workspace.ts';
import { normativeRouter } from './src/routes/normative.ts';
import { processesRouter } from './src/routes/processes.ts';
import { supplierRouter } from './src/routes/supplier.ts';
import { auditKnowledgeRouter } from './src/routes/audit-knowledge.ts';
import { governanceRouter } from './src/routes/governance.ts';
import { analyticsPolicyRouter } from './src/routes/analytics-policy.ts';
import { billingRouter } from './src/routes/billing.ts';
import { contractsRouter } from './src/routes/contracts.ts';
import { planningRouter } from './src/routes/planning.ts';
import { precontractualRouter } from './src/routes/precontractual.ts';
import { closureRouter } from './src/routes/closure.ts';
import { notificationsRouter } from './src/routes/notifications.ts';
import { servantWorkspaceRouter } from './src/routes/servant-workspace.ts';
import { startNativeNotificationScheduler } from './src/services/native-notifications.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env['PORT'] || 3000);
  const appName = appConfig.appName;

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(securityHeadersMiddleware);
  app.use(corsMiddleware);
  app.use(
    express.json({
      limit: '24mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );
  app.use('/api', apiRateLimit);
  app.use('/api', csrfOriginGuard);

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      appName,
      entityPortalEnabled: isEntityPortalEnabledServer(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health/ready', async (_req, res) => {
    const dbOk = await checkDatabaseHealth();
    if (!dbOk) {
      res.status(503).json({
        status: 'degraded',
        appName,
        database: 'unavailable',
        timestamp: new Date().toISOString(),
      });
      return;
    }
    res.json({
      status: 'ready',
      appName,
      database: 'ok',
      entityPortalEnabled: isEntityPortalEnabledServer(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const identity = req.user!;
      await getOrCreateUser(identity.uid, identity.email, identity.name);
      const profile = await getUserWithSubscriptions(identity.uid);
      res.json({
        appName,
        entityPortalEnabled: isEntityPortalEnabledServer(),
        profile,
      });
    } catch (error: unknown) {
      console.error('Failed to load /api/me:', error);
      const message = error instanceof Error ? error.message : 'Error al consultar el perfil.';
      res.status(500).json({ error: message });
    }
  });

  // Rutas de Autenticación, 3 Portales, SRI, Sesiones HttpOnly y Consola Central de Roles
  app.use('/api/auth', authRouter);

  // Rutas de Identidad, Modalidad, Configuración Multi-Tenant, Planes y Onboarding Documental
  app.use('/api/workspace', workspaceRouter);

  // Rutas del Motor Normativo Literal, Asistente CPC Nivel 9, GEN y Radar Anti-Fraccionamiento
  app.use('/api/normative', normativeRouter);

  // Rutas de Expedientes Multi-Área, SoD, Doble Reloj, Devoluciones y Plantillas .docx
  app.use('/api/processes', processesRouter);

  // Rutas de Workspace Proveedor (Pliegos/TDR y Bóveda) + Auditoría CGE y Banco de Referencias
  app.use('/api/supplier', supplierRouter);
  app.use('/api/audit', auditKnowledgeRouter);

  // Rutas de Gobernanza de Roles, No Injerencia (SHA-256), Subrogación y Consolidación LOPDP
  app.use('/api/governance', governanceRouter);

  // Rutas de Analítica de Fallos, Mejores Prácticas y Normativa Interna / Simplificación LOOETA
  app.use('/api/analytics-policy', analyticsPolicyRouter);

  // Rutas de Ledger Atómico de Créditos, Continuidad Comercial y Facturación Dual (B2C / B2G SRI)
  app.use('/api/billing', billingRouter);

  // Rutas de Ejecución Contractual Bilateral (Garantías, Planillas, Multas Art. 71, DE 461 y Actas NCI 401-01)
  app.use('/api/contracts', contractsRouter);

  // Rutas de Fase Preparatoria (PAC Art. 22 LOSNCP, Estudio de Mercado Art. 149 RGLOSNCP y Centro de Alertas)
  app.use('/api/planning', planningRouter);

  // Rutas de Fase Precontractual Bilateral (Comisión Técnica Art. 18, Preguntas Art. 72, Convalidación Art. 79 y Calificación Arts. 32-33)
  app.use('/api/precontractual', precontractualRouter);

  // Rutas de Cierre Final: Dashboard Ejecutivo 360°, Expediente Foliado CGE, Modificaciones (Arts. 85-89) y Terminación (Arts. 92-95)
  app.use('/api/closure', closureRouter);

  // Rutas del Centro Nativo de Mensajes, Alertas, Web Push (VAPID) y Calendario .ics
  app.use('/api/notifications', notificationsRouter);

  // Rutas dedicadas del módulo "Mi Puesto" (Funcionarios Públicos: Expediente-céntrico, Calculadoras, 3 Cubetas, Control Interno y ZIP CGE)
  app.use('/api/servant', servantWorkspaceRouter);

  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(
      `[${appName}] Servidor escuchando en http://0.0.0.0:${port} (Portal Entidades: ${
        isEntityPortalEnabledServer() ? 'ACTIVO' : 'OCULTO'
      })`,
    );
  });

  const stopScheduler = startNativeNotificationScheduler();

  const gracefulShutdown = (signal: string) => {
    console.log(`[${appName}] Señal ${signal} recibida. Cerrando servidor ordenadamente…`);
    stopScheduler();
    server.close(async () => {
      try {
        await closeDatabasePool();
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer().catch((error) => {
  console.error('Error fatal al iniciar el servidor:', error);
  process.exit(1);
});