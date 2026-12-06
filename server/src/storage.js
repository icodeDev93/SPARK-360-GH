// File uploads, stored on disk under UPLOAD_DIR/<bucket>/<path> and served
// publicly by Caddy at /storage/v1/object/public/<bucket>/<path> (the same URLs
// the app already stores in the database).
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { config } from './config.js';
import { HttpError, readBody, readJson, send } from './http.js';
import { requireUser } from './tokens.js';

const IMAGE = { exts: ['jpg', 'jpeg', 'png', 'webp'], mimes: ['image/jpeg', 'image/png', 'image/webp'] };
export const BUCKETS = {
  'product-images': { ...IMAGE, maxBytes: 3 * 1024 * 1024 },
  'store-logos': { ...IMAGE, maxBytes: 2 * 1024 * 1024 },
  'profile-images': { ...IMAGE, maxBytes: 2 * 1024 * 1024, ownFolder: true },
  'expense-proofs': { exts: [...IMAGE.exts, 'pdf'], mimes: [...IMAGE.mimes, 'application/pdf'], maxBytes: 5 * 1024 * 1024 },
  // Subscription payment proofs: each owner uploads into their own folder (checked again by the database).
  'payment-proofs': { exts: [...IMAGE.exts, 'pdf'], mimes: [...IMAGE.mimes, 'application/pdf'], maxBytes: 5 * 1024 * 1024, ownFolder: true },
  // Files sent in support conversations (owners and platform admins), each person in their own folder.
  'support-files': { exts: [...IMAGE.exts, 'pdf'], mimes: [...IMAGE.mimes, 'application/pdf'], maxBytes: 5 * 1024 * 1024, ownFolder: true },
};

function resolveTarget(bucket, rawPath, userId) {
  const rules = BUCKETS[bucket];
  if (!rules) throw new HttpError(404, 'Unknown storage bucket.', 'bucket_not_found');
  const path = decodeURIComponent(rawPath ?? '').replace(/^\/+/, '');
  const segments = path.split('/');
  if (!path || segments.some((s) => !/^[A-Za-z0-9._-]+$/.test(s) || s === '.' || s === '..')) {
    throw new HttpError(400, 'Invalid file name.', 'invalid_key');
  }
  if (rules.ownFolder && segments[0] !== userId) {
    throw new HttpError(403, 'You can only manage files in your own folder.', 'unauthorized');
  }
  const bucketDir = resolve(config.uploadDir, bucket);
  const file = resolve(bucketDir, ...segments);
  if (!file.startsWith(bucketDir + '/')) throw new HttpError(400, 'Invalid file name.', 'invalid_key');
  return { rules, path, file };
}

async function upload(req, res, url) {
  const { id: userId } = await requireUser(req);
  const [, , , , bucket, ...rest] = url.pathname.split('/'); // /api/storage/object/<bucket>/<path...>
  const { rules, path, file } = resolveTarget(bucket, rest.join('/'), userId);

  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (!rules.exts.includes(ext)) throw new HttpError(400, `Files of type .${ext} are not allowed here.`, 'invalid_mime_type');
  const mime = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (!rules.mimes.includes(mime)) throw new HttpError(415, 'This file type is not allowed.', 'invalid_mime_type');

  const upsert = String(req.headers['x-upsert'] ?? '').toLowerCase() === 'true';
  if (!upsert && await stat(file).then(() => true, () => false)) {
    throw new HttpError(409, 'The resource already exists', 'Duplicate');
  }

  const body = await readBody(req, rules.maxBytes);
  if (!body.length) throw new HttpError(400, 'The file is empty.', 'invalid_file');

  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.uploading-${process.pid}-${Date.now()}`;
  await writeFile(tmp, body, { mode: 0o644 });
  await rename(tmp, file);
  return send(req, res, 200, { Key: `${bucket}/${path}`, path });
}

async function remove(req, res, url) {
  const { id: userId } = await requireUser(req);
  const bucket = url.pathname.split('/')[4]; // /api/storage/remove/<bucket>
  const body = await readJson(req);
  const prefixes = Array.isArray(body.prefixes) ? body.prefixes.slice(0, 100) : [];
  const removed = [];
  for (const p of prefixes) {
    const { path, file } = resolveTarget(bucket, String(p), userId);
    await rm(file, { force: true });
    removed.push({ name: path, bucket_id: bucket });
  }
  return send(req, res, 200, removed);
}

export const storageRoutes = {
  'POST /api/storage/object/*': upload,
  'POST /api/storage/remove/*': remove,
};

export const uploadPath = (bucket, path) => join(config.uploadDir, bucket, path);
