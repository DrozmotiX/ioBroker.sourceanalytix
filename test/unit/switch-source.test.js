'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const {buildUnitConfig} = require('../../lib/calculation');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);

function createAdapter({targetUnit = 'Wh', targetValue = 2_000_000, targetCustom = undefined} = {}) {
	const adapter = Object.create(Sourceanalytix.prototype);
	const objects = {
		'old.energy': {type: 'state', common: {unit: 'kWh', custom: {'sourceanalytix.0': {enabled: true, selectedPrice: 'Strom', start_day: 4990, alias: ''}}}},
		'new.energy': {type: 'state', common: {unit: targetUnit, custom: targetCustom}},
	};
	const writes = [];
	Object.assign(adapter, {
		namespace: 'sourceanalytix.0',
		unitPriceDef: {unitConfig: buildUnitConfig(), pricesConfig: {}},
		previousCalculationRounded: {},
		statisticsJsonSnapshots: {},
		statisticsJsonTimers: {},
		statisticsJsonLastValues: {},
		log: {debug: () => {}, info: () => {}, warn: () => {}, error: () => {}},
		activeStates: {'old.energy': {
			stateDetails: {deviceName: 'house', name: 'House meter', alias: '', useUnit: 'kWh', stateUnit: 'kWh', pulsesPerUnit: 0, energyPerUnit: 0},
			calcValues: {cumulativeValue: 5000, valueAtDeviceReset: 100},
		}},
		getForeignObjectAsync: async id => objects[id] || null,
		getForeignStateAsync: async () => ({val: targetValue}),
		unsubscribeForeignStates: () => {},
		extendObjectAsync: async (id, obj) => { writes.push(['object', id, obj]); },
		extendForeignObjectAsync: async (id, obj) => { writes.push(['foreign', id, obj]); },
	});
	return {adapter, writes};
}

describe('switch the datapoint of a source (#1271)', () => {
	it('continues the total with the new datapoint in the calculation unit', async () => {
		const {adapter, writes} = createAdapter();
		const preview = await adapter.switchSource('old.energy', 'new.energy', true);
		assert.deepEqual(preview, {ok: true, unit: 'kWh', cumulative: 5000, reading: 2000, valueAtDeviceReset: 3000, outputId: 'house'});
		assert.equal(writes.length, 0);

		await adapter.switchSource('old.energy', 'new.energy', false);
		assert.equal(adapter.activeStates['old.energy'], undefined);
		assert.deepEqual(writes[0], ['object', 'house', {native: {sourceState: 'new.energy'}}]);
		assert.deepEqual(writes[1], ['foreign', 'old.energy', {common: {custom: {'sourceanalytix.0': null}}}]);
		const custom = writes[2][2].common.custom['sourceanalytix.0'];
		assert.equal(writes[2][1], 'new.energy');
		assert.deepEqual(
			[custom.outputId, custom.alias, custom.cumulativeValue, custom.valueAtDeviceReset, custom.start_day, custom.selectedPrice],
			['house', 'House meter', 5000, 3000, 4990, 'Strom'],
		);
	});

	it('refuses other units, sources and missing values', async () => {
		assert.equal((await createAdapter({targetUnit: 'm³'}).adapter.switchSource('old.energy', 'new.energy', true)).error, 'unitIncompatible');
		assert.equal((await createAdapter({targetCustom: {'sourceanalytix.0': {enabled: true}}}).adapter.switchSource('old.energy', 'new.energy', true)).error, 'alreadySource');
		assert.equal((await createAdapter({targetValue: 'n/a'}).adapter.switchSource('old.energy', 'new.energy', true)).error, 'invalidValue');
		assert.equal((await createAdapter().adapter.switchSource('old.energy', 'missing', true)).error, 'sourceNotFound');
	});
});
