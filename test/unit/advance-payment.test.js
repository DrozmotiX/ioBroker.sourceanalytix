'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const {calculateAdvancePayment} = require('../../lib/calculation');
const {isEditableSourceSetting} = require('../../lib/source-overview');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);

function createAdapter(config, details) {
	const adapter = Object.create(Sourceanalytix.prototype);
	const states = {};
	adapter.config = Object.assign({decimalsQuantity: 3, decimalsCosts: 2}, config);
	adapter.billingOffsets = {};
	adapter.activeStates = {src: {stateDetails: Object.assign({deviceName: 'meter', headCategory: 'consumed', financialCategory: 'costs', consumption: true, costs: true, decimalsCosts: 2, advancePayment: 80}, details)}};
	adapter.log = {debug: () => {}, info: () => {}, warn: () => {}, error: () => {}};
	adapter.setStateChangedAsync = async (id, state) => { states[id] = state.val; };
	return {adapter, states};
}

describe('monthly advance payment (#3)', () => {
	it('counts the advance of the running month as paid', () => {
		assert.deepEqual(calculateAdvancePayment(80, new Date(2026, 0, 15), 1, 50), {paid: 80, balance: 30});
		assert.deepEqual(calculateAdvancePayment('80,5', new Date(2026, 11, 7), 1, 1000), {paid: 966, balance: -34});
		// Billing year from October: December is the third month
		assert.deepEqual(calculateAdvancePayment(100, new Date(2026, 11, 7), 10, 250), {paid: 300, balance: 50});
		assert.deepEqual(calculateAdvancePayment(100, new Date(2026, 1, 7), 10, 250), {paid: 500, balance: 250});
	});

	it('returns nothing without an advance payment', () => {
		for (const amount of [0, '', null, undefined, -5, 'abc']) {
			assert.equal(calculateAdvancePayment(amount, new Date(2026, 5, 1), 1, 10), null);
		}
	});

	it('writes paid and balance against the costs of the calendar year', async () => {
		const {adapter, states} = createAdapter({}, {});
		await adapter.writeAdvancePayment('src', 1000.004, new Date(2026, 11, 7));
		assert.equal(states['meter.currentYear.costs.07_advancePaid'], 960);
		assert.equal(states['meter.currentYear.costs.08_advanceBalance'], -40);
	});

	it('uses the billing year when one is configured', async () => {
		const {adapter, states} = createAdapter({billingStartMonth: 10, store_months: true}, {});
		// December 2026: calendar year 1000, minus January–September 2026 (800)
		adapter.billingOffsets.src = {costs: -800};
		await adapter.writeAdvancePayment('src', 1000, new Date(2026, 11, 7));
		assert.equal(states['meter.currentYear.costs.07_advancePaid'], 240);
		assert.equal(states['meter.currentYear.costs.08_advanceBalance'], 40);
	});

	it('writes nothing for earnings, sources without costs or without an advance', async () => {
		for (const details of [{financialCategory: 'earnings'}, {costs: false}, {advancePayment: 0}]) {
			const {adapter, states} = createAdapter({}, details);
			await adapter.writeAdvancePayment('src', 100, new Date(2026, 5, 1));
			assert.deepEqual(states, {});
		}
	});

	it('can be changed on the settings page', () => {
		assert.equal(isEditableSourceSetting('advancePayment'), true);
	});
});
