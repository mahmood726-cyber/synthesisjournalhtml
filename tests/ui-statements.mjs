// Fills in the statements on a submission screen the shortest way.
export async function fillStatements(page) {
	for (const box of await page.getByRole('group', {name: /^What .* did/}).all()) {
		await box.getByLabel('Writing – original draft').check();
	}
	const pick = (label, value) => page.getByLabel(label, {exact: true}).selectOption(value);
	await pick('Ethics approval and consent', 'not_required');
	await page.getByLabel('Ethics approval and consent: details').fill('Made-up study; nobody took part.');
	await pick('Data availability', 'no_data');
	await pick('Funding', 'none');
	await pick('Use of AI tools', 'none');
	await pick('Trial registration', 'not_a_trial');
	for (const box of await page.locator('input[name="check"]').all()) await box.check();
}
