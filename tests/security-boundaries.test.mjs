import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationPath = new URL('../supabase/migrations/20260927150000_harden_permissions_and_scale_indexes.sql', import.meta.url);

test('every tenant write area has a database permission mapping', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  const expected = {
    customers: 'customers', suppliers: 'purchases', inventory: 'inventory',
    inventory_categories: 'inventory', sales: 'pos', sale_items: 'pos', receipts: 'pos',
    credit_payments: 'credit', purchases: 'purchases', purchase_items: 'purchases',
    expense_categories: 'expenses', expenses: 'expenses', banks: 'bank-deposit',
    bank_deposits: 'bank-deposit', store_settings: 'settings',
  };
  for (const [table, permission] of Object.entries(expected)) {
    assert.match(sql, new RegExp(`\\('${table}', '${permission}'\\)`));
  }
  assert.match(sql, /has_business_permission\(%L, business_id\)/);
  assert.match(sql, /current_app_role\(\) in \(''owner'', ''manager''\).*has_business_permission/);
});

test('tenant owners cannot edit global role defaults', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /role_permissions_write_platform_admin/);
  assert.doesNotMatch(sql, /create policy role_permissions_write_owner/);
});

test('user management functions reject wildcard browser origins', async () => {
  for (const name of ['create-user', 'update-user', 'add-existing-user', 'resend-invite']) {
    const source = await readFile(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /Access-Control-Allow-Origin['"]:\s*['"]\*['"]/);
    assert.match(source, /ALLOWED_ORIGINS/);
  }
});

test('business records are scoped to businesses the user can access', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20261123220000_scope_records_to_business.sql', import.meta.url), 'utf8');
  const scopedTables = ['customers', 'expenses', 'inventory', 'inventory_categories', 'purchases', 'purchase_items', 'suppliers', 'sales', 'sale_items', 'receipts', 'store_settings'];
  for (const table of scopedTables) {
    // every replacement policy on these tables must check the row's business
    const policies = [...migration.matchAll(new RegExp(`create policy \\w+ on public\\.${table} [^;]+;`, 'g'))].map((m) => m[0]);
    assert.ok(policies.length > 0, `${table} has replacement policies`);
    for (const policy of policies) {
      assert.match(policy, /business_id is not null and public\.(can_access_business|business_role_effective)\(business_id\)/, `${table}: ${policy.slice(0, 60)}`);
    }
  }
  // the old unscoped "any active user" policies must be dropped
  for (const old of ['inventory_select_active_users', 'sales_select_active_users', 'customers_select_active_users', 'inventory_manage_backoffice', 'store_settings_manage_admin']) {
    assert.match(migration, new RegExp(`drop policy if exists ${old} `));
  }
});

test('existing users remain restricted to their creating owner', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20261010152000_bind_staff_accounts_to_creating_owner.sql', import.meta.url), 'utf8');
  const edgeFunction = await readFile(new URL('../supabase/functions/add-existing-user/index.ts', import.meta.url), 'utf8');
  assert.match(migration, /account_owner_id/);
  assert.match(migration, /This user belongs to a different owner/);
  assert.match(edgeFunction, /target\.account_owner_id !== actor\.id/);
});
