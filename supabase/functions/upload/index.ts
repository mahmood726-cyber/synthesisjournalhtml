// Starts the upload function on the hosted service. The work is in handler.js.
import {createHandler} from './handler.js';

/** The secret key: set by hand, or whichever kind the service provides */
function secret(): string | undefined {
	const own = Deno.env.get('PJ_SECRET_KEY');
	if (own) return own;
	try {
		const provided = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
		if (provided) return provided;
	} catch { /* not in the expected form; try the older key */ }
	// The older service_role key, which the service is retiring
	return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
}

const secretKey = secret();
const url = Deno.env.get('SUPABASE_URL');
if (!url || !secretKey) throw new Error('SUPABASE_URL and a secret key are needed');

Deno.serve(createHandler({url, secretKey}));
