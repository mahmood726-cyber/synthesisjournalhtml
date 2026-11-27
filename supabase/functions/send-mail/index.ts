// Starts the mail function on the hosted service. The work is in handler.js.
import {createMailHandler} from './handler.js';
import {serviceAddress, secretKey} from '../_shared/service.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(createMailHandler({
	url: serviceAddress(),
	secretKey: secretKey(),
	service: env('MAIL_SERVICE'),
	apiKey: env('MAIL_API_KEY'),
	from: env('MAIL_FROM'),
	siteUrl: env('MAIL_SITE_URL'),
	cronSecret: env('MAIL_CRON_SECRET'),
	// Only for tests: another address in place of the e-mail service's own
	apiUrl: env('MAIL_API_URL'),
}));
