import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { getOrCreateUser, getUserWithSubscriptions } from './src/db/users.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { authRouter } from './src/routes/auth.ts';
import { workspaceRouter } from './src/routes/workspace.ts';
import { normativeRouter } from './src/routes/normative.ts';
import { processesRouter } from './src/routes/processes.ts';
import { supplierRouter } from './src/routes/supplier.ts';
import { auditKnowledgeRouter } from './src/routes/audit-knowledge.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env['PORT'] || 3000);
  const appName = process.env['APP_NAME'] || 'Contrata 360';

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      appName,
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
        profile,
      });
    } catch (error: unknown) {
      console.error('Failed to load /api/me:', error);
      const message = error instanceof Error ? error.message : 'Error al consultar el perfil.';
      res.status(500).json({ error: message });
    }
  });

  // Rutas de Autenticación, 3 Portales, SRI y Consola Central de Roles
  app.use('/api/auth', authRouter);

  // Rutas del Bloque 2: Identidad, Modalidad, Planes y Onboarding Documental
  app.use('/api/workspace', workspaceRouter);

  // Rutas del Bloque 3: Motor Normativo Literal, Asistente CPC Nivel 9, GEN y Radar Anti-Fraccionamiento
  app.use('/api/normative', normativeRouter);

  // Rutas del Bloque 4: Expedientes Multi-Área, SoD, Doble Reloj, Devoluciones y Plantillas .docx
  app.use('/api/processes', processesRouter);

  // Rutas del Bloque 5: Workspace Proveedor (Pliegos/TDR y Bóveda) + Auditoría CGE y Banco de Referencias
  app.use('/api/supplier', supplierRouter);
  app.use('/api/audit', auditKnowledgeRouter);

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

  app.listen(port, '0.0.0.0', () => {
    console.log(`[${appName}] Servidor escuchando en http://0.0.0.0:${port}`);
  });
}

startServer().catch((error) => {
  console.error('Error fatal al iniciar el servidor:', error);
  process.exit(1);
});