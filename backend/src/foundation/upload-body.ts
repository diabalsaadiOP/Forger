import { json, type RequestHandler } from 'express';
import { MAX_UPLOAD_BYTES } from './extract-text.js';

/**
 * Uploads are JSON with the file as base64 (4/3 of its size). Express's default JSON limit is 100 KB, so only the documents route gets
 * a bigger one; every other endpoint keeps the small default. Register it before the app starts: `app.use(UPLOAD_PATH, uploadBodyParser)`.
 */
export const UPLOAD_PATH = '/api/projects/:id/documents';
const parse = json({ limit: Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4096 });
// A named wrapper, on purpose: Nest looks for a middleware called `jsonParser` and, finding one, would skip its own default parser for every other route.
export const uploadBodyParser: RequestHandler = function uploadBody(req, res, next) {
  parse(req, res, next);
};
