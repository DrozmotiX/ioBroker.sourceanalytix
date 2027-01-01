'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const {compareFolders, getFolderObject, getParentFolderIds, getPeriodStateName, getStateRole} = require('../../lib/state-names');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
const {buildUnitConfig} = require('../../lib/calculation');
Reflect.set(Module, '_load', originalModuleLoad);

describe('readable names and roles of the output states (#1318)', () => {
	it('translates the period states into all languages', () => {
		const name = getPeriodStateName('consumed', '01_currentDay');
		assert.equal(name.en, 'Consumption · today');
		assert.equal(name.de, 'Verbrauch · heute');
		assert.equal(Object.keys(name).length, 11);
		assert.equal(getPeriodStateName('costs', '06_previousBillingYear').de, 'Kosten · voriges Abrechnungsjahr');
		assert.equal(getPeriodStateName('consumed', 'months.01_January'), null);
	});

	it('uses energy roles only for energy', () => {
		assert.equal(getStateRole('consumed', 'Watt_hour'), 'value.energy.consumed');
		assert.equal(getStateRole('delivered', 'Watt_hour'), 'value.energy.produced');
		assert.equal(getStateRole('costs', 'Watt_hour'), 'value');
		assert.equal(getStateRole('consumed', 'Cubic_meter'), 'value');
	});

	it('creates the period states with name, role and currency', async () => {
		const adapter = Object.create(Sourceanalytix.prototype);
		const objects = {};
		Object.assign(adapter, {
			currency: '€',
			actualDate: {year: 2026},
			unitPriceDef: {unitConfig: buildUnitConfig()},
			activeStates: {src: {stateDetails: {deviceName: 'meter', headCategory: 'consumed', financialCategory: 'costs', consumption: true, costs: true, meter_values: true, useUnit: 'kWh'}}},
			log: {debug: () => {}, info: () => {}, warn: () => {}, error: () => {}},
			extendObjectIfChanged: async (id, obj) => { objects[id] = obj.common; },
			localDeleteState: async () => {},
		});
		await adapter.doLocalStateCreate('src', '03_previousMonth', '03_previousMonth', false, false, true);
		assert.deepEqual(
			[objects['meter.currentYear.consumed.03_previousMonth'].name.en, objects['meter.currentYear.consumed.03_previousMonth'].role, objects['meter.currentYear.consumed.03_previousMonth'].unit],
			['Consumption · last month', 'value.energy.consumed', 'kWh'],
		);
		assert.deepEqual(
			[objects['meter.currentYear.costs.03_previousMonth'].name.de, objects['meter.currentYear.costs.03_previousMonth'].role, objects['meter.currentYear.costs.03_previousMonth'].unit],
			['Kosten · Vormonat', 'value', '€'],
		);
		assert.equal(objects['meter.currentYear.meterReadings.03_previousMonth'].name.en, 'Meter reading · last month');
	});
});

describe('folders above the output states (#1375)', () => {
	function createTree(initial) {
		const objects = new Map(Object.entries(initial));
		const adapter = Object.create(Sourceanalytix.prototype);
		Object.assign(adapter, {
			namespace: 'sourceanalytix.0',
			log: {info: () => {}},
			errorHandling: (context, error) => { throw error; },
			getObjectAsync: async id => objects.get(id) || null,
			extendObjectAsync: async (id, object) => { objects.set(id, {...objects.get(id), ...object}); },
			delObjectAsync: async id => { objects.delete(id); },
			getObjectListAsync: async () => ({rows: [...objects].map(([id, value]) => ({id: `sourceanalytix.0.${id}`, value}))}),
		});
		return {adapter, objects};
	}

	it('leaves the output folder itself to the source', () => {
		assert.deepEqual(getParentFolderIds('meter.2026.consumed.months.01_January'), ['meter.2026', 'meter.2026.consumed', 'meter.2026.consumed.months']);
		assert.deepEqual(getParentFolderIds('meter.cumulativeReading'), []);
		assert.deepEqual(getParentFolderIds('priceDefinitions.Gas.price'), ['priceDefinitions', 'priceDefinitions.Gas']);
		assert.equal(getFolderObject('meter.2026.consumed.months').common.name.de, 'Monate');
		assert.equal(getFolderObject('meter.2026').common.name, '2026');
	});

	it('creates the folders together with a new state and keeps existing objects', async () => {
		const {adapter, objects} = createTree({meter: {type: 'device'}, 'meter.2026': {type: 'channel'}});
		await adapter.localSetObject('meter.2026.consumed.months.01_January', {name: '01_January', unit: 'kWh'});
		assert.deepEqual([...objects].map(([id, object]) => [id, object.type]), [
			['meter', 'device'],
			['meter.2026', 'channel'],
			['meter.2026.consumed', 'folder'],
			['meter.2026.consumed.months', 'folder'],
			['meter.2026.consumed.months.01_January', 'state'],
		]);
	});

	it('repairs archived years at start and removes folders without states', async () => {
		const {adapter, objects} = createTree({
			meter: {type: 'device'},
			'meter.2024.costs.weeks.01': {type: 'state'},
			'meter.2025': {type: 'folder'},
			'meter.2025.costs': {type: 'folder'},
			'priceDefinitions.Gas.price': {type: 'state'},
		});
		await adapter.repairFolders();
		assert.deepEqual([...objects.keys()].sort(), [
			'meter', 'meter.2024', 'meter.2024.costs', 'meter.2024.costs.weeks', 'meter.2024.costs.weeks.01',
			'priceDefinitions', 'priceDefinitions.Gas', 'priceDefinitions.Gas.price',
		]);
		assert.deepEqual(compareFolders([...objects].map(([id, object]) => ({id, type: object.type}))), {missing: [], empty: []});
	});
});
