// Minimal PostgREST query builder (GeoStella's own; no third-party client).
// Supports what the app uses: select / insert / update / upsert / delete,
// eq neq gt gte lt lte like ilike is in not or match filter, order, limit,
// range, single, maybeSingle, count + head, and rpc().
import type { ApiError, ApiResult } from './types';
import { databaseErrorMessage, NETWORK_ERROR } from './errors';

export type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

export interface RequestContext {
  restUrl: string;
  authorizedFetch: (input: string, init: FetchInit) => Promise<Response>;
}

type Method = 'GET' | 'HEAD' | 'POST' | 'PATCH' | 'DELETE';

const quoteListValue = (v: unknown) =>
  typeof v === 'string' && /[,()"\s]/.test(v) ? `"${v.replace(/"/g, '\\"')}"` : String(v);

export class QueryBuilder<T = any> implements PromiseLike<ApiResult<T>> {
  private method: Method = 'GET';
  private params = new URLSearchParams();
  private prefer: string[] = [];
  private body: unknown = undefined;
  private expect: 'many' | 'single' | 'maybeSingle' = 'many';

  private ctx: RequestContext;
  private path: string;

  constructor(ctx: RequestContext, path: string) {
    this.ctx = ctx;
    this.path = path;
  }

  // ------------------------------------------------------------- verbs
  select(columns = '*', options: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean } = {}) {
    const cleaned = columns.replace(/\s+(?=([^"]*"[^"]*")*[^"]*$)/g, '');
    this.params.set('select', cleaned);
    if (this.method === 'GET' || this.method === 'HEAD') {
      if (options.head) this.method = 'HEAD';
      if (options.count) this.prefer.push(`count=${options.count}`);
    } else {
      this.prefer = this.prefer.filter((p) => !p.startsWith('return='));
      this.prefer.push('return=representation');
    }
    return this;
  }

  insert(values: unknown, options: { count?: 'exact'; defaultToNull?: boolean } = {}) {
    this.method = 'POST';
    this.body = values;
    this.prefer.push('return=minimal');
    if (options.count) this.prefer.push(`count=${options.count}`);
    if (options.defaultToNull === false) this.prefer.push('missing=default');
    this.setColumnsFor(values);
    return this;
  }

  upsert(values: unknown, options: { onConflict?: string; ignoreDuplicates?: boolean; count?: 'exact' } = {}) {
    this.method = 'POST';
    this.body = values;
    this.prefer.push(`resolution=${options.ignoreDuplicates ? 'ignore' : 'merge'}-duplicates`, 'return=minimal');
    if (options.onConflict) this.params.set('on_conflict', options.onConflict.replace(/\s+/g, ''));
    if (options.count) this.prefer.push(`count=${options.count}`);
    this.setColumnsFor(values);
    return this;
  }

  update(values: unknown, options: { count?: 'exact' } = {}) {
    this.method = 'PATCH';
    this.body = values;
    this.prefer.push('return=minimal');
    if (options.count) this.prefer.push(`count=${options.count}`);
    return this;
  }

  delete(options: { count?: 'exact' } = {}) {
    this.method = 'DELETE';
    this.prefer.push('return=minimal');
    if (options.count) this.prefer.push(`count=${options.count}`);
    return this;
  }

  /** For bulk inserts of objects with different keys, tell PostgREST the full column set. */
  private setColumnsFor(values: unknown) {
    if (Array.isArray(values) && values.length > 1) {
      const cols = [...new Set(values.flatMap((v) => (v && typeof v === 'object' ? Object.keys(v) : [])))];
      if (cols.length) this.params.set('columns', cols.map((c) => `"${c}"`).join(','));
    }
  }

  // ------------------------------------------------------------- filters
  private add(column: string, expr: string) { this.params.append(column, expr); return this; }
  eq(column: string, value: unknown) { return this.add(column, `eq.${value}`); }
  neq(column: string, value: unknown) { return this.add(column, `neq.${value}`); }
  gt(column: string, value: unknown) { return this.add(column, `gt.${value}`); }
  gte(column: string, value: unknown) { return this.add(column, `gte.${value}`); }
  lt(column: string, value: unknown) { return this.add(column, `lt.${value}`); }
  lte(column: string, value: unknown) { return this.add(column, `lte.${value}`); }
  like(column: string, pattern: string) { return this.add(column, `like.${pattern}`); }
  ilike(column: string, pattern: string) { return this.add(column, `ilike.${pattern}`); }
  is(column: string, value: null | boolean) { return this.add(column, `is.${value}`); }
  in(column: string, values: readonly unknown[]) { return this.add(column, `in.(${values.map(quoteListValue).join(',')})`); }
  not(column: string, operator: string, value: unknown) {
    const v = operator === 'in' && Array.isArray(value) ? `(${value.map(quoteListValue).join(',')})` : String(value);
    return this.add(column, `not.${operator}.${v}`);
  }
  or(filters: string, options: { foreignTable?: string; referencedTable?: string } = {}) {
    const key = options.referencedTable ?? options.foreignTable;
    return this.add(key ? `${key}.or` : 'or', `(${filters})`);
  }
  match(query: Record<string, unknown>) {
    for (const [k, v] of Object.entries(query)) this.eq(k, v);
    return this;
  }
  filter(column: string, operator: string, value: unknown) { return this.add(column, `${operator}.${value}`); }

  // ------------------------------------------------------------- modifiers
  order(column: string, options: { ascending?: boolean; nullsFirst?: boolean; foreignTable?: string; referencedTable?: string } = {}) {
    const key = (options.referencedTable ?? options.foreignTable) ? `${options.referencedTable ?? options.foreignTable}.order` : 'order';
    const part = `${column}.${options.ascending === false ? 'desc' : 'asc'}${options.nullsFirst === undefined ? '' : options.nullsFirst ? '.nullsfirst' : '.nullslast'}`;
    const existing = this.params.get(key);
    this.params.set(key, existing ? `${existing},${part}` : part);
    return this;
  }
  limit(count: number) { this.params.set('limit', String(count)); return this; }
  range(from: number, to: number) {
    this.params.set('offset', String(from));
    this.params.set('limit', String(to - from + 1));
    return this;
  }
  single() { this.expect = 'single'; return this as unknown as QueryBuilder<T>; }
  maybeSingle() { this.expect = 'maybeSingle'; return this as unknown as QueryBuilder<T>; }

  /** Internal: used by rpc(). */
  asRpc(args: unknown, options: { head?: boolean; count?: 'exact' } = {}) {
    this.method = options.head ? 'HEAD' : 'POST';
    if (!options.head) this.body = args ?? {};
    else for (const [k, v] of Object.entries((args ?? {}) as Record<string, unknown>)) this.params.set(k, String(v));
    if (options.count) this.prefer.push(`count=${options.count}`);
    return this;
  }

  // ------------------------------------------------------------- execution
  then<R1 = ApiResult<T>, R2 = never>(
    onfulfilled?: ((value: ApiResult<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private async execute(): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.expect === 'single') headers.Accept = 'application/vnd.pgrst.object+json';
    if (this.body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.prefer.length) headers.Prefer = [...new Set(this.prefer)].join(',');

    const qs = this.params.toString();
    const url = `${this.ctx.restUrl}/${this.path}${qs ? `?${qs}` : ''}`;
    let response: Response;
    try {
      response = await this.ctx.authorizedFetch(url, {
        method: this.method,
        headers,
        body: this.body === undefined ? undefined : JSON.stringify(this.body),
      });
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      return { data: null, error: { message: NETWORK_ERROR, code: 'NETWORK', details: '', hint: '', raw }, count: null, status: 0, statusText: 'network error' };
    }

    const range = response.headers.get('content-range');
    const count = range && range.includes('/') ? Number(range.split('/')[1]) || (range.endsWith('/*') ? null : 0) : null;
    const text = this.method === 'HEAD' ? '' : await response.text();

    if (!response.ok) {
      let error: ApiError;
      try {
        const parsed = JSON.parse(text);
        error = { message: parsed.message ?? response.statusText, code: parsed.code ?? String(response.status), details: parsed.details ?? '', hint: parsed.hint ?? '' };
      } catch {
        error = { message: text || response.statusText, code: String(response.status), details: '', hint: '' };
      }
      // People see a clean message; the database's own text stays in `raw` for logs and checks.
      error = { ...error, status: response.status, raw: error.message, message: databaseErrorMessage(error.code, error.message, response.status) };
      if (error.message !== error.raw) console.warn('[api] request failed:', error.code, error.raw);
      if (this.expect === 'maybeSingle' && error.code === 'PGRST116') {
        return { data: null, error: null, count, status: 200, statusText: 'OK' };
      }
      return { data: null, error, count, status: response.status, statusText: response.statusText };
    }

    let data: any = text ? JSON.parse(text) : null;
    if (this.expect === 'maybeSingle' && Array.isArray(data)) {
      if (data.length > 1) {
        return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116', details: `Results contain ${data.length} rows`, hint: '' }, count, status: 406, statusText: 'Not Acceptable' };
      }
      data = data[0] ?? null;
    }
    return { data, error: null, count, status: response.status, statusText: response.statusText };
  }
}
