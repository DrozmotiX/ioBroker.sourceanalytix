'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const {buildUnitConfig} = require('../../lib/calculation');

/** @type {(...args: any[]) => any} */
const originalModuleLoad = Reflect.get(Module, '_load');
Reflect.set(Module, '_load', function loadTestDependency(request, parent, isMain) {
	if (request === '@iobroker/adapter-core') return {Adapter: class {}};
	return originalModuleLoad.call(Module, request, parent, isMain);
});
const {Sourceanalytix} = require('../../main');
Reflect.set(Module, '_load', originalModuleLoad);

function createAdapter(states) {
	const adapter = Object.create(Sourceanalytix.prototype);
	adapter.namespace = 'sourceanalytix.0';
	adapter.unitPriceDef = {unitConfig: buildUnitConfig(), pricesConfig: {}};
	adapter.getObjectViewAsync = async (_design, search) => ({
		rows: search === 'state' ? Object.entries(states).map(([id, common]) => ({id, value: {common}})) : [],
	});
	adapter.getForeignStateAsync = async () => ({val: 1});
	return adapter;
}

describe('suggested datapoints of the wizard', () => {
	const adapter = createAdapter({
		'openweathermap.0.forecast.current.precipitation': {name: 'Precipitation', unit: 'mm', role: 'value.precipitation'},
		'weather.0.rain': {name: 'Rain', unit: 'l', role: 'weather.rain'},
		'shelly.0.total': {name: 'Total', unit: 'Wh', role: 'value.energy'},
		'car.0.odometer': {name: 'Odometer', unit: 'km', role: 'value'},
	});

	it('leave out weather data', async () => {
		const {candidates} = await adapter.findSourceCandidates('');
		assert.deepEqual(candidates.map(entry => entry.id), ['shelly.0.total', 'car.0.odometer']);
	});

	it('offer weather data when searched for', async () => {
		const {candidates} = await adapter.findSourceCandidates('rain');
		assert.deepEqual(candidates.map(entry => entry.id), ['weather.0.rain']);
	});
});
