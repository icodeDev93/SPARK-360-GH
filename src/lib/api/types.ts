export interface ApiError {
  /** Safe to show on screen (see errors.ts). */
  message: string;
  code: string;
  details: string;
  hint: string;
  status?: number;
  /** The original technical text, for logs and checks. Never show it to people. */
  raw?: string;
}

export interface ApiResult<T = any> {
  data: T | null;
  error: ApiError | null;
  count: number | null;
  status: number;
  statusText: string;
}

export interface AuthUser {
  id: string;
  email: string;
  email_confirmed_at: string | null;
  user_metadata: Record<string, any>;
  app_metadata: Record<string, any>;
  created_at: string;
  [key: string]: unknown;
}

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at: number;
  token_type: 'bearer';
  user: AuthUser;
}

export type AuthEvent = 'INITIAL_SESSION' | 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'USER_UPDATED';

export class AuthError extends Error {
  status: number;
  code: string;
  /** The original text from the server, for logs. */
  raw: string;

  constructor(message: string, status = 400, code = '', raw = message) {
    super(message);
    this.status = status;
    this.code = code;
    this.raw = raw;
    this.name = 'AuthError';
  }
}
