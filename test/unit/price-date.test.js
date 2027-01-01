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

describe('stored price dates', () => {
	it('moves a price that was stored one day early to the selected day (#1379)', async () => {
		const selected = new Date(2027, 0, 23).getTime();
		const early = new Date(2027, 0, 22).getTime();
		const states = {price: 0.3, validity: early};
		const adapter = Object.create(Sourceanalytix.prototype);
		Object.assign(adapter, {
			priceHistories: {},
			log: {info: () => {}, warn: () => {}},
			getConfiguredPriceStateName: () => 'price',
			getConfiguredPriceValidityStateName: () => 'validity',
			extendObjectAsync: async () => {},
			getStateAsync: async id => ({val: states[id]}),
			setStateChangedAsync: async (id, state) => { states[id] = state.val; },
			loadPriceHistory: async () => [{ts: new Date(2026, 0, 1).getTime(), price: 0.2}, {ts: early, price: 0.3}],
			persistPriceHistory: async () => {},
		});
		await adapter.storeConfiguredPrice('Gas', 0.3, new Date(selected).toISOString());
		assert.equal(states.validity, selected);
		assert.equal(adapter.priceHistories.Gas[1].ts, selected);
	});

	const year = new Date().getFullYear();
	const day = (inYear, month) => new Date(inYear, month - 1, 1).getTime();

	// Prices of a definition whose typing mistake (28 instead of 0.28) was corrected without a date
	async function configure(price, validFrom, stored = {price: 0.28, validity: day(year, 1)}) {
		const states = {...stored};
		const adapter = Object.create(Sourceanalytix.prototype);
		const stub = {
			log: {info: () => {}, warn: () => {}},
			extendObjectAsync: async () => {},
			getConfiguredPriceStateName: () => 'price',
			getConfiguredPriceValidityStateName: () => 'validity',
			getConfiguredBasicPriceStateName: () => 'price',
			getConfiguredBasicPriceValidityStateName: () => 'validity',
			getStateAsync: async id => ({val: states[id]}),
			setStateChangedAsync: async (id, state) => { states[id] = state.val; },
			persistPriceHistory: async () => {},
			persistBasicPriceHistory: async () => {},
		};
		const history = () => [
			{ts: day(year - 1, 1), price: 0.28}, {ts: day(year - 1, 12), price: 28}, {ts: day(year, 1), price: 0.28},
		];
		Object.assign(adapter, stub, {priceHistories: {Strom: history()}, basicPriceHistories: {Strom: history()}});
		await adapter.storeConfiguredPrice('Strom', price, validFrom);
		Object.assign(states, stored);
		await adapter.storeConfiguredBasicPrice('Strom', price, validFrom);
		assert.deepEqual(adapter.basicPriceHistories.Strom, adapter.priceHistories.Strom);
		return adapter.priceHistories.Strom;
	}

	it('removes wrong prices in between when a price is dated back', async () => {
		assert.deepEqual(await configure(0.28, `${year - 2}-01-01`), [{ts: day(year - 2, 1), price: 0.28}]);
	});

	it('lets a changed price apply from its date on, whatever was stored later', async () => {
		assert.deepEqual(await configure(0.3, `${year - 1}-06-01`), [{ts: day(year - 1, 1), price: 0.28}, {ts: day(year - 1, 6), price: 0.3}]);
	});

	it('keeps earlier prices when a price is dated forward', async () => {
		assert.deepEqual(await configure(0.28, `${year}-02-01`), [{ts: day(year - 1, 1), price: 0.28}, {ts: day(year - 1, 12), price: 28}, {ts: day(year, 2), price: 0.28}]);
	});
});
