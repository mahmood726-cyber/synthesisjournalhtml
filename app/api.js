// A small page that works in the journal with an API key alone. It is also the
// shortest example of how to write a page of your own: see docs/api.md.
const $ = (id) => document.getElementById(id);

/** One request to the journal. The key travels in a header, never in the address. */
async function ask(key, route, input) {
	const response = await fetch(`/api/${route}`, {method: 'POST', credentials: 'omit',
		headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
		body: JSON.stringify(input)});
	const answer = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(answer.message ?? `the journal answered ${response.status}`);
	return answer;
}

$('kind').addEventListener('change', () => {
	const none = $('kind').value === 'functions';
	$('name-field').hidden = none;
	$('values-field').hidden = none;
});

$('ask').addEventListener('submit', async (event) => {
	event.preventDefault();
	const say = (words) => ($('message').textContent = words);
	$('answer').textContent = '';
	try {
		const key = $('key').value.trim();
		// Only keys go in this box: a password typed here by mistake is not sent
		if (!key.startsWith('pjk_')) throw new Error('enter an API key: it starts with pjk_');
		const kind = $('kind').value;
		let input = {};
		if (kind !== 'functions') {
			let values;
			try {
				values = JSON.parse($('values').value.trim() || '{}');
			} catch {
				throw new Error('the values are not valid JSON');
			}
			const name = $('name').value.trim();
			input = kind === 'select' ? {table: name, where: values} : {fn: name, args: values};
		}
		say('Working…');
		const answer = await ask(key, kind, input);
		$('answer').textContent = JSON.stringify(answer, null, 2);
		say('Done.');
	} catch (error) {
		say(error.message);
	}
});
