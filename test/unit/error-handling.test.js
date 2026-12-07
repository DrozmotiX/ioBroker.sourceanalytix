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

	it('still logs the error when sending to Sentry fails', () => {
		const {adapter, logs} = createAdapter({getSentryObject: () => { throw new Error('no sentry'); }});
		adapter.errorHandling('test', new Error('boom'));
		assert.equal(logs.error.length, 1);
		assert.equal(logs.debug.length, 1);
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
