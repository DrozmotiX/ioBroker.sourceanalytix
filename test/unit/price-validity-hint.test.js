'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const jsonConfig = require('../../admin/jsonConfig.json');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);

const day = Date.UTC(2026, 0, 1);

function createAdapter() {
	const adapter = Object.create(Sourceanalytix.prototype);
	const warnings = [];
	adapter.log = {warn: message => warnings.push(message)};
	return {adapter, warnings};
}

describe('price changed without a new "valid from" (#1293)', () => {
	it('warns only when the price changed and the date stayed the same', () => {
		const {adapter, warnings} = createAdapter();
		adapter.warnPriceChangedWithoutNewDate('Strom', 'price', 0.3, 0.35, day, day);
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /changed from 0.3 to 0.35/);

		adapter.warnPriceChangedWithoutNewDate('Strom', 'price', 0.3, 0.35, day, day + 86_400_000);
		adapter.warnPriceChangedWithoutNewDate('Strom', 'price', 0.3, 0.3, day, day);
		adapter.warnPriceChangedWithoutNewDate('Strom', 'price', null, 0.35, null, day);
		adapter.warnPriceChangedWithoutNewDate('Strom', 'price', 0.3, 0.35, day, null);
		assert.equal(warnings.length, 1);
	});

	it('saves price and "valid from" only together, unless a typo is corrected', async () => {
		const {pricesDefinition, _priceCorrection: correction} = jsonConfig.items._prices.items;
		const validFrom = pricesDefinition.items.find(item => item.attr === 'validFrom');
		assert.equal(validFrom.validatorNoSaveOnError, true);
		// The date picker of the admin does not show the error text, so the checkbox explains it
		assert.equal(correction.help, validFrom.validatorErrorText);
		const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor;
		const validate = new AsyncFunction('data', 'originalData', 'globalData', validFrom.validator);
		const old = {cat: 'Strom', uPpU: 0.3, uPpM: 10, validFrom: '2026-01-01'};
		const check = (change, before = {}, globalData = {}) => validate({...old, ...before, ...change}, {pricesDefinition: [{...old, ...before}]}, globalData);

		assert.equal(await check({}), true);
		assert.equal(await check({uPpU: 0.35, validFrom: '2026-07-01'}), true);
		assert.equal(await check({uPpM: 12, validFrom: '2026-07-01'}), true);
		assert.equal(await check({uPpU: 0.35}), false, 'only the price');
		assert.equal(await check({uPpM: 12}), false, 'only the basic price');
		assert.equal(await check({validFrom: '2026-07-01'}), false, 'only the date');
		assert.equal(await check({uPpU: 0.35}, {}, {_priceCorrection: true}), true);
		assert.equal(await check({validFrom: '2026-07-01'}, {}, {_priceCorrection: true}), true);

		assert.equal(await check({cat: 'Gas', uPpU: 0.1}), true, 'new row');
		assert.equal(await check({uPpU: 0.35}, {validFrom: ''}), true, 'row without a date');
		assert.equal(await check({validFrom: '2026-07-01'}, {validFrom: undefined}), true, 'first date');
		// Same values in another notation
		assert.equal(await check({uPpU: '0,3', uPpM: '10'}), true);
		assert.equal(await check({validFrom: '2026-01-01T00:00:00.000Z'}), true);

		// The date does not apply to unit prices from a state or tariff selector
		const selector = {priceSource: 'selector', alternatePrice: 0.2};
		assert.equal(await check({uPpU: 0.35, alternatePrice: 0.25}, selector), true);
		assert.equal(await check({uPpM: 12}, selector), false);
		// A fixed price instead of a price state is a new price
		assert.equal(await check({priceSource: 'static'}, {priceSource: 'state'}), false);
	});

	it('explains the rule in all languages', () => {
		const {_priceCorrection: correction} = jsonConfig.items._prices.items;
		for (const lang of ['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn']) {
			const translations = require(`../../admin/i18n/${lang}.json`);
			assert.ok(translations[correction.help].includes(translations[correction.label]), lang);
			assert.ok(translations[correction.help].includes(translations['Valid from']), lang);
		}
	});
});

describe('one "valid from" for unit and basic price (#1298)', () => {
	function createPriceAdapter(states) {
		const adapter = Object.create(Sourceanalytix.prototype);
		adapter.log = {warn: () => {}, info: () => {}, debug: () => {}};
		adapter.basicPriceHistories = {};
		adapter.extendObjectAsync = async () => {};
		adapter.getStateAsync = async id => states.has(id) ? {val: states.get(id)} : null;
		adapter.setStateChangedAsync = async (id, state) => states.set(id, state.val);
		adapter.loadBasicPriceHistory = async () => [{ts: day, price: 10}];
		adapter.persistBasicPriceHistory = async () => {};
		adapter.storeBasicPriceHistory = async () => {};
		return adapter;
	}

	it('keeps the date of the unchanged basic price when only the unit price changes', async () => {
		const states = new Map();
		const adapter = createPriceAdapter(states);
		states.set(adapter.getConfiguredPriceStateName('Strom'), 0.3);
		states.set(adapter.getConfiguredBasicPriceStateName('Strom'), 10);
		const validityState = adapter.getConfiguredBasicPriceValidityStateName('Strom');
		states.set(validityState, day);

		assert.equal(await adapter.hasConfiguredPriceChanged('Strom', 0.35, 10), true);
		assert.equal(await adapter.hasConfiguredPriceChanged('Strom', 0.3, 10), false);
		assert.equal(await adapter.hasConfiguredPriceChanged('Strom', null, 10), false);

		await adapter.storeConfiguredBasicPrice('Strom', 10, '2026-07-01', false);
		assert.equal(states.get(validityState), day);
		assert.equal(adapter.basicPriceHistories.Strom, undefined);

		// Only the date changed: the entry moves as before
		await adapter.storeConfiguredBasicPrice('Strom', 10, '2026-07-01', true);
		assert.notEqual(states.get(validityState), day);
		assert.equal(adapter.basicPriceHistories.Strom.length, 1);
	});
});

describe('price definition categories (#1310)', () => {
	it('must not be empty or used twice', async () => {
		const items = jsonConfig.items._prices.items.pricesDefinition.items;
		const cat = items.find(item => item.attr === 'cat');
		if (!cat || !cat.validator) throw new Error('no validator for cat');
		const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor;
		const validate = new AsyncFunction('data', 'originalData', 'globalData', cat.validator);
		const globalData = {pricesDefinition: [{cat: 'Strom'}, {cat: 'Gas'}, {cat: 'Wasser kalt'}, {cat: 'Wasser_kalt'}]};
		assert.equal(await validate({cat: 'Strom'}, {}, globalData), true);
		assert.equal(await validate({cat: ' '}, {}, globalData), false);
		assert.equal(await validate({cat: 'Wasser kalt'}, {}, globalData), false, 'same price history state after sanitising');
		// Without the table data the field is only checked for content
		const withoutGlobal = new AsyncFunction('data', cat.validator);
		assert.equal(await withoutGlobal({cat: 'Strom'}), true);
	});
});
