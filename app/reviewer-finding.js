// Who might review a manuscript. No browser needed: it works from what the
// editor can already read, so it can show nothing the editor could not see.

/** An address without the "+word" some people add to it */
export const sameAddressForm = (email) => String(email ?? '').trim().toLowerCase().replace(/\+[^@]*@/, '@');

const nameForm = (name) => String(name ?? '').normalize('NFKC').toLocaleLowerCase()
	.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Whether a person the authors named is this person: by address, or by name */
export function isNamed(entry, person) {
	const address = sameAddressForm(entry?.email);
	if (address && address === sameAddressForm(person.email)) return true;
	const name = nameForm(entry?.name);
	return Boolean(name) && name === nameForm(person.name);
}

/** The entry of a list that names this person, or nothing */
export const namedIn = (list, person) => (list ?? []).find((entry) => isNamed(entry, person));
