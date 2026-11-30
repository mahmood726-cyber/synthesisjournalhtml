// Fills in the names and statements on a submission screen the shortest way.
export async function fillStatements(page) {
	// Names in parts, wherever nothing is written yet
	for (const [end, value] of [['Given', 'Made'], ['Family', 'Up']]) {
		for (const box of await page.locator(`input[name$="${end}"]:visible`).all()) {
			if (!await box.inputValue()) await box.fill(value);
		}
	}
	for (const box of await page.getByRole('group', {name: /^What .* did/}).all()) {
		await box.getByRole('combobox').selectOption('each');
		await box.getByLabel('Writing – original draft').check();
	}
	const pick = (label, value) => page.getByLabel(label, {exact: true}).selectOption(value);
	await pick('Ethics approval and consent', 'not_required');
	await page.getByLabel('Ethics approval and consent: details').fill('Made-up study; nobody took part.');
	await pick('Data availability', 'no_data');
	await pick('Funding', 'none');
	await pick('Use of AI tools', 'none');
	await pick('Trial registration', 'not_a_trial');
	for (const box of await page.locator('input[name="checkAll"]').all()) await box.check();
}
