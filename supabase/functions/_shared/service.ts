// What every function needs to reach the database with the service's own rights.

export function serviceAddress(): string {
	const url = Deno.env.get('SUPABASE_URL');
	if (!url) throw new Error('SUPABASE_URL is needed');
	return url;
}

/** The secret key: set by hand, or whichever kind the service provides */
export function secretKey(): string {
	const own = Deno.env.get('PJ_SECRET_KEY');
	if (own) return own;
	try {
		const provided = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
		if (provided) return provided;
	} catch { /* not in the expected form; try the older key */ }
	// The older service_role key, which the service is retiring
	const older = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
	if (!older) throw new Error('a secret key is needed');
	return older;
}
