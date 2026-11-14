// Long-running server for local development and self-hosting.
import { createApp } from './app.js';
import { config } from './config.js';
import { migrate, openDatabase } from './db/index.js';
import { ensureBootstrapAdmin } from './db/seed.js';

const db = await openDatabase(config.databaseUrl, { caCert: config.databaseCaCert });
if (!config.databaseUrl) {
  // Local PGlite: keep the schema current automatically.
  await migrate(db);
  await ensureBootstrapAdmin(db);
}

const server = createApp(db).listen(config.port, () => {
  console.log(`[portal] http://localhost:${config.port} (${config.databaseUrl ? 'Postgres' : 'local PGlite'})`);
});

function shutdown(signal: string) {
  console.log(`[portal] ${signal}, shutting down`);
  server.close(() => void db.close().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
