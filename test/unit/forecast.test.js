'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const {forecastYear} = require('../../lib/calculation');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);

describe('forecast for the whole year (#151)', () => {
	it('adds the rest of last year to the year so far', () => {
		// December 7: December last year was 300, so far 100 this December
		assert.equal(forecastYear({yearValue: 2000, monthValue: 100, lastYear: {rest: 0, month: 300}, date: new Date(2026, 11, 7)}), 2200);
		// March: April–December last year 900, March last year 150, already 200 this March
		assert.equal(forecastYear({yearValue: 500, monthValue: 200, lastYear: {rest: 900, month: 150}, date: new Date(2026, 2, 20)}), 1400);
	});

	it('extrapolates by time without archives, from the 14th day on', () => {
		assert.equal(forecastYear({yearValue: 10, monthValue: 10, lastYear: null, date: new Date(2026, 0, 5)}), null);
		const forecast = forecastYear({yearValue: 1000, monthValue: 0, lastYear: null, date: new Date(2026, 6, 2, 12)});
		assert.ok(forecast > 1990 && forecast < 2010, String(forecast));
	});

	it('reads last year from the month archives and writes the forecast', async () => {
		const adapter = Object.create(Sourceanalytix.prototype);
		const states = {};
		const archive = {'2025.consumed.months.11_November': 50, '2025.consumed.months.12_December': 80};
		Object.assign(adapter, {
			config: {decimalsQuantity: 3, decimalsCosts: 2},
			forecastBase: {},
			activeStates: {src: {stateDetails: {deviceName: 'meter', headCategory: 'consumed', financialCategory: 'costs', consumption: true, costs: false, decimalsQuantity: 3}}},
			log: {debug: () => {}, info: () => {}, warn: () => {}, error: () => {}},
			getStateAsync: async id => {
				const key = id.replace('meter.', '');
				return key in archive ? {val: archive[key]} : null;
			},
			setStateChangedAsync: async (id, state) => { states[id] = state.val; },
		});
		await adapter.refreshForecast('src', new Date(2026, 10, 15));
		assert.deepEqual(adapter.forecastBase.src, {quantity: {rest: 80, month: 50}});
		await adapter.writeForecast('src', 'quantity', 700, 20, new Date(2026, 10, 15));
		assert.equal(states['meter.currentYear.consumed.09_forecastYear'], 810);
	});
});
