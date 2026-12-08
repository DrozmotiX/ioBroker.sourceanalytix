'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
/** @type {any} */
const ioPackage = require('../../io-package.json');
/** @type {any} */
const pack = require('../../package.json');

describe('VIS-2 widgets', () => {
	const set = ioPackage.common.visWidgets.vis2SourceAnalytixWidgets;

	it('are announced to vis-2 and restart it after an update', () => {
		assert.equal(set.url, 'sourceanalytix/customWidgets.js');
		assert.equal(set.i18n, 'component');
		assert.deepEqual(ioPackage.common.restartAdapters, ['vis-2']);
		assert.ok(pack.files.includes('widgets'));
	});

	it('ship the built bundle with every announced widget', () => {
		const manifest = JSON.parse(fs.readFileSync(path.join(root, 'widgets/sourceanalytix/mf-manifest.json'), 'utf8'));
		assert.equal(manifest.name, set.name);
		const exposed = manifest.exposes.map(/** @param {{name: string}} entry */ entry => entry.name);
		for (const component of [...set.components, 'translations']) {
			assert.ok(exposed.includes(component), component);
		}
		assert.ok(fs.existsSync(path.join(root, 'widgets', set.url)));
	});

	it('have a preview image for every widget', () => {
		for (const file of fs.readdirSync(path.join(root, 'src-widgets/src')).filter(name => /^[A-Z].*\.tsx$/.test(name))) {
			const source = fs.readFileSync(path.join(root, 'src-widgets/src', file), 'utf8');
			const preview = source.match(/visPrev: 'widgets\/(sourceanalytix\/img\/[^']+)'/);
			if (!preview) continue;
			assert.ok(fs.existsSync(path.join(root, 'widgets', preview[1])), `${file}: ${preview[1]}`);
		}
	});

	it('have every text in all eleven languages', () => {
		const dir = path.join(root, 'src-widgets/src/i18n');
		const en = JSON.parse(fs.readFileSync(path.join(dir, 'en.json'), 'utf8'));
		for (const lang of ['de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn']) {
			const texts = JSON.parse(fs.readFileSync(path.join(dir, `${lang}.json`), 'utf8'));
			assert.deepEqual(Object.keys(texts).sort(), Object.keys(en).sort(), lang);
		}
	});
});
