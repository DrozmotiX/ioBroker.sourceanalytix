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
});
