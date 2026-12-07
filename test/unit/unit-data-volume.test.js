'use strict';

const assert = require('node:assert/strict');
const {buildUnitConfig, convertUnitValue, resolveUnit, areUnitsCompatible} = require('../../lib/calculation');

const units = buildUnitConfig();

describe('data volume units (#240)', () => {
	it('converts decimal and binary prefixes and bits', () => {
		assert.ok(Math.abs(convertUnitValue(1, units.MiB, units.KiB) - 1024) < 1e-9);
		assert.ok(Math.abs(convertUnitValue(1, units.GiB, units.MB) - 1073.741824) < 1e-9);
		assert.ok(Math.abs(convertUnitValue(8, units.bit, units.B) - 1) < 1e-12);
		assert.ok(Math.abs(convertUnitValue(1000, units.Mbit, units.MB) - 125) < 1e-9);
		assert.equal(areUnitsCompatible(units.GB, units.kWh), false);
	});

	it('recognises common spellings', () => {
		assert.equal(resolveUnit('KB', units), 'kB');
		assert.equal(resolveUnit('Bytes', units), 'B');
		assert.equal(resolveUnit('mbit', units), 'Mbit');
	});
});
