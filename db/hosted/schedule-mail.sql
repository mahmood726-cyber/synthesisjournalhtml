-- Has the service call the mail function every minute. Run once in the dashboard's
-- SQL editor, after replacing the two values in capitals. The secret is the same
-- one given to the function as MAIL_CRON_SECRET; it is kept in the service's vault.
-- To stop: select cron.unschedule('plainjournal-mail');

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('SERVICE_ADDRESS', 'plainjournal_address');
select vault.create_secret('CRON_SECRET', 'plainjournal_mail_secret');

select cron.schedule('plainjournal-mail', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets
            where name = 'plainjournal_address') || '/functions/v1/send-mail',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets
                        where name = 'plainjournal_mail_secret')),
    body := '{}'::jsonb)
$job$);
