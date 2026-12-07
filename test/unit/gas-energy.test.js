'use strict';

const assert = require('node:assert/strict');
const {areUnitsCompatible, buildUnitConfig, convertUnitValue} = require('../../lib/calculation');
const {diagnoseSourceConfig} = require('../../lib/source-overview');

const units = buildUnitConfig();

describe('gas and heating oil priced in kWh (#6, #935)', () => {
	it('needs kWh per unit to calculate a volume into energy', () => {
		assert.equal(areUnitsCompatible(units['m³'], units.kWh), false);
		assert.equal(areUnitsCompatible(units['m³'], units.kWh, 0, 10.3), true);
		assert.equal(areUnitsCompatible(units.l, units.kWh, 0, '9,8'), true);
		assert.equal(areUnitsCompatible(units['m³'], units.l), true);
	});

	it('converts the meter reading into energy', () => {
		assert.equal(convertUnitValue(100, units['m³'], units.kWh, 0, 10.3), 1030);
		assert.equal(convertUnitValue(100, units['m³'], units.MWh, 0, 10.3), 1.03);
		assert.equal(convertUnitValue(100, units['m³'], units.kWh), null);
		assert.equal(convertUnitValue(100, units.l, units.kWh, 0, 10), 1000);
	});

	it('is a problem without kWh per unit', () => {
		const pricesConfig = {gas: {unitType: 'kWh'}};
		assert.deepEqual(diagnoseSourceConfig({custom: {selectedPrice: 'gas'}, unit: 'm³', pricesConfig, unitConfig: units}), [{code: 'unitIncompatible', severity: 'error'}]);
		assert.deepEqual(diagnoseSourceConfig({custom: {selectedPrice: 'gas', energyPerUnit: 10.3}, unit: 'm³', pricesConfig, unitConfig: units}), []);
	});
});

describe('running time in hours, minutes and seconds (#918)', () => {
	const {resolveUnit} = require('../../lib/calculation');

	it('recognises time units and their spellings', () => {
		assert.equal(resolveUnit('h', units), 'h');
		assert.equal(resolveUnit('Std', units), 'h');
		assert.equal(resolveUnit('Minuten', units), 'min');
		assert.equal(resolveUnit('s', units), 's');
	});

	it('converts between hours, minutes and seconds', () => {
		assert.equal(Number(convertUnitValue(150, units.min, units.h).toFixed(9)), 2.5);
		assert.equal(Number(convertUnitValue(2, units.h, units.s).toFixed(6)), 7200);
		assert.equal(areUnitsCompatible(units.min, units.kWh), false);
	});
});
