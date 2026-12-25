// Sending packages to PubMed Central's SFTP account: settings are checked, only well-named zips go,
// and the command cannot be bent by what is in a setting or a file name
import {test, describe} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, mkdir, rm, symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {deliverySettings, packagesIn, sftpPlan, send} from '../server/pmc-send.mjs';

const good = {pmcDelivery: {host: 'ftp.example.org', user: 'medicine', keyFile: '/keys/pmc', directory: 'incoming'}};

describe('delivery settings', () => {
	test('missing settings say what to do, and nothing is guessed', () => {
		assert.throws(() => deliverySettings({}), /pmcDelivery.*not filled in/);
		assert.throws(() => deliverySettings({pmcDelivery: {host: 'h', user: 'u'}}), /keyFile/);
		assert.throws(() => deliverySettings({pmcDelivery: {...good.pmcDelivery, host: '-oProxyCommand=x'}}), /plain name/);
		assert.throws(() => deliverySettings({pmcDelivery: {...good.pmcDelivery, user: 'a b'}}), /plain name/);
		assert.throws(() => deliverySettings({pmcDelivery: {...good.pmcDelivery, directory: 'a"\nrm *'}}), /not allowed/);
	});
	test('good settings are read, with port 22 by default', () => {
		assert.deepEqual(deliverySettings(good), {host: 'ftp.example.org', user: 'medicine', keyFile: '/keys/pmc', directory: 'incoming', port: 22});
	});
});

describe('what is sent', () => {
	test('only non-empty zips with plain names, in order; folders and other files are left', async () => {
		const folder = await mkdtemp(path.join(tmpdir(), 'pmc-send-'));
		try {
			for (const name of ['b-1-1-e2.zip', 'a-1-1-e1.zip', 'notes.txt', 'bad name.zip', '-x.zip']) await writeFile(path.join(folder, name), 'zip');
			await writeFile(path.join(folder, 'empty.zip'), '');
			await mkdir(path.join(folder, 'nested.zip'));
			await symlink(path.join(folder, 'a-1-1-e1.zip'), path.join(folder, 'linked.zip'));
			assert.deepEqual((await packagesIn(folder)).map((f) => f.name), ['a-1-1-e1.zip', 'b-1-1-e2.zip']);
		} finally {
			await rm(folder, {recursive: true, force: true});
		}
	});
	test('only the newest revision of each package goes, and never the bundle of all of them', async () => {
		const folder = await mkdtemp(path.join(tmpdir(), 'pmc-send-'));
		try {
			for (const name of ['a-1-1-e1.zip', 'a-1-1-e1.r2.zip', 'a-1-1-e1.r10.zip', 'b-1-1-e2.zip', 'medicine-packages.zip']) await writeFile(path.join(folder, name), 'zip');
			assert.deepEqual((await packagesIn(folder)).map((f) => f.name), ['a-1-1-e1.r10.zip', 'b-1-1-e2.zip']);
		} finally {
			await rm(folder, {recursive: true, force: true});
		}
	});
	test('the plan uses a key, refuses unknown hosts and prompts, and puts the file under its own name', () => {
		const plan = sftpPlan(deliverySettings(good), {name: 'a-1-1-e1.zip', path: '/tmp/x/a-1-1-e1.zip'});
		assert.equal(plan.command, 'sftp');
		assert.ok(plan.args.includes('BatchMode=yes') && plan.args.includes('StrictHostKeyChecking=yes'));
		assert.equal(plan.args.at(-1), 'medicine@ftp.example.org');
		assert.equal(plan.batch, 'cd "incoming"\nput "/tmp/x/a-1-1-e1.zip" "a-1-1-e1.zip"\n');
		assert.throws(() => sftpPlan(deliverySettings(good), {name: 'a"\n.zip', path: 'p'}), /not allowed/);
	});
	test('rejects a path that could alter the SFTP batch instead of silently rewriting it', () => {
		for (const bad of ['/tmp/line\nbreak/a.zip', '/tmp/quote"here/a.zip', '/tmp/back\\slash/a.zip']) {
			assert.throws(() => sftpPlan(deliverySettings(good), {name: 'a-1-1-e1.zip', path: bad}), /not allowed/);
		}
		assert.throws(() => deliverySettings({pmcDelivery: {...good.pmcDelivery, port: -1}}), /port/);
		assert.throws(() => deliverySettings({pmcDelivery: {...good.pmcDelivery, port: 65536}}), /port/);
	});

	test('it stops at the first failure and reports only what was sent; an empty folder is an error', async () => {
		const folder = await mkdtemp(path.join(tmpdir(), 'pmc-send-'));
		try {
			await assert.rejects(send(good, folder, {runner: async () => {}, log: () => {}}), /no package/);
			for (const name of ['a-1-1-e1.zip', 'b-1-1-e2.zip', 'c-1-1-e3.zip']) await writeFile(path.join(folder, name), 'zip');
			const seen = [];
			await assert.rejects(send(good, folder, {log: () => {}, runner: async (plan) => {
				seen.push(plan.batch);
				if (seen.length === 2) throw new Error('refused');
			}}), /refused/);
			assert.equal(seen.length, 2);
			const all = await send(good, folder, {runner: async () => {}, log: () => {}});
			assert.deepEqual(all, ['a-1-1-e1.zip', 'b-1-1-e2.zip', 'c-1-1-e3.zip']);
		} finally {
			await rm(folder, {recursive: true, force: true});
		}
	});
});
