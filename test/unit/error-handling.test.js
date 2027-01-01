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

function createAdapter(sentryInstance) {
	const adapter = Object.create(Sourceanalytix.prototype);
	/** @type {Record<string, string[]>} */
	const logs = {debug: [], info: [], warn: [], error: []};
	adapter.log = Object.fromEntries(Object.keys(logs).map(level => [level, message => logs[level].push(message)]));
	adapter.supportsFeature = () => true;
	adapter.getPluginInstance = () => sentryInstance;
	return {adapter, logs};
}

describe('errorHandling', () => {
	it('logs the error on error level when no Sentry plugin instance exists', () => {
		const {adapter, logs} = createAdapter(null);
		adapter.errorHandling('test', new Error('boom'));
		assert.equal(logs.error.length, 1);
		assert.match(logs.error[0], /\[test\] error: boom/);
	});

	it('logs the error and sends it to Sentry when Sentry is enabled', () => {
		const captured = [];
		const {adapter, logs} = createAdapter({getSentryObject: () => ({captureException: msg => captured.push(msg)})});
		adapter.errorHandling('test', 'plain failure');
		assert.equal(logs.error.length, 1);
		assert.match(logs.error[0], /plain failure/);
		assert.equal(captured.length, 1);
	});

	it('keeps IDs and settings of the sources out of Sentry, but in the log', () => {
		const captured = [];
		const {adapter, logs} = createAdapter({getSentryObject: () => ({captureException: msg => captured.push(msg)})});
		adapter.activeStates = {'meter.0.kitchen': {stateDetails: {deviceName: 'my_kitchen', alias: 'Kitchen Smith'}}};
		const error = new Error('Cannot write my_kitchen.total of meter.0.kitchen or hm.1.cellar');
		adapter.errorHandling('[calculationHandler] meter.0.kitchen hm.1.cellar', error, 'config {"alias":"Kitchen Smith"}');
		assert.match(logs.error[0], /meter\.0\.kitchen/);
		assert.match(logs.error[0], /Kitchen Smith/);
		assert.match(captured[0], /^\[calculationHandler\] error: Cannot write <id>\.total of <id> or <id>, stack: +at /);
		assert.doesNotMatch(captured[0], /kitchen|cellar|Smith/i);
	});

	it('still logs the error when sending to Sentry fails', () => {
		const {adapter, logs} = createAdapter({getSentryObject: () => { throw new Error('no sentry'); }});
		adapter.errorHandling('test', new Error('boom'));
		assert.equal(logs.error.length, 1);
		assert.equal(logs.debug.length, 1);
	});
});

describe('errors reported through Sentry', () => {
	it('logs a lost database, but does not send it to Sentry', () => {
		const captured = [];
		const {adapter, logs} = createAdapter({getSentryObject: () => ({captureException: msg => captured.push(msg)})});
		for (const text of ['DB closed', 'Connection is closed.', 'Reached the max retries per request limit (which is 0). Refer to "maxRetriesPerRequest"']) {
			adapter.errorHandling('test', new Error(text));
		}
		assert.equal(logs.error.length, 3);
		assert.equal(captured.length, 0);
	});

	it('restarts when the database is not ready during the start, but not after other errors', async () => {
		for (const [text, restarts] of [['Cannot find view "system"', 1], ['Cannot find search "custom" in "system"', 1], ['boom', 0]]) {
			const captured = [];
			const {adapter, logs} = createAdapter({getSentryObject: () => ({captureException: msg => captured.push(msg)})});
			const timers = [];
			let restarted = 0;
			adapter.getForeignObjectAsync = async () => null;
			adapter.definitionLoader = async () => {};
			adapter.refreshDates = async () => {};
			adapter.subscribeForeignObjects = () => {};
			adapter.getObjectViewAsync = async () => { throw new Error(String(text)); };
			adapter.setTimeout = (callback, delay) => timers.push({callback, delay});
			adapter.restart = () => restarted++;
			await adapter.onReady();
			for (const timer of timers) timer.callback();
			assert.equal(restarted, restarts);
			assert.deepEqual(timers.map(timer => timer.delay), restarts ? [30000] : []);
			assert.equal(logs.error.length, 1);
			assert.equal(captured.length, restarts ? 0 : 1);
			assert.equal(adapter.calcBlock, true);
		}
	});

	it('does not log a closed database as error while the adapter stops', () => {
		const {adapter, logs} = createAdapter(null);
		adapter.statisticsJsonTimers = {};
		let stopped = false;
		adapter.onUnload(() => { stopped = true; });
		adapter.errorHandling('flushStatisticsJson', new Error('DB closed'));
		adapter.errorHandling('flushStatisticsJson', new Error('boom'));
		assert.equal(stopped, true);
		assert.equal(logs.error.length, 1);
		assert.match(logs.error[0], /boom/);
	});

	it('ignores a value of a source that was switched off meanwhile', async () => {
		const captured = [];
		const {adapter, logs} = createAdapter({getSentryObject: () => ({captureException: msg => captured.push(msg)})});
		adapter.activeStates = {};
		await adapter.calculationHandler('meter.0.energy', {val: 1, ts: 1});
		assert.equal(logs.error.length, 0);
		assert.equal(captured.length, 0);
	});

	it('stops the initialisation when the source is switched off meanwhile', async () => {
		const {adapter, logs} = createAdapter(null);
		const subscribed = [];
		adapter.config = {};
		adapter.unitPriceDef = {unitConfig: {}, pricesConfig: {}};
		adapter.activeStates = {'meter.0.energy': {stateDetails: {deviceName: 'house', name: 'House'}}};
		for (const name of ['extendObjectIfChanged', 'initializeCurrentYearPeriodStates', 'initializeYearStatisticsStates', 'doLocalStateCreate', 'localSetObject',
			'localDeleteState', 'ensureStatisticsJsonState', 'refreshStatisticsJson', 'processPeriodRollover', 'refreshBillingYear', 'refreshForecast']) {
			adapter[name] = async () => {};
		}
		adapter.getForeignStateAsync = async id => {
			delete adapter.activeStates[id];
			return {val: 1, ts: 1};
		};
		adapter.subscribeForeignStates = id => subscribed.push(id);
		await adapter.initialize('meter.0.energy');
		assert.deepEqual(logs.error, []);
		assert.deepEqual(subscribed, []);
	});
});

describe('sender of commands that change data (#1305)', () => {
	const {adapter} = createAdapter(null);
	adapter.namespace = 'sourceanalytix.0';

	it('accepts Admin, scripts, Node-RED and the instance itself', () => {
		for (const from of ['system.adapter.admin.0', 'system.adapter.javascript.1', 'system.adapter.node-red.0', 'system.adapter.sourceanalytix.0']) {
			assert.equal(adapter.isSenderAllowed('deleteSourceData', from), true, from);
		}
	});

	it('refuses visualisations, web clients and unknown senders', () => {
		for (const from of ['system.adapter.web.0', 'system.adapter.socketio.0', 'system.adapter.vis-2.0', 'system.adapter.admin', undefined]) {
			assert.equal(adapter.isSenderAllowed('saveSource', from), false, String(from));
		}
	});

	it('lets every sender read', () => {
		assert.equal(adapter.isSenderAllowed('getSources', 'system.adapter.web.0'), true);
		assert.equal(adapter.isSenderAllowed('checkProblems', undefined), true);
	});
});
