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

function createAdapter(stored) {
	const adapter = Object.create(Sourceanalytix.prototype);
	const states = {};
	const notifications = [];
	Object.assign(adapter, {
		knownProblems: null,
		getStateAsync: async () => (stored === undefined ? null : {val: stored}),
		setStateChangedAsync: async (id, state) => { states[id] = state.val; },
		registerNotification: async (scope, category, message) => { notifications.push({scope, category, message}); },
	});
	return {adapter, states, notifications};
}

const deleted = {id: 'sourceDeleted:a', source: 'a', name: 'Meter', code: 'sourceDeleted', severity: 'error', fix: {}};
const silent = {id: 'powerSilent:b', source: 'b', name: 'PV', code: 'powerSilent', severity: 'warning'};

describe('problem states and notifications (#1317)', () => {
	it('writes the problems and notifies new errors once', async () => {
		const {adapter, states, notifications} = createAdapter('[]');
		await adapter.writeProblemStates([deleted, silent]);
		assert.equal(states['info.problemCount'], 2);
		assert.deepEqual(JSON.parse(states['info.problems'])[0], {id: 'sourceDeleted:a', source: 'a', name: 'Meter', code: 'sourceDeleted', severity: 'error', text: 'Datapoint no longer exists'});
		assert.deepEqual(notifications, [{scope: 'sourceanalytix', category: 'sourceProblem', message: 'Meter: Datapoint no longer exists'}]);

		await adapter.writeProblemStates([deleted, silent]);
		assert.equal(notifications.length, 1);

		await adapter.writeProblemStates([]);
		assert.equal(states['info.problemCount'], 0);
		await adapter.writeProblemStates([deleted]);
		assert.equal(notifications.length, 2);
	});

	it('does not notify again after a restart for a problem that was already stored', async () => {
		const {adapter, notifications} = createAdapter(JSON.stringify([{id: 'sourceDeleted:a'}]));
		await adapter.writeProblemStates([deleted]);
		assert.equal(notifications.length, 0);
	});
});
