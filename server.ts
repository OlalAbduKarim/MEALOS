import express from 'express';
import cors from 'cors';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createAiRouter } from './server/aiRouter';
import { createTeamRouter } from './server/teamRouter';
import { createIntegrationsRouter, createPublicApiV1Router } from './server/integrationsRouter';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));

  // Mount server-side Gemini AI, team provisioning, and integrations endpoints.
  app.use('/api/ai', createAiRouter());
  app.use('/api/team', createTeamRouter());
  app.use('/api/integrations', createIntegrationsRouter());
  app.use('/api/v1', createPublicApiV1Router());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'mealos-analytica', producer: 'Analytica Technologies' });
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Mealos Analytica] Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('[Mealos Analytica] Server failed to start:', err);
  process.exit(1);
});
