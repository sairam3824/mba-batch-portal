import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type RequestHandler } from 'express';
import helmet from 'helmet';
import { authenticate, restrictPending } from './auth/auth.js';
import { actorContext } from './lib/actor.js';
import { config } from './config.js';
import type { DB } from './db/index.js';
import { errorHandler, forbidden, notFoundHandler } from './lib/errors.js';
import { ah } from './lib/http.js';
import { announcementsRouter } from './modules/announcements.routes.js';
import { auditRouter } from './modules/audit.routes.js';
import { authRouter } from './modules/auth.routes.js';
import { classesRouter } from './modules/classes.routes.js';
import { dashboardRouter } from './modules/dashboard.routes.js';
import { datesRouter } from './modules/dates.routes.js';
import { placementRouter } from './modules/placement.routes.js';
import { setupRouter } from './modules/setup.routes.js';
import { usersRouter } from './modules/users.routes.js';

/**
 * CSRF defence in depth (cookies are already SameSite=Lax): state-changing
 * requests must be JSON and carry a custom header, which browsers cannot send
 * cross-site without a CORS preflight we never grant.
 */
const requireJsonForMutations: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'];
  if (hasBody && !req.is('application/json')) return next(forbidden('Requests must use application/json'));
  if (req.headers['x-requested-with'] !== 'fetch') return next(forbidden('Missing X-Requested-With header'));
  next();
};

export function createApp(db: DB) {
  const app = express();
  app.disable('x-powered-by');
  // Vercel / one reverse proxy in front of the app.
  app.set('trust proxy', 1);

  const supabaseOrigin = config.supabase.url ? new URL(config.supabase.url).origin : null;
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", ...(supabaseOrigin ? [supabaseOrigin, supabaseOrigin.replace(/^https/, 'wss')] : [])],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: config.cookieSecure ? [] : null,
        },
      },
      strictTransportSecurity: config.cookieSecure,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get(
    '/api/health',
    ah(async (_req, res) => {
      await db.query('SELECT 1');
      res.json({ status: 'ok', time: new Date().toISOString() });
    }),
  );

  const api = express.Router();
  api.use((_req, res, next) => {
    // Responses depend on the session cookie; never let a CDN share them.
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  api.use(authenticate(db));
  api.use(actorContext);
  api.use(requireJsonForMutations);
  api.use('/auth', authRouter(db));
  api.use(restrictPending);

  // Reads below are public; writes are guarded per route by role.
  api.use('/dashboard', dashboardRouter(db));
  api.use('/classes', classesRouter(db));
  api.use('/important-dates', datesRouter(db));
  api.use('/placement', placementRouter(db));
  api.use('/announcements', announcementsRouter(db));
  api.use('/setup', setupRouter(db));
  api.use('/users', usersRouter(db));
  api.use('/audit', auditRouter(db));

  app.use('/api', api);
  app.use('/api', notFoundHandler);

  // Self-hosted mode serves the built SPA; on Vercel the CDN serves it instead.
  const indexHtml = path.join(config.staticDir, 'index.html');
  if (!process.env.VERCEL && fs.existsSync(indexHtml)) {
    app.use(express.static(config.staticDir, { index: false, maxAge: '1y', immutable: true }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  app.use(errorHandler);
  return app;
}
