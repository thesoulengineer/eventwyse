-- 08: scheduled jobs
-- cron.schedule with a job name is an upsert, so re-running is safe.

select cron.schedule(
  'expire-overdue-registrations',
  '*/5 * * * *',
  $$select public.expire_overdue();$$
);
