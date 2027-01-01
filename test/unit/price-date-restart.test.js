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

// Last year, because older prices are removed from the history
const YEAR = new Date().getFullYear() - 1;
const at = (month, day, year = YEAR) => new Date(year, month - 1, day).getTime();
const date = (monthDay, year = YEAR) => `${year}-${monthDay}`;

// Every call of start() is one start of the adapter on the same stored states
function createBox(stored = {}) {
	const states = new Map(Object.entries(stored));
	return {
		states,
		async start(uPpU, uPpM, validFrom) {
			const adapter = Object.create(Sourceanalytix.prototype);
			Object.assign(adapter, {
				log: {info: () => {}, warn: () => {}, debug: () => {}, error: message => assert.fail(message)},
				errorHandling: (where, error) => { throw error; },
				config: {pricesDefinition: [{cat: 'Gas', uDes: 'Gas', uPpU, uPpM, validFrom, costType: 'costs', unitType: 'm³'}]},
				unitPriceDef: {unitConfig: {}, pricesConfig: {}},
				priceHistories: {},
				basicPriceHistories: {},
				extendObjectAsync: async () => {},
				subscribeStates: () => {},
				getStateAsync: async id => states.has(id) ? {val: states.get(id)} : null,
			});
			adapter.setStateAsync = adapter.setStateChangedAsync = async (id, state) => {
				states.set(id, state && typeof state === 'object' ? state.val : state);
			};
			await adapter.definitionLoader();
		},
		history(kind) {
			return JSON.parse(states.get(`${kind}.Gas`)).map(entry => {
				const day = new Date(entry.ts);
				const pad = value => String(value).padStart(2, '0');
				return `${day.getFullYear() - YEAR}/${pad(day.getMonth() + 1)}-${pad(day.getDate())}=${entry.price}`;
			});
		},
	};
}

// Stored states of an installation without the remembered date
function oldInstallation(unitFrom, basicFrom) {
	return createBox({
		'priceDefinitions.Gas.configuredPrice': 1.5,
		'priceDefinitions.Gas.configuredPriceValidFrom': unitFrom,
		'priceDefinitions.Gas.configuredBasicPrice': 8,
		'priceDefinitions.Gas.configuredBasicPriceValidFrom': basicFrom,
		'priceHistory.Gas': JSON.stringify([{ts: unitFrom, price: 1.5}]),
		'basicPriceHistory.Gas': JSON.stringify([{ts: basicFrom, price: 8}]),
	});
}

describe('"valid from" after a restart (#1298)', () => {
	it('keeps the basic price entry when only the unit price changed', async () => {
		const box = createBox();
		await box.start(1.5, 8, date('01-01'));
		await box.start(1.6, 8, date('02-01'));
		assert.deepEqual(box.history('basicPriceHistory'), ['0/01-01=8'], 'after saving');
		await box.start(1.6, 8, date('02-01'));
		assert.deepEqual(box.history('basicPriceHistory'), ['0/01-01=8'], 'after the next start');
		await box.start(1.7, 8, date('03-01'));
		await box.start(1.7, 8, date('03-01'));
		assert.deepEqual(box.history('basicPriceHistory'), ['0/01-01=8'], 'one month later');
		assert.deepEqual(box.history('priceHistory'), ['0/01-01=1.5', '0/02-01=1.6', '0/03-01=1.7']);
	});

	it('keeps the unit price entry when only the basic price changed', async () => {
		const box = createBox();
		await box.start(1.5, 8, date('01-01'));
		await box.start(1.5, 9, date('02-01'));
		await box.start(1.5, 9, date('02-01'));
		assert.deepEqual(box.history('priceHistory'), ['0/01-01=1.5']);
		assert.deepEqual(box.history('basicPriceHistory'), ['0/01-01=8', '0/02-01=9']);
	});

	it('moves only the entries of the corrected date', async () => {
		const box = createBox();
		await box.start(1.5, 8, date('01-01'));
		await box.start(1.6, 8, date('02-01'));
		await box.start(1.6, 8, date('02-15'));
		await box.start(1.6, 8, date('02-15'));
		assert.deepEqual(box.history('priceHistory'), ['0/01-01=1.5', '0/02-15=1.6']);
		assert.deepEqual(box.history('basicPriceHistory'), ['0/01-01=8']);
	});

	it('still moves both entries when both belong to the corrected date', async () => {
		const box = createBox();
		await box.start(1.5, 8, date('01-01'));
		await box.start(1.5, 8, date('01-10'));
		await box.start(1.5, 8, date('01-10'));
		assert.deepEqual(box.history('priceHistory'), ['0/01-10=1.5']);
		assert.deepEqual(box.history('basicPriceHistory'), ['0/01-10=8']);
	});

	it('moves nothing but the one-day correction at the first start after the update', async () => {
		const shifted = oldInstallation(at(1, 31), at(1, 1));
		await shifted.start(1.5, 8, date('02-01'));
		await shifted.start(1.5, 8, date('02-01'));
		assert.deepEqual(shifted.history('priceHistory'), ['0/02-01=1.5']);
		assert.deepEqual(shifted.history('basicPriceHistory'), ['0/01-01=8']);
	});

	it('removes a wrong price when a price without a date is dated back', async () => {
		const box = oldInstallation(at(12, 30), at(1, 1));
		box.states.set('priceHistory.Gas', JSON.stringify([{ts: at(3, 1), price: 1.5}, {ts: at(12, 29), price: 150}, {ts: at(12, 30), price: 1.5}]));
		await box.start(1.5, 8, '');
		await box.start(1.5, 8, date('01-01', YEAR - 1));
		await box.start(1.5, 8, date('01-01', YEAR - 1));
		assert.deepEqual(box.history('priceHistory'), ['-1/01-01=1.5']);
		assert.deepEqual(box.history('basicPriceHistory'), ['-1/01-01=8']);
	});

	it('assigns a forgotten date to the price that was changed last', async () => {
		const box = createBox();
		await box.start(1.5, 8, date('01-01'));
		await box.start(1.6, 8, '');
		const future = date('01-01', YEAR + 2);
		await box.start(1.6, 8, future);
		await box.start(1.6, 8, future);
		assert.deepEqual(box.history('priceHistory'), ['0/01-01=1.5', '2/01-01=1.6']);
		assert.deepEqual(box.history('basicPriceHistory'), ['0/01-01=8']);
	});
});
