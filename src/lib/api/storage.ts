import type { AuthClient } from './auth';

import { NETWORK_ERROR, serverErrorMessage } from './errors';

export interface StorageError { message: string; statusCode?: string; raw?: string }

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

class BucketClient {
  private apiUrl: string;
  private publicBase: string;
  private auth: AuthClient;
  private bucket: string;

  constructor(apiUrl: string, publicBase: string, auth: AuthClient, bucket: string) {
    this.apiUrl = apiUrl;
    this.publicBase = publicBase;
    this.auth = auth;
    this.bucket = bucket;
  }

  async upload(path: string, file: Blob, options: { contentType?: string; upsert?: boolean; cacheControl?: string } = {}) {
    try {
      const token = await this.auth.accessToken();
      if (!token) return { data: null, error: { message: 'You must be signed in to upload files.', statusCode: '401' } as StorageError };
      const response = await fetch(`${this.apiUrl}/storage/object/${this.bucket}/${encodePath(path)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': options.contentType || file.type || 'application/octet-stream',
          'x-upsert': options.upsert ? 'true' : 'false',
        },
        body: file,
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) return { data: null, error: { message: serverErrorMessage(json.message ?? 'Upload failed.', response.status), statusCode: String(response.status), raw: json.message } as StorageError };
      return { data: { path: json.path as string, fullPath: json.Key as string }, error: null };
    } catch (e) {
      return { data: null, error: { message: NETWORK_ERROR, raw: e instanceof Error ? e.message : String(e) } as StorageError };
    }
  }

  getPublicUrl(path: string) {
    return { data: { publicUrl: `${this.publicBase}/${this.bucket}/${encodePath(path)}` } };
  }

  async remove(paths: string[]) {
    try {
      const token = await this.auth.accessToken();
      if (!token) return { data: null, error: { message: 'You must be signed in.', statusCode: '401' } as StorageError };
      const response = await fetch(`${this.apiUrl}/storage/remove/${this.bucket}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: paths }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) return { data: null, error: { message: serverErrorMessage(json.message ?? 'Delete failed.', response.status), statusCode: String(response.status), raw: json.message } as StorageError };
      return { data: json, error: null };
    } catch (e) {
      return { data: null, error: { message: NETWORK_ERROR, raw: e instanceof Error ? e.message : String(e) } as StorageError };
    }
  }
}

export class StorageClient {
  private apiUrl: string;
  private publicBase: string;
  private auth: AuthClient;

  constructor(apiUrl: string, publicBase: string, auth: AuthClient) {
    this.apiUrl = apiUrl;
    this.publicBase = publicBase;
    this.auth = auth;
  }
  from(bucket: string) { return new BucketClient(this.apiUrl, this.publicBase, this.auth, bucket); }
}
