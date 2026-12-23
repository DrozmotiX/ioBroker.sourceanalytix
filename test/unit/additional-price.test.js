'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const {calculateTariffCosts} = require('../../lib/source-actions');
const {checkAdditionalPrice} = require('../../lib/source-checks');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);

const hour = 3_600_000;
const start = new Date(2026, 2, 10).getTime();
const pricesConfig = {
	'Fresh water': {cat: 'Fresh water', unitType: 'm³', costType: 'costs', uPpU: 2},
	'Waste water': {cat: 'Waste water', unitType: 'm³', costType: 'costs', uPpU: 3},
	Electricity: {cat: 'Electricity', unitType: 'kWh', costType: 'costs', uPpU: 0.3},
	Refund: {cat: 'Refund', unitType: 'm³', costType: 'earnings', uPpU: 1},
};

function createAdapter(details = {}, histories = {}, basicHistories = {}) {
	const adapter = Object.create(Sourceanalytix.prototype);
	const warnings = [];
	adapter.log = {debug: () => {}, info: () => {}, warn: message => warnings.push(message)};
	adapter.unitPriceDef = {pricesConfig: structuredClone(pricesConfig), unitConfig: {'m³': {category: 'Cubic_meter', exponent: 0}}};
	adapter.loadPriceHistory = async definition => histories[definition] || [];
	adapter.loadBasicPriceHistory = async definition => basicHistories[definition] || [];
	adapter.roundCosts = async value => Math.round(value * 100) / 100;
	adapter.persistDynamicCostMemory = async () => {};
	adapter.setStateChangedAsync = async () => {};
	adapter.activeStates = {
		water: {
			stateDetails: {stateType: 'Fresh water', additionalPrice: 'Waste water', stateUnit: 'm³', costs: true, basicRate: true, ...details},
			calcValues: {},
			prices: {unitPrice: 2, additionalUnitPrice: 3},
			dynamicCosts: {lastReading: 100, lastTs: start, totals: {priceDay: 0, priceWeek: 0, priceMonth: 0, priceQuarter: 0, priceYear: 0}},
		},
	};
	return {adapter, warnings};
}

describe('additional price definition of a source (#1359)', () => {
	it('adds the costs of both prices, each with its own price change', async () => {
		const {adapter} = createAdapter({}, {
			'Fresh water': [{ts: start - hour, price: 2}],
			// More expensive from the middle of the interval
			'Waste water': [{ts: start - hour, price: 3}, {ts: start + hour, price: 5}],
		});
		const costs = await adapter.calculateDynamicCostsForState('water', 110, start + 2 * hour);
		// 10 m³ × 2 + 5 m³ × 3 + 5 m³ × 5
		assert.equal(costs.priceDay, 60);
		assert.equal(costs.priceYear, 60);
	});

	it('uses only the own price without an additional one', async () => {
		const {adapter} = createAdapter({additionalPrice: ''});
		const costs = await adapter.calculateDynamicCostsForState('water', 110, start + hour);
		assert.equal(costs.priceDay, 20);
		assert.equal(adapter.getSourceUnitPrice(adapter.activeStates.water), 2);
	});

	it('books the basic fee of both price definitions only when it is included', async () => {
		const basicHistories = {
			'Fresh water': [{ts: new Date(2026, 0, 1).getTime(), price: 10}],
			'Waste water': [{ts: new Date(2026, 1, 1).getTime(), price: 4}],
		};
		const {adapter} = createAdapter({}, {}, basicHistories);
		const totals = await adapter.addBasicPriceTotals('water', {priceYear: 1}, new Date(start));
		assert.equal(totals.priceMonth, 14);
		assert.equal(totals.priceYear, 1 + 3 * 10 + 2 * 4);
		const without = createAdapter({basicRate: false}, {}, basicHistories).adapter;
		assert.equal((await without.addBasicPriceTotals('water', {priceYear: 1}, new Date(start))).priceYear, 1);
	});

	it('takes over a new price of either definition', async () => {
		const {adapter} = createAdapter();
		await adapter.applyCurrentPrice('Waste water', 4);
		assert.equal(adapter.getSourceUnitPrice(adapter.activeStates.water), 6);
		await adapter.applyCurrentPrice('Fresh water', 1);
		assert.equal(adapter.getSourceUnitPrice(adapter.activeStates.water), 5);
		assert.equal(await adapter.getSourceUnitPriceForTimestamp(adapter.activeStates.water, start), 5);
		assert.ok(adapter.usesPriceDefinition(adapter.activeStates.water.stateDetails, 'Waste water'));
		assert.ok(!adapter.usesPriceDefinition(adapter.activeStates.water.stateDetails, 'Electricity'));
	});

	it('recalculates a period with both prices and basic fees', () => {
		const tariffs = [
			{priceHistory: [{ts: start, price: 2}], fallbackPrice: 9, basicCharges: [{ts: start, price: 10}]},
			{priceHistory: [], fallbackPrice: 3, basicCharges: []},
		];
		assert.deepEqual(calculateTariffCosts({consumption: 10, start, end: start + hour}, tariffs), {variable: 50, basic: 10, total: 60});
		assert.equal(calculateTariffCosts({consumption: 10, start, end: start + hour}, [...tariffs, {priceHistory: [], fallbackPrice: null, basicCharges: []}]), null);
	});

	it('accepts only another definition with the same unit and type', () => {
		const check = additionalPrice => checkAdditionalPrice({selectedPrice: 'Fresh water', additionalPrice}, pricesConfig);
		assert.equal(check('Waste water'), null);
		assert.equal(check(''), null);
		assert.equal(check(undefined), null);
		assert.equal(check('Unknown'), 'priceMissing');
		for (const name of ['Fresh water', 'Electricity', 'Refund']) assert.equal(check(name), 'additionalPriceMismatch');
	});

	it('ignores an additional price that does not fit and says so', () => {
		const {adapter, warnings} = createAdapter();
		assert.equal(adapter.getAdditionalPriceConfig('water', {selectedPrice: 'Fresh water', additionalPrice: 'Electricity'}), null);
		assert.equal(warnings.length, 1);
		assert.equal(adapter.getAdditionalPriceConfig('water', {selectedPrice: 'Fresh water', additionalPrice: 'Waste water'}).uPpU, 3);
		assert.equal(warnings.length, 1);
	});
});
