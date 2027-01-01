'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const {sumGroup, getGroupId, normalizeGroupName} = require('../../lib/group-sums');
const {isEditableSourceSetting} = require('../../lib/source-overview');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);

function snapshot(unit, day, year, costs, previousDay = null) {
	return {
		source: {unit},
		quantity: {type: 'consumed', current: {day, week: null, month: null, quarter: null, year}, previous: {day: previousDay, week: null, month: null, quarter: null, year: null}},
		financial: costs === null ? null : {type: 'costs', currency: '€', current: {day: costs, week: null, month: null, quarter: null, year: costs}, previous: null},
	};
}

describe('sum groups across sources (#60)', () => {
	it('adds the period values of all sources with the same unit', () => {
		const result = sumGroup([
			{sourceId: 'a', snapshot: snapshot('kWh', 1.5, 100, 0.5, 2)},
			{sourceId: 'b', snapshot: snapshot('kWh', 2.25, 50, 0.75)},
			{sourceId: 'c', snapshot: snapshot('m³', 9, 9, null)},
		]);
		assert.deepEqual(result.categories.consumed, {kind: 'quantity', unit: 'kWh', values: {'01_currentDay': 3.75, '05_currentYear': 150, '01_previousDay': 2}});
		assert.deepEqual(result.categories.costs, {kind: 'financial', unit: '€', values: {'01_currentDay': 1.25, '05_currentYear': 1.25}});
		assert.deepEqual(result.skipped, ['c']);
	});

	it('normalizes group names and IDs', () => {
		assert.equal(normalizeGroupName('  Haus '), 'Haus');
		assert.equal(normalizeGroupName(5), '');
		assert.equal(getGroupId('Haus & Garten'), 'Haus___Garten');
		assert.equal(isEditableSourceSetting('sumGroup'), true);
	});

	it('writes the sums and removes groups that are no longer used', async () => {
		const adapter = Object.create(Sourceanalytix.prototype);
		const states = {};
		const objects = {};
		const deleted = [];
		Object.assign(adapter, {
			namespace: 'sourceanalytix.0',
			config: {decimalsQuantity: 3, decimalsCosts: 2},
			groupObjects: new Set(),
			groupNames: null,
			groupUnitHints: {},
			log: {debug: () => {}, info: () => {}, warn: () => {}, error: () => {}},
			activeStates: {
				a: {stateDetails: {sumGroup: 'Haus'}},
				b: {stateDetails: {sumGroup: 'Haus'}},
				c: {stateDetails: {sumGroup: ''}},
			},
			statisticsJsonSnapshots: {
				a: snapshot('kWh', 1.0004, 10, 0.333),
				b: snapshot('kWh', 2, 20, 0.333),
				c: snapshot('kWh', 5, 5, 5),
			},
			extendObjectIfChanged: async (id, obj) => { objects[id] = obj; },
			setStateChangedAsync: async (id, state) => { states[id] = state.val; },
			getObjectViewAsync: async () => ({rows: [{id: 'sourceanalytix.0.groups.Haus'}, {id: 'sourceanalytix.0.groups.Alt'}, {id: 'sourceanalytix.0.groups.Haus.consumed'}]}),
			delObjectAsync: async id => { deleted.push(id); },
		});
		await adapter.writeGroupSums();
		assert.equal(states['groups.Haus.consumed.01_currentDay'], 3);
		assert.equal(states['groups.Haus.consumed.05_currentYear'], 30);
		assert.equal(states['groups.Haus.costs.01_currentDay'], 0.67);
		assert.equal(objects['groups.Haus.consumed.01_currentDay'].common.unit, 'kWh');
		assert.equal(objects['groups.Haus.costs.05_currentYear'].common.unit, '€');
		assert.equal(objects['groups.Haus'].type, 'channel');
		assert.deepEqual(deleted, ['groups.Alt']);
	});

	it('mentions a source with another unit once and still adds its costs', async () => {
		const adapter = Object.create(Sourceanalytix.prototype);
		const states = {};
		const logs = [];
		Object.assign(adapter, {
			config: {decimalsQuantity: 3, decimalsCosts: 2},
			groupObjects: new Set(),
			groupNames: 'Haus',
			groupUnitHints: {},
			log: {info: message => logs.push(message), warn: () => assert.fail('no warning expected')},
			activeStates: {a: {stateDetails: {sumGroup: 'Haus'}}, water: {stateDetails: {sumGroup: 'Haus'}}},
			statisticsJsonSnapshots: {a: snapshot('kWh', 1, 10, 2), water: snapshot('m³', 5, 50, 3)},
			extendObjectIfChanged: async () => {},
			setStateChangedAsync: async (id, state) => { states[id] = state.val; },
			errorHandling: (context, error) => { throw error; },
		});
		await adapter.writeGroupSums();
		await adapter.writeGroupSums();
		assert.equal(logs.length, 1);
		assert.match(logs[0], /leaves out: water$/);
		assert.equal(states['groups.Haus.consumed.01_currentDay'], 1);
		assert.equal(states['groups.Haus.costs.01_currentDay'], 5);
	});
});
