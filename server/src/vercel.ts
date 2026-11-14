// Vercel serverless entry. The database pool is created once per warm instance.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { createApp } from './app.js';
import { config } from './config.js';
import { openDatabase } from './db/index.js';

let appPromise: Promise<Express> | undefined;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  appPromise ??= openDatabase(config.databaseUrl, { caCert: config.databaseCaCert }).then(createApp).catch((e) => {
    appPromise = undefined; // retry on the next request
    throw e;
  });
  const app = await appPromise;
  return app(req as never, res as never);
}
