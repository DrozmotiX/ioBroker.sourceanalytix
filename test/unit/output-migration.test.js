'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

function createAdapterHarness() {
	const adapter = Object.create(Sourceanalytix.prototype);
	// Instance memory that the constructor creates (#1307)
	Object.assign(adapter, {actualDate: {}, previousCalculationRounded: {}, calcBlock: null, calcBlockTimer: null, currency: '€'});
	const objects = new Map();
	const states = new Map();
	/** @type {Record<string, string[]>} */
	const logs = {debug: [], info: [], warn: [], error: []};
	let customWrites = 0;

	adapter.namespace = 'sourceanalytix.0';
	adapter.activeStates = {};
	adapter.migratingStates = new Set();
	adapter.customConfigBackfills = new Map();
	adapter.sourceObjectSnapshots = new Map();
	adapter.statisticsJsonTimers = {};
	adapter.statisticsJsonSnapshots = {};
	adapter.statisticsJsonLastValues = {};
	adapter.log = Object.fromEntries(Object.keys(logs).map(level => [level, message => logs[level].push(message)]));
	adapter.setTimeout = () => 1;
	adapter.stopStatisticsJsonUpdates = () => {};
	adapter.unsubscribeForeignStates = () => {};
	adapter.errorHandling = (context, error) => logs.error.push(`${context}: ${error}`);

	const fullId = id => id.startsWith(`${adapter.namespace}.`) || id.startsWith('alias.0.')
		? id
		: `${adapter.namespace}.${id}`;
	adapter.getObjectListAsync = async range => ({
		rows: [...objects.keys()]
			.filter(id => id >= range.startkey && id <= range.endkey)
			.map(id => ({id})),
	});
	adapter.getForeignObjectAsync = async id => clone(objects.get(id) || null);
	adapter.getObjectAsync = async id => clone(objects.get(`${adapter.namespace}.${id}`) || null);
	adapter.setForeignObjectAsync = async (id, object) => objects.set(id, {...clone(object), _id: id});
	adapter.setObjectAsync = async (id, object) => {
		const objectId = `${adapter.namespace}.${id}`;
		objects.set(objectId, {...clone(object), _id: objectId});
	};
	adapter.extendObjectAsync = async (id, extension) => {
		const objectId = `${adapter.namespace}.${id}`;
		const current = objects.get(objectId) || {};
		objects.set(objectId, {
			...current,
			...clone(extension),
			common: {...(current.common || {}), ...(clone(extension.common) || {})},
			native: {...(current.native || {}), ...(clone(extension.native) || {})},
			_id: objectId,
		});
	};
	adapter.delForeignObjectAsync = async id => objects.delete(id);
	adapter.getForeignStatesAsync = async pattern => {
		const prefix = pattern.endsWith('.*') ? pattern.slice(0, -1) : pattern;
		return Object.fromEntries([...states.entries()].filter(([id]) => id.startsWith(prefix)).map(([id, state]) => [id, clone(state)]));
	};
	adapter.setForeignStateAsync = async (id, state) => states.set(id, clone(state));
	adapter.delForeignStateAsync = async id => states.delete(id);
	adapter.getObjectViewAsync = async () => ({
		rows: [...objects.entries()]
			.filter(([id, object]) => id.startsWith(`${adapter.namespace}.`) && object.type === 'device')
			.map(([id]) => ({id})),
	});
	adapter.extendForeignObjectAsync = async (id, extension) => {
		customWrites++;
		const current = objects.get(id) || {type: 'state', common: {}};
		const currentCustom = current.common && current.common.custom || {};
		const extensionCustom = extension.common && extension.common.custom || {};
		objects.set(id, {
			...current,
			common: {
				...(current.common || {}),
				...(clone(extension.common) || {}),
				custom: {
					...clone(currentCustom),
					...Object.fromEntries(Object.entries(extensionCustom).map(([namespace, settings]) => [namespace, {
						...(clone(currentCustom[namespace]) || {}),
						...clone(settings),
					}])),
				},
			},
		});
	};

	return {
		adapter,
		objects,
		states,
		logs,
		get customWrites() { return customWrites; },
		putObject(id, object) { objects.set(fullId(id), {...clone(object), _id: fullId(id)}); },
		putState(id, state) { states.set(fullId(id), clone(state)); },
	};
}

function putOutputTree(harness, root = 'old', sourceId = 'alias.0.meter') {
	harness.putObject(root, {type: 'device', common: {name: 'Meter'}, native: {sourceState: sourceId}});
	harness.putObject(`${root}.value`, {
		type: 'state',
		common: {name: 'Value', type: 'number', custom: {'history.0': {enabled: true}}},
		native: {},
	});
	harness.putState(`${root}.value`, {val: 42, ack: true, q: 0, ts: 1234});
}

describe('output ID migration lifecycle', () => {
	it('copies and verifies the complete tree before deleting the source', async () => {
		const harness = createAdapterHarness();
		putOutputTree(harness);

		assert.equal(await harness.adapter.migrateOutputTree('alias.0.meter', 'old', 'new'), true);
		assert.equal(harness.objects.has('sourceanalytix.0.old'), false);
		assert.equal(harness.objects.has('sourceanalytix.0.old.value'), false);
		assert.equal(harness.states.has('sourceanalytix.0.old.value'), false);
		assert.deepEqual(harness.objects.get('sourceanalytix.0.new.value').common.custom, {'history.0': {enabled: true}});
		assert.equal(harness.states.get('sourceanalytix.0.new.value').val, 42);
		assert.equal(harness.objects.get('sourceanalytix.0.new').native.outputMigration, undefined);
	});

	it('rolls back only the target after a copy fails midway', async () => {
		const harness = createAdapterHarness();
		putOutputTree(harness);
		const setObject = harness.adapter.setForeignObjectAsync;
		let writes = 0;
		harness.adapter.setForeignObjectAsync = async (...args) => {
			if (++writes === 2) throw new Error('injected copy failure');
			return setObject(...args);
		};

		assert.equal(await harness.adapter.migrateOutputTree('alias.0.meter', 'old', 'new'), false);
		assert.equal(harness.objects.has('sourceanalytix.0.old.value'), true);
		assert.equal(harness.states.has('sourceanalytix.0.old.value'), true);
		assert.equal(harness.objects.has('sourceanalytix.0.new'), false);
	});

	it('never deletes foreign target children when the pre-check fails', async () => {
		const harness = createAdapterHarness();
		putOutputTree(harness);
		harness.putObject('taken.foreign', {type: 'state', common: {name: 'Foreign'}, native: {owner: 'other'}});

		assert.equal(await harness.adapter.migrateOutputTree('alias.0.meter', 'old', 'taken'), false);
		assert.equal(harness.objects.has('sourceanalytix.0.taken.foreign'), true);
		assert.equal(harness.objects.has('sourceanalytix.0.old'), true);
	});

	it('rolls back a copying migration after restart', async () => {
		const harness = createAdapterHarness();
		putOutputTree(harness);
		harness.putObject('new', {
			type: 'device', common: {name: 'Meter'},
			native: {sourceState: 'alias.0.meter', outputMigration: {from: 'old', status: 'copying'}},
		});
		harness.putObject('new.partial', {type: 'state', common: {name: 'Partial'}, native: {}});

		await harness.adapter.recoverOutputMigration('alias.0.meter', 'new');
		assert.equal(harness.objects.has('sourceanalytix.0.new'), false);
		assert.equal(harness.objects.has('sourceanalytix.0.new.partial'), false);
		assert.equal(harness.objects.has('sourceanalytix.0.old'), true);
	});

	it('finishes cleanup of a verified migration after restart', async () => {
		const harness = createAdapterHarness();
		putOutputTree(harness);
		harness.putObject('new', {
			type: 'device', common: {name: 'Meter'},
			native: {sourceState: 'alias.0.meter', outputMigration: {from: 'old', status: 'verified'}},
		});

		await harness.adapter.recoverOutputMigration('alias.0.meter', 'new');
		assert.equal(harness.objects.has('sourceanalytix.0.old'), false);
		assert.equal(harness.objects.get('sourceanalytix.0.new').native.outputMigration, undefined);
	});

	it('finds legacy and renamed roots while ignoring a copying target', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const legacy = 'alias__0__meter';
		harness.putObject(legacy, {type: 'device', common: {name: 'Legacy'}, native: {}});
		harness.putObject('new', {
			type: 'device', common: {name: 'Copy'},
			native: {sourceState: sourceId, outputMigration: {from: legacy, status: 'copying'}},
		});
		assert.equal(await harness.adapter.findCurrentOutputId(sourceId, 'new'), legacy);

		harness.objects.clear();
		harness.putObject('new', {type: 'device', common: {name: 'Renamed'}, native: {sourceState: sourceId}});
		assert.equal(await harness.adapter.findCurrentOutputId(sourceId, 'new'), 'new');
	});

	it('rejects several live roots which claim the same source', async () => {
		const harness = createAdapterHarness();
		harness.putObject('old', {type: 'device', common: {name: 'Old'}, native: {sourceState: 'alias.0.meter'}});
		harness.putObject('new', {type: 'device', common: {name: 'New'}, native: {sourceState: 'alias.0.meter'}});
		await assert.rejects(harness.adapter.findCurrentOutputId('alias.0.meter', 'missing'), /owns several output trees/);
	});

	it('prefers a verified target over its source tree awaiting cleanup', async () => {
		const harness = createAdapterHarness();
		harness.putObject('old', {type: 'device', common: {name: 'Old'}, native: {sourceState: 'alias.0.meter'}});
		harness.putObject('new', {
			type: 'device', common: {name: 'New'},
			native: {sourceState: 'alias.0.meter', outputMigration: {from: 'old', status: 'verified'}},
		});
		assert.equal(await harness.adapter.findCurrentOutputId('alias.0.meter', 'missing'), 'new');
	});
});

describe('output ID configuration recovery', () => {
	it('keeps the existing tree and writes its ID back in one write with the defaults', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const customData = {enabled: true, outputId: 'taken'};
		harness.putObject(sourceId, {
			type: 'state',
			common: {custom: {'history.0': {enabled: true}, 'sourceanalytix.0': customData}},
			native: {},
		});

		assert.equal(await harness.adapter.restoreEffectiveOutputId(sourceId, 'old', 'taken', 'already exists'), 'old');
		assert.equal(harness.customWrites, 0);

		await harness.adapter.persistCustomConfigDefaults(sourceId, customData, 'old', 3, 2, true);
		const updatedObject = harness.objects.get(sourceId);
		assert.equal(harness.customWrites, 1);
		assert.deepEqual(updatedObject.common.custom['history.0'], {enabled: true});
		assert.deepEqual(updatedObject.common.custom['sourceanalytix.0'], {enabled: true, outputId: 'old', decimalsQuantity: 3, decimalsCosts: 2});
		assert.deepEqual(harness.adapter.customConfigBackfills.get(sourceId), updatedObject.common.custom['sourceanalytix.0']);

		await harness.adapter.persistCustomConfigDefaults(sourceId, updatedObject.common.custom['sourceanalytix.0'], 'old', 3, 2);
		assert.equal(harness.customWrites, 1);
	});

	it('does not start a fresh tree when a new source requests an occupied ID', async () => {
		const harness = createAdapterHarness();
		putOutputTree(harness, 'taken', 'alias.0.other');

		assert.equal(await harness.adapter.restoreEffectiveOutputId('alias.0.meter', null, 'taken', 'already exists'), '');
		assert.equal(harness.customWrites, 0);
		assert.match(harness.logs.error[0], /no existing output tree to keep/);
	});

	it('does not abandon an interrupted migration whose source tree is gone', async () => {
		const harness = createAdapterHarness();
		harness.putObject('new', {
			type: 'device', common: {name: 'Meter'},
			native: {sourceState: 'alias.0.meter', outputMigration: {from: 'old', status: 'copying'}},
		});
		harness.putObject('new.value', {type: 'state', common: {name: 'Value'}, native: {}});

		await assert.rejects(harness.adapter.recoverOutputMigration('alias.0.meter', 'new'), /no intact source tree/);
		assert.equal(await harness.adapter.restoreEffectiveOutputId('alias.0.meter', null, 'new', 'recovery failed'), '');
		assert.equal(harness.objects.has('sourceanalytix.0.new.value'), true);
		assert.equal(harness.objects.has('sourceanalytix.0.alias__0__meter'), false);
	});

	it('ignores the object change generated by its own write-back', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const customData = {enabled: true};
		harness.putObject(sourceId, {type: 'state', common: {custom: {'sourceanalytix.0': customData}}, native: {}});
		await harness.adapter.persistCustomConfigDefaults(sourceId, customData, 'old', 3, 2);
		let builds = 0;
		harness.adapter.buildStateDetailsArray = async () => { builds++; };
		await harness.adapter.onObjectChange(sourceId, harness.objects.get(sourceId));
		assert.equal(builds, 0);
		assert.equal(harness.adapter.customConfigBackfills.has(sourceId), false);
		assert.deepEqual(harness.adapter.sourceObjectSnapshots.get(sourceId).custom, harness.objects.get(sourceId).common.custom['sourceanalytix.0']);
	});
});

describe('source object configuration changes', () => {
	function putConfiguredSource(harness, sourceId, sourceConfig = {}) {
		harness.putObject(sourceId, {
			type: 'state',
			common: {
				name: 'Meter', unit: 'kWh', type: 'number', role: 'value',
				custom: {
					'history.0': {enabled: true},
					'sourceanalytix.0': {enabled: true, threshold: 1, ...sourceConfig},
				},
			},
			native: {},
		});
		return harness.objects.get(sourceId);
	}

	it('ignores repeated object writes when the relevant source configuration is unchanged', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const sourceObject = putConfiguredSource(harness, sourceId);
		harness.adapter.activeStates[sourceId] = {stateDetails: {deviceName: 'meter'}};
		harness.adapter.rememberSourceObjectSnapshot(sourceId, sourceObject);
		let builds = 0;
		let initializations = 0;
		harness.adapter.buildStateDetailsArray = async () => { builds++; return true; };
		harness.adapter.initialize = async () => { initializations++; };

		const rewrittenObject = clone(sourceObject);
		rewrittenObject.from = 'system.adapter.zwave2.0';
		rewrittenObject.ts = Date.now();
		rewrittenObject.common.custom['history.0'].retention = 604800;
		await harness.adapter.onObjectChange(sourceId, rewrittenObject);

		assert.equal(builds, 0);
		assert.equal(initializations, 0);
		assert.match(harness.logs.debug.at(-1) || '', /Ignored unchanged SourceAnalytix source object/);
	});

	it('reinitializes exactly once for a real SourceAnalytix setting change', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const sourceObject = putConfiguredSource(harness, sourceId);
		harness.adapter.activeStates[sourceId] = {stateDetails: {deviceName: 'meter'}};
		harness.adapter.rememberSourceObjectSnapshot(sourceId, sourceObject);
		let builds = 0;
		let initializations = 0;
		harness.adapter.buildStateDetailsArray = async () => { builds++; return true; };
		harness.adapter.initialize = async () => { initializations++; };

		const changedObject = clone(sourceObject);
		changedObject.common.custom['sourceanalytix.0'].threshold = 2;
		await harness.adapter.onObjectChange(sourceId, changedObject);
		await harness.adapter.onObjectChange(sourceId, clone(changedObject));

		assert.equal(builds, 1);
		assert.equal(initializations, 1);
	});

	it('keeps snapshots aligned with calculation memory written by SourceAnalytix', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const sourceObject = putConfiguredSource(harness, sourceId);
		harness.adapter.activeStates[sourceId] = {stateDetails: {deviceName: 'meter'}};
		harness.adapter.rememberSourceObjectSnapshot(sourceId, sourceObject);
		harness.adapter.rememberSourceCustomUpdate(sourceId, {start_day: 42, valueAtDeviceReset: 42});
		let builds = 0;
		harness.adapter.buildStateDetailsArray = async () => { builds++; return true; };

		const persistedObject = clone(sourceObject);
		Object.assign(persistedObject.common.custom['sourceanalytix.0'], {
			start_day: 42,
			valueAtDeviceReset: 42,
		});
		persistedObject.from = 'system.adapter.zwave2.0';
		await harness.adapter.onObjectChange(sourceId, persistedObject);

		assert.equal(builds, 0);
	});

	it('reinitializes when a source name or unit used by SourceAnalytix changes', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const sourceObject = putConfiguredSource(harness, sourceId);
		harness.adapter.activeStates[sourceId] = {stateDetails: {deviceName: 'meter'}};
		harness.adapter.rememberSourceObjectSnapshot(sourceId, sourceObject);
		let builds = 0;
		harness.adapter.buildStateDetailsArray = async () => { builds++; return true; };
		harness.adapter.initialize = async () => {};

		const renamedObject = clone(sourceObject);
		renamedObject.common.name = 'Renamed meter';
		await harness.adapter.onObjectChange(sourceId, renamedObject);
		const changedUnitObject = clone(renamedObject);
		changedUnitObject.common.unit = 'Wh';
		await harness.adapter.onObjectChange(sourceId, changedUnitObject);

		assert.equal(builds, 2);
	});

	it('suppresses repeated rebuild attempts for the same invalid source configuration', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.invalid';
		const sourceObject = putConfiguredSource(harness, sourceId, {selectedUnit: ''});
		let builds = 0;
		harness.adapter.buildStateDetailsArray = async () => { builds++; return false; };
		harness.adapter.initialize = async () => assert.fail('invalid source must not initialize');

		await harness.adapter.onObjectChange(sourceId, sourceObject);
		await harness.adapter.onObjectChange(sourceId, clone(sourceObject));

		assert.equal(builds, 1);
	});

	it('still disables and re-enables a configured source', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const sourceObject = putConfiguredSource(harness, sourceId);
		harness.adapter.activeStates[sourceId] = {stateDetails: {deviceName: 'meter'}};
		harness.adapter.rememberSourceObjectSnapshot(sourceId, sourceObject);
		let builds = 0;
		let initializations = 0;
		harness.adapter.buildStateDetailsArray = async id => {
			builds++;
			harness.adapter.activeStates[id] = {stateDetails: {deviceName: 'meter'}};
			return true;
		};
		harness.adapter.initialize = async () => { initializations++; };

		const disabledObject = clone(sourceObject);
		disabledObject.common.custom['sourceanalytix.0'].enabled = false;
		await harness.adapter.onObjectChange(sourceId, disabledObject);
		assert.equal(harness.adapter.activeStates[sourceId], undefined);
		await harness.adapter.onObjectChange(sourceId, sourceObject);

		assert.equal(builds, 1);
		assert.equal(initializations, 1);
		assert(harness.adapter.activeStates[sourceId]);
	});

	it('still disables a source when its SourceAnalytix configuration is removed', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.meter';
		const sourceObject = putConfiguredSource(harness, sourceId);
		harness.adapter.activeStates[sourceId] = {stateDetails: {deviceName: 'meter'}};
		harness.adapter.rememberSourceObjectSnapshot(sourceId, sourceObject);
		const unsubscribed = [];
		harness.adapter.unsubscribeForeignStates = id => unsubscribed.push(id);

		const unconfiguredObject = clone(sourceObject);
		delete unconfiguredObject.common.custom['sourceanalytix.0'];
		await harness.adapter.onObjectChange(sourceId, unconfiguredObject);

		assert.equal(harness.adapter.activeStates[sourceId], undefined);
		assert.equal(harness.adapter.sourceObjectSnapshots.has(sourceId), false);
		assert.deepEqual(unsubscribed, [sourceId]);
	});
});

describe('calculation configuration snapshot', () => {
	it('finishes safely when a source is disabled during an awaited calculation', async () => {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.power';
		const activeState = {
			firstActivation: false,
			calcValues: {cumulativeValue: 5, start_day: 0, start_week: 0, start_month: 0, start_quarter: 0, start_year: 0},
			stateDetails: {
				stateUnit: 'W', useUnit: 'kWh', deviceName: 'power', meter_values: false,
				costs: false, consumption: false,
			},
			prices: {unitPrice: 0},
		};
		harness.adapter.activeStates[sourceId] = activeState;
		harness.adapter.unitPriceDef = {unitConfig: {
			W: {category: 'Watt', exponent: 0},
			kWh: {category: 'Watt', exponent: 3},
		}};
		harness.adapter.config = {store_weeks: false, store_months: false, store_quarters: false};
		harness.adapter.setStateChangedAsync = async () => {};
		harness.adapter.recordStatisticsValue = () => {};
		harness.adapter.roundDigits = async value => value;
		harness.adapter.usesHistoricalCostCalculation = () => false;
		/** @type {(value: number) => void} */
		let releaseCalculation = () => {};
		harness.adapter.wattToWattHour = () => new Promise(resolve => { releaseCalculation = resolve; });

		const calculation = harness.adapter.calculationHandler(sourceId, {val: 100, ts: 1000});
		await new Promise(resolve => setImmediate(resolve));
		delete harness.adapter.activeStates[sourceId];
		releaseCalculation(1);
		await calculation;

		assert.equal(activeState.calcValues.cumulativeValue, 5.001);
		assert.deepEqual(harness.logs.error, []);
	});
});

describe('dynamic costs for negative consumption deltas', () => {
	function prepareDynamicCostHarness(stateUnit) {
		const harness = createAdapterHarness();
		const sourceId = 'alias.0.power';
		const dynamicCosts = {
			lastReading: 10,
			lastTs: 1000,
			totals: {priceDay: 4, priceWeek: 4, priceMonth: 4, priceQuarter: 4, priceYear: 4},
		};
		harness.adapter.activeStates[sourceId] = {
			stateDetails: {stateUnit, stateType: 'Electricity'},
			prices: {unitPrice: 0.4},
			dynamicCosts,
		};
		harness.adapter.unitPriceDef = {unitConfig: {
			W: {category: 'Watt'},
			kWh: {category: 'Watt_hour'},
		}};
		harness.adapter.ensureDynamicCostMemory = async () => dynamicCosts;
		harness.adapter.persistDynamicCostMemory = async () => {};
		harness.adapter.roundDynamicCostTotals = totals => clone(totals.totals);
		return {harness, sourceId, dynamicCosts};
	}

	it('prices a decrease produced by an integrated power source', async () => {
		const {harness, sourceId, dynamicCosts} = prepareDynamicCostHarness('W');
		const priceDeltas = [];
		harness.adapter.calculateDynamicPriceDelta = async (_type, delta) => {
			priceDeltas.push(delta);
			return delta * 0.4;
		};

		const result = await harness.adapter.calculateDynamicCostsForState(sourceId, 9.5, 2000);

		assert.deepEqual(priceDeltas, [-0.5]);
		assert.deepEqual(result, {priceDay: 3.8, priceWeek: 3.8, priceMonth: 3.8, priceQuarter: 3.8, priceYear: 3.8});
		assert.equal(dynamicCosts.lastReading, 9.5);
		assert.equal(dynamicCosts.lastTs, 2000);
		assert.deepEqual(harness.logs.warn, []);
	});

	it('continues to treat a decreasing cumulative meter as a reset', async () => {
		const {harness, sourceId, dynamicCosts} = prepareDynamicCostHarness('kWh');
		let priceCalculations = 0;
		harness.adapter.calculateDynamicPriceDelta = async () => {
			priceCalculations++;
			return 0;
		};

		const result = await harness.adapter.calculateDynamicCostsForState(sourceId, 9.5, 2000);

		assert.equal(priceCalculations, 0);
		assert.deepEqual(result, {priceDay: 4, priceWeek: 4, priceMonth: 4, priceQuarter: 4, priceYear: 4});
		assert.equal(dynamicCosts.lastReading, 9.5);
		assert.equal(dynamicCosts.lastTs, 2000);
		assert.equal(harness.logs.warn.length, 1);
		assert.match(harness.logs.warn[0], /Cumulative reading .* decreased/);
	});
});

describe('output object writes', () => {
	function countObjectWrites(harness) {
		const writes = [];
		const extendObjectAsync = harness.adapter.extendObjectAsync;
		harness.adapter.extendObjectAsync = async (id, extension) => {
			writes.push(id);
			return extendObjectAsync(id, extension);
		};
		return writes;
	}

	it('does not rewrite an output object whose content is unchanged', async () => {
		const harness = createAdapterHarness();
		const writes = countObjectWrites(harness);
		const commonData = {name: '01_currentDay', type: 'number', unit: 'kWh', def: 0};

		await harness.adapter.localSetObject('meter.currentYear.consumed.01_currentDay', commonData);
		const ts = Date.now();
		harness.objects.get('sourceanalytix.0.meter.currentYear.consumed.01_currentDay').ts = ts;
		await harness.adapter.localSetObject('meter.currentYear.consumed.01_currentDay', {...commonData});

		assert.deepEqual(writes, ['meter.currentYear', 'meter.currentYear.consumed', 'meter.currentYear.consumed.01_currentDay']);
		assert.equal(harness.objects.get('sourceanalytix.0.meter.currentYear.consumed.01_currentDay').ts, ts);
	});

	it('still writes an output object when its name or unit changes', async () => {
		const harness = createAdapterHarness();
		const writes = countObjectWrites(harness);
		const commonData = {name: '01_currentDay', type: 'number', unit: 'kWh', def: 0};

		await harness.adapter.localSetObject('meter.currentYear.consumed.01_currentDay', commonData);
		await harness.adapter.localSetObject('meter.currentYear.consumed.01_currentDay', {...commonData, unit: 'Wh'});
		await harness.adapter.localSetObject('meter.currentYear.consumed.01_currentDay', {...commonData, unit: 'Wh', name: 'Today'});

		assert.equal(writes.filter(id => id.endsWith('.01_currentDay')).length, 3);
		assert.equal(harness.objects.get('sourceanalytix.0.meter.currentYear.consumed.01_currentDay').common.name, 'Today');
	});

	it('ignores fields an extension does not mention', async () => {
		const harness = createAdapterHarness();
		const writes = countObjectWrites(harness);
		harness.objects.set('sourceanalytix.0.meter', {
			_id: 'sourceanalytix.0.meter',
			type: 'device',
			common: {name: 'Meter', desc: 'kept'},
			native: {sourceState: 'alias.0.meter', outputIdSchema: 1, extra: true},
		});

		const written = await harness.adapter.extendObjectIfChanged('meter', {
			type: 'device',
			common: {name: 'Meter'},
			native: {sourceState: 'alias.0.meter', outputIdSchema: 1},
		});

		assert.equal(written, false);
		assert.deepEqual(writes, []);
	});
});
