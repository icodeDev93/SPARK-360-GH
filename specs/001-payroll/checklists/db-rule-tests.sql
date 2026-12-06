-- Payroll database rule tests. Run ONLY against a throwaway copy of staging, as postgres:
--   psql -d gs_paytest -f db-rule-tests.sql
-- Each block prints PASS/FAIL. Expected failures are caught and reported as PASS.
--
-- Test people (staging copy): business 59ee92d3-…, owner 768bb4bc-…,
-- manager "kofi" 5fa0c592-… (given payroll), manager "joshua" e69c6d35-… (no payroll),
-- attendant 6f4da630-… (payroll force-granted in overrides, must still be refused).

\set ON_ERROR_STOP on
\set B '59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f'
\set OTHER 'c6f9e6a9-add5-456a-995b-99aad3b173cc'

-- Setup (as postgres)
update public.business_users set permission_overrides = '{"granted":["payroll"],"revoked":[]}'
  where business_id = :'B' and user_id in ('5fa0c592-fe19-46c2-867f-972a8e6418e7', '6f4da630-fda5-4cc2-b6f0-384f09d6e91d');

create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

create table pg_temp.results (n serial, name text, ok boolean, detail text);
grant all on pg_temp.results to authenticated;
grant usage on sequence pg_temp.results_n_seq to authenticated;

-- check(name, sql, expect_error)
create or replace function pg_temp.t(p_name text, p_sql text, p_expect_error boolean, p_uid uuid) returns void
language plpgsql as $$
declare v text;
begin
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    execute p_sql into v;
    execute 'reset role';
    insert into pg_temp.results (name, ok, detail) values (p_name, not p_expect_error, coalesce(v, '(no value)'));
  exception when others then
    execute 'reset role';
    insert into pg_temp.results (name, ok, detail) values (p_name, p_expect_error, sqlerrm);
  end;
end $$;

begin;
\set OWNER '768bb4bc-266f-414d-8e88-95fe3f35d4e7'
\set KOFI '5fa0c592-fe19-46c2-867f-972a8e6418e7'
\set JOSH 'e69c6d35-a814-4b51-bc5f-0a745a0d9dbf'
\set CASH '6f4da630-fda5-4cc2-b6f0-384f09d6e91d'

-- Employees
select pg_temp.t('owner adds monthly employee', $q$ insert into public.payroll_employees (id, business_id, full_name, pay_type, pay_amount, payment_method) values ('00000000-0000-4000-8000-000000000001', '59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'Ama Cook', 'monthly', 2500, 'MoMo') returning full_name $q$, false, :'OWNER');
select pg_temp.t('owner adds daily employee', $q$ insert into public.payroll_employees (id, business_id, full_name, pay_type, pay_amount) values ('00000000-0000-4000-8000-000000000002', '59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'Kojo Cleaner', 'daily', 80) returning full_name $q$, false, :'OWNER');
select pg_temp.t('manager+payroll adds weekly employee with pay', $q$ insert into public.payroll_employees (id, business_id, full_name, pay_type, pay_amount) values ('00000000-0000-4000-8000-000000000003', '59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'Yaw Rider', 'weekly', 400) returning full_name $q$, false, :'KOFI');
select pg_temp.t('manager+payroll adds a 4th employee', $q$ insert into public.payroll_employees (id, business_id, full_name, pay_type, pay_amount) values ('00000000-0000-4000-8000-000000000004', '59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'Efua Server', 'monthly', 1200) returning full_name $q$, false, :'KOFI');
select pg_temp.t('manager+payroll sees 4 employees', $q$ select count(*)::text from public.payroll_employees $q$, false, :'KOFI');
select pg_temp.t('manager+payroll CANNOT change pay', $q$ update public.payroll_employees set pay_amount = 9999 where id = '00000000-0000-4000-8000-000000000001' returning pay_amount::text $q$, true, :'KOFI');
select pg_temp.t('manager+payroll can change phone', $q$ update public.payroll_employees set phone = '0240000000' where id = '00000000-0000-4000-8000-000000000001' returning phone $q$, false, :'KOFI');
select pg_temp.t('owner can change pay', $q$ update public.payroll_employees set pay_amount = 2500 where id = '00000000-0000-4000-8000-000000000001' returning pay_amount::text $q$, false, :'OWNER');
select pg_temp.t('blank name refused', $q$ insert into public.payroll_employees (business_id, full_name) values ('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', '  ') returning id::text $q$, true, :'OWNER');
select pg_temp.t('manager WITHOUT payroll sees 0', $q$ select count(*)::text from public.payroll_employees $q$, false, :'JOSH');
select pg_temp.t('manager WITHOUT payroll cannot add', $q$ insert into public.payroll_employees (business_id, full_name) values ('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'X') returning id::text $q$, true, :'JOSH');
select pg_temp.t('attendant with forced payroll sees 0', $q$ select count(*)::text from public.payroll_employees $q$, false, :'CASH');
select pg_temp.t('attendant with forced payroll cannot add', $q$ insert into public.payroll_employees (business_id, full_name) values ('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'X') returning id::text $q$, true, :'CASH');
select pg_temp.t('recurring allowance added', $q$ insert into public.payroll_employee_items (business_id, employee_id, kind, name, amount) values ('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', '00000000-0000-4000-8000-000000000001', 'allowance', 'Transport', 100) returning name $q$, false, :'KOFI');

-- Settings
select pg_temp.t('manager+payroll cannot write settings', $q$ insert into public.payroll_settings (business_id, ssnit_enabled) values ('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', true) returning 'x' $q$, true, :'KOFI');
select pg_temp.t('owner writes settings', $q$ insert into public.payroll_settings (business_id, pay_cycle, payday) values ('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'monthly', 28) on conflict (business_id) do update set payday = 28 returning payday::text $q$, false, :'OWNER');
select pg_temp.t('manager+payroll reads settings', $q$ select count(*)::text from public.payroll_settings $q$, false, :'KOFI');

-- Runs
select pg_temp.t('direct insert into runs refused', $q$ insert into public.payroll_runs (business_id, label, period_start, period_end) values ('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'x', '2026-12-01', '2026-12-31') returning id::text $q$, true, :'OWNER');
select pg_temp.t('manager+payroll creates December run', $q$ select public.payroll_create_run('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'December 2026', 'monthly', '2026-12-01', '2026-12-31',
  '[{"employee_id":"00000000-0000-4000-8000-000000000001","units":1,"earnings":[{"name":"Transport","amount":100,"kind":"recurring"},{"name":"Bonus","amount":200,"kind":"bonus"}],"deductions":[],"payment_method":"MoMo"},
    {"employee_id":"00000000-0000-4000-8000-000000000002","units":22,"earnings":[],"deductions":[]},
    {"employee_id":"00000000-0000-4000-8000-000000000003","units":4,"earnings":[],"deductions":[]}]'::jsonb)::text $q$, false, :'KOFI');
select pg_temp.t('run totals: gross 6160, 3 people', $q$ select total_gross::text || ' / ' || total_net::text || ' / ' || employee_count from public.payroll_runs where label = 'December 2026' $q$, false, :'KOFI');
select pg_temp.t('line pay taken from employee record (2500)', $q$ select rate::text || ' ' || gross_pay::text from public.payroll_run_lines where employee_id = '00000000-0000-4000-8000-000000000001' $q$, false, :'KOFI');
select pg_temp.t('overlapping run refused', $q$ select public.payroll_create_run('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'Dup', 'monthly', '2026-12-15', '2027-01-14', '[{"employee_id":"00000000-0000-4000-8000-000000000001"}]'::jsonb)::text $q$, true, :'KOFI');
select pg_temp.t('draft: change days to 20', $q$ update public.payroll_run_lines set units = 20 where employee_id = '00000000-0000-4000-8000-000000000002' returning gross_pay::text $q$, false, :'KOFI');
select pg_temp.t('run total updated (6000)', $q$ select total_gross::text from public.payroll_runs where label = 'December 2026' $q$, false, :'KOFI');
select pg_temp.t('manager cannot change line rate', $q$ update public.payroll_run_lines set rate = 5000 where employee_id = '00000000-0000-4000-8000-000000000001' returning rate::text $q$, true, :'KOFI');
select pg_temp.t('deductions above pay refused', $q$ update public.payroll_run_lines set deductions = '[{"name":"Loss","amount":99999,"kind":"one_off"}]' where employee_id = '00000000-0000-4000-8000-000000000003' returning net_pay::text $q$, true, :'KOFI');
select pg_temp.t('negative item refused', $q$ update public.payroll_run_lines set earnings = '[{"name":"Odd","amount":-5}]' where employee_id = '00000000-0000-4000-8000-000000000003' returning net_pay::text $q$, true, :'KOFI');
select pg_temp.t('status change by direct update refused', $q$ update public.payroll_runs set status = 'paid' where label = 'December 2026' returning status $q$, true, :'KOFI');
select pg_temp.t('label can be edited in draft', $q$ update public.payroll_runs set notes = 'checked' where label = 'December 2026' returning notes $q$, false, :'KOFI');
select pg_temp.t('pay before approval refused', $q$ select public.payroll_pay_lines((select id from public.payroll_runs where label = 'December 2026'), '[]', '2026-12-28')::text $q$, true, :'KOFI');
select pg_temp.t('manager+payroll approves', $q$ select public.payroll_set_run_status((select id from public.payroll_runs where label = 'December 2026'), 'approved')::text $q$, false, :'KOFI');
select pg_temp.t('approved: line edit refused', $q$ update public.payroll_run_lines set units = 21 where employee_id = '00000000-0000-4000-8000-000000000002' returning units::text $q$, true, :'KOFI');
select pg_temp.t('approved: line delete refused', $q$ delete from public.payroll_run_lines where employee_id = '00000000-0000-4000-8000-000000000002' returning id::text $q$, true, :'KOFI');
select pg_temp.t('send back to draft', $q$ select public.payroll_set_run_status((select id from public.payroll_runs where label = 'December 2026'), 'draft')::text $q$, false, :'KOFI');
select pg_temp.t('approve again', $q$ select public.payroll_set_run_status((select id from public.payroll_runs where label = 'December 2026'), 'approved')::text $q$, false, :'KOFI');
select pg_temp.t('pay one line first (Ama by Cash)', $q$ select public.payroll_pay_lines((select id from public.payroll_runs where label = 'December 2026'), jsonb_build_array(jsonb_build_object('line_id', (select id from public.payroll_run_lines where employee_id = '00000000-0000-4000-8000-000000000001'), 'payment_method', 'Cash')), '2026-12-28')::text $q$, false, :'KOFI');
select pg_temp.t('run still approved after partial pay', $q$ select status from public.payroll_runs where label = 'December 2026' $q$, false, :'KOFI');
select pg_temp.t('cannot send back after partial pay', $q$ select public.payroll_set_run_status((select id from public.payroll_runs where label = 'December 2026'), 'draft')::text $q$, true, :'KOFI');
select pg_temp.t('pay the rest', $q$ select public.payroll_pay_lines((select id from public.payroll_runs where label = 'December 2026'), '[]', '2026-12-28')::text $q$, false, :'KOFI');
select pg_temp.t('run is paid', $q$ select status || ' by ' || paid_by_name from public.payroll_runs where label = 'December 2026' $q$, false, :'KOFI');
select pg_temp.t('Salaries expenses = total net (2 payment rows)', $q$ select string_agg(amount::text || ' ' || paid_by, ', ' order by amount) || ' | net ' || (select total_net::text from public.payroll_runs where label = 'December 2026') from public.expenses where payroll_run_id = (select id from public.payroll_runs where label = 'December 2026') $q$, false, :'OWNER');
select pg_temp.t('paid run: notes edit refused', $q$ update public.payroll_runs set notes = 'x' where label = 'December 2026' returning notes $q$, true, :'OWNER');
select pg_temp.t('paid run: cancel refused', $q$ select public.payroll_set_run_status((select id from public.payroll_runs where label = 'December 2026'), 'cancelled', 'oops')::text $q$, true, :'OWNER');
select pg_temp.t('owner cannot delete a paid employee', $q$ delete from public.payroll_employees where id = '00000000-0000-4000-8000-000000000001' returning id::text $q$, true, :'OWNER');
select pg_temp.t('manager delete removes nothing', $q$ with d as (delete from public.payroll_employees where id = '00000000-0000-4000-8000-000000000004' returning id) select count(*)::text from d $q$, false, :'KOFI');

-- Advances
select pg_temp.t('record ₵300 advance at ₵100/run', $q$ select public.payroll_record_advance('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', '00000000-0000-4000-8000-000000000003', 'advance', 300, '2027-01-02', 'per_run', 100, 'Cash', 'School fees')::text $q$, false, :'KOFI');
select pg_temp.t('advance expense recorded (300)', $q$ select amount::text || ' ' || description from public.expenses where payroll_advance_id is not null $q$, false, :'OWNER');
select pg_temp.t('direct insert into advances refused', $q$ insert into public.payroll_advances (business_id, employee_id, amount) values ('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', '00000000-0000-4000-8000-000000000003', 50) returning id::text $q$, true, :'OWNER');
select pg_temp.t('January run with ₵100 repayment', $q$ select public.payroll_create_run('59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f', 'January 2027', 'monthly', '2027-01-01', '2027-01-31',
  jsonb_build_array(jsonb_build_object('employee_id','00000000-0000-4000-8000-000000000003','units',4,'deductions', jsonb_build_array(jsonb_build_object('name','Advance repayment','amount',100,'kind','advance','advanceId',(select id from public.payroll_advances limit 1))))))::text $q$, false, :'KOFI');
select pg_temp.t('cancel needs a reason', $q$ select public.payroll_set_run_status((select id from public.payroll_runs where label = 'January 2027'), 'cancelled', '')::text $q$, true, :'KOFI');
select pg_temp.t('approve January', $q$ select public.payroll_set_run_status((select id from public.payroll_runs where label = 'January 2027'), 'approved')::text $q$, false, :'KOFI');
select pg_temp.t('pay January', $q$ select public.payroll_pay_lines((select id from public.payroll_runs where label = 'January 2027'), '[]', '2027-01-30')::text $q$, false, :'KOFI');
select pg_temp.t('advance repaid 100, still open', $q$ select repaid::text || ' ' || status from public.payroll_advances limit 1 $q$, false, :'KOFI');
select pg_temp.t('January expense is net (1500 = 1600 - 100)', $q$ select string_agg(amount::text, ',') from public.expenses where payroll_run_id = (select id from public.payroll_runs where label = 'January 2027') $q$, false, :'OWNER');

-- Isolation and statutory snapshot
select pg_temp.t('owner turns SSNIT+PAYE on', $q$ update public.payroll_settings set ssnit_enabled = true, paye_enabled = true where business_id = '59ee92d3-ab1f-4fea-bc50-592e0e7f9b3f' returning ssnit_enabled::text $q$, false, :'OWNER');
select pg_temp.t('old run snapshot unchanged (ssnit off)', $q$ select statutory_snapshot ->> 'ssnit_enabled' from public.payroll_runs where label = 'December 2026' $q$, false, :'OWNER');
commit;

-- Another business's payroll is invisible.
insert into public.payroll_employees (business_id, full_name) values (:'OTHER', 'Other business worker');
begin;
select pg_temp.t('manager+payroll sees only own business (4)', $q$ select count(*)::text from public.payroll_employees $q$, false, :'KOFI');
select pg_temp.t('owner sees only own business rows', $q$ select count(*)::text from public.payroll_employees where business_id = 'c6f9e6a9-add5-456a-995b-99aad3b173cc' $q$, false, :'OWNER');
commit;

select n, case when ok then 'PASS' else 'FAIL' end as result, name, left(detail, 140) as detail from pg_temp.results order by n;
