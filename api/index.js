// Vercel serverless function: every /api/* request is rewritten here (see vercel.json).
// The server is compiled to server/dist during `npm run build`.
export { default } from '../server/dist/src/vercel.js';
