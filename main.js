'use strict';

/*
 * Created with @ioBroker/create-adapter v1.11.0
 */

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
const utils = require('@iobroker/adapter-core');
const schedule = require('cron').CronJob; // Cron Scheduler
const {isDeepStrictEqual} = require('node:util');
const calculation = require('./lib/calculation');
const dynamicPricing = require('./lib/dynamic-pricing');
const outputId = require('./lib/output-id');
const sourceActions = require('./lib/source-actions');
const sourceOverview = require('./lib/source-overview');
const statisticsJson = require('./lib/statistics-json');
const sourceChecks = require('./lib/source-checks');
const groupSums = require('./lib/group-sums');
const stateNames = require('./lib/state-names');
const defaultUnitConfig = calculation.buildUnitConfig();

// Sentry error reporting, disable when testing alpha source code locally!
const disableSentry = false;

// Store all days and months
const basicStates = ['01_currentDay', '02_currentWeek', '03_currentMonth', '04_currentQuarter', '05_currentYear'];
const basicPreviousStates = ['01_previousDay', '02_previousWeek', '03_previousMonth', '04_previousQuarter', '05_previousYear'];
const billingStates = ['06_currentBillingYear', '06_previousBillingYear'];
const forecastState = '09_forecastYear';
const advanceStates = {'07_advancePaid': 'Advance payments paid', '08_advanceBalance': 'Balance of advance payments'};
const weekdays = JSON.parse('["07_Sunday","01_Monday","02_Tuesday","03_Wednesday","04_Thursday","05_Friday","06_Saturday"]');
const months = JSON.parse('["01_January","02_February","03_March","04_April","05_May","06_June","07_July","08_August","09_September","10_October","11_November","12_December"]');
const recoverPeriodsState = 'info.recoverPeriods';
const costRecalculationState = 'info.costRecalculation';

/**
 * Check whether extending `current` with `extension` would leave its content unchanged.
 * Plain objects are compared key by key, so fields the extension does not mention are ignored.
 * @param {unknown} current - Existing object (or nested value)
 * @param {unknown} extension - Partial object as passed to extendObject
 * @returns {boolean} True when every value in the extension is already present
 */
function containsExtension(current, extension) {
	if (extension && typeof extension === 'object' && !Array.isArray(extension)) {
		if (!current || typeof current !== 'object' || Array.isArray(current)) return false;
		return Object.entries(extension).every(([key, value]) => value === undefined || containsExtension(current[key], value));
	}
	return isDeepStrictEqual(current, extension);
}

/**
 * @param {string} message - Error message
 * @returns {boolean} True when the ioBroker database was closed, not reachable or not ready yet
 */
function isConnectionError(message) {
	return /DB closed|Connection is closed|max retries per request|Cannot find (view|search) "/i.test(message);
}

class Sourceanalytix extends utils.Adapter {
	/**
	 * @param {Partial<utils.AdapterOptions>} [options] - Adapter startup options
	 */
	constructor(options) {
		super({
			...options,
			name: 'sourceanalytix',
		});

		this.on('ready', this.onReady.bind(this));
		this.on('objectChange', this.onObjectChange.bind(this));
		this.on('stateChange', this.onStateChange.bind(this));
		this.on('message', this.onMessage.bind(this));
		this.on('unload', this.onUnload.bind(this));

		// Unit and price definitions, will be loaded at adapter start.
		this.unitPriceDef = {
			unitConfig: {},
			pricesConfig: {}
		};
		this.activeStates = {}; // Array of activated states for SourceAnalytix
		this.dynamicPriceStates = {}; // Price source state ID -> price definition categories
		this.priceControlStates = {}; // Writable local price state ID -> price definition category
		this.priceHistories = {}; // Price definition category -> ordered price history
		this.basicPriceHistories = {}; // Price definition category -> ordered monthly basic-price history
		this.resetDayJob = null; // Midnight cron job
		this.periodCheckInterval = null; // Hourly safety check for missed rollovers
		this.rolloverRunning = false; // Guard against concurrent rollovers
		this.queueStateChanges = false; // Buffer source values while a rollover blocks the calculations (#1270)
		this.queuedStateChanges = [];
		this.pendingObjectChanges = new Set(); // Sources whose settings changed while the calculations were blocked
		this.statisticsJsonSnapshots = {};
		this.statisticsJsonTimers = {};
		this.statisticsJsonLastValues = {};
		this.groupSumTimer = null; // Debounces the sums of source groups (#60)
		this.groupObjects = new Set(); // Group states that already have an object
		this.groupUnitHints = {}; // Group ID -> sources left out of the consumption sum, as last logged
		this.groupNames = null; // Group IDs of the last run, null before the first one
		this.knownProblems = null; // Problem IDs of the last check, for notifications (#1317)
		this.forecastBase = {}; // Last year's month archives per source for the year forecast (#151)
		this.unloading = false; // Set while the adapter stops
		this.migratingStates = new Set();
		this.stateBuildQueues = new Map(); // Source state ID -> tail of its serialized configuration builds
		this.customConfigBackfills = new Map();
		this.sourceObjectSnapshots = new Map(); // Source state ID -> relevant SourceAnalytix object configuration
		// Per instance, so several instances in one compact-mode process do not share them (#1307)
		this.calcBlock = null; // Blocks all calculations during start and rollover
		this.calcBlockTimer = null; // Timer that releases calcBlock
		this.currency = '€'; // System currency, read at start
		this.actualDate = {}; // Running periods (day, week, month, quarter, year)
		this.previousCalculationRounded = {}; // Last rounded results per source
		this.billingOffsets = {}; // Source -> difference between billing year and calendar year (#2)
	}

	/**
	 * Is called when databases are connected and adapter received configuration.
	 */
	async onReady() {
		try {

			this.log.info('Welcome to SourceAnalytix, making things ready ... ');

			// Block all calculation functions during startup
			this.calcBlock = true;

			// Get system currency, use € as fallback in case of errors
			const sys_conf = await this.getForeignObjectAsync('system.config');
			if (sys_conf && sys_conf.common.currency){
				this.currency = sys_conf.common.currency;
			} else {
				this.currency = '€';
			}

			// Load Unit definitions & prices from admin to workable memory array
			await this.definitionLoader();

			// Store current data/time information to memory
			await this.refreshDates();

			// Subscribe on all foreign objects to detect (de)activation of sourceanalytix enabled states.
			// Changes during the start are remembered and applied once the calculations are released.
			this.subscribeForeignObjects('*');

			// Get all objects with custom configuration items
			const customStateArray = await this.getObjectViewAsync('system', 'custom', {});
			this.log.debug(`All states with custom items : ${JSON.stringify(customStateArray)}`);

			// List all states with custom configuration
			if (customStateArray && customStateArray.rows) {	// Verify first if result is not empty

				// Loop truth all states and check if state is activated for SourceAnalytix
				for (const index in customStateArray.rows) {

					if (customStateArray.rows[index].value) { // Avoid crash if object is null or empty

						// Check if custom object contains data for SourceAnalytix
						if (customStateArray.rows[index].value[this.namespace]){

							// Simplify stateID
							const stateID = customStateArray.rows[index].id;
							this.log.debug(`SourceAnalytix configuration found for ${stateID}`);

							// Check if custom object is enabled for SourceAnalytix
							if(sourceOverview.isSourceRunning(customStateArray.rows[index].value[this.namespace])){
								// Prepare array in constructor for further processing
								this.activeStates[stateID] = {};
								this.log.debug(`SourceAnalytix enabled state found ${stateID}`);
							} else {
								this.log.debug(`SourceAnalytix configuration found but not Enabled, skipping ${stateID}`);
							}

						} else {
							this.log.debug(`No SourceAnalytix configuration found, skipping state`);
						}
					}
				}
			}

			// Prepare memory values to count amount of activated states
			const totalEnabledStates = Object.keys(this.activeStates).length;
			let totalInitiatedStates = 0;
			let totalFailedStates = 0;

			this.log.info(`Found ${totalEnabledStates} SourceAnalytix enabled states`);

			// Initialize all discovered states
			let count = 1;
			for (const stateID in this.activeStates) {
				this.log.info(`Initialising "${stateID}" | (${count} of ${totalEnabledStates})`);

				// Store relevant information into memory to handle calculations
				const memoryReady = await this.buildStateDetailsArray(stateID);

				if (memoryReady) {
					await this.initialize(stateID);
					totalInitiatedStates = totalInitiatedStates + 1;
					this.log.info(`Initialization of ${stateID} successfully`);
				} else {
					this.log.error(`Initialization of ${stateID} failed, check warn messages !`);
					totalFailedStates = totalFailedStates + 1;
				}
				count = count + 1;
			}

			await this.repairFolders();
			this.logSharedBasicRates();
			// Also removes groups that no source uses any more (#60)
			this.scheduleGroupSums();

			// Provide the manual rollover button before the scheduler is started
			await this.ensureRecoverPeriodsState();
			await this.checkSourceProblems();

			// Start Daily reset function by cron job
			await this.resetStartValues();

			// Enable all calculations with timeout of 500 ms
			if (this.calcBlockTimer) {
				this.clearTimeout(this.calcBlockTimer);
				this.calcBlockTimer = null;
			}
			this.calcBlockTimer = this.setTimeout(() => {
				this.calcBlock = false;
				void this.replayPendingObjectChanges();
			}, 500);

			if (totalFailedStates > 0) {
				this.log.error(`Cannot handle calculations for ${totalFailedStates} of ${totalEnabledStates} enabled states, check error messages`);
				if (totalFailedStates < totalEnabledStates){
					this.log.warn(`Partially activated SourceAnalytix for ${totalInitiatedStates} of ${totalEnabledStates} states, check error messages!`);
				}
			} else {
				this.log.info(`Successfully activated SourceAnalytix for all ${totalInitiatedStates} of ${totalEnabledStates} states, will do my Job until you stop me!`);
			}

			//ToDo: add cleanup for unused states
			// this.cleanupUnused()

		} catch (error) {
			this.errorHandling('[onReady]', error);
			// Without its sources the adapter would stay green but never calculate, so start again
			if (!this.unloading && isConnectionError(error instanceof Error ? error.message : String(error))) {
				this.log.warn('The ioBroker database was not ready during the start, SourceAnalytix restarts in about a minute');
				this.setTimeout(() => this.restart(), 30000);
			}
		}

	}

	/**
	 * Convert configured or state-provided prices to numbers.
	 * @param {ioBroker.StateValue | undefined} value - Price value from settings or ioBroker state
	 * @returns {number | null} Parsed price, or null if the value is not numeric
	 */
	parsePriceValue(value) {
		return dynamicPricing.parsePriceValue(value);
	}

	/**
	 * @param {ioBroker.StateValue | undefined} value - Input value
	 * @param {number} defaultValue - Fallback for non-numeric values
	 * @returns {number} Parsed number or the provided fallback
	 */
	getNumberOrDefault(value, defaultValue) {
		const parsedValue = this.parsePriceValue(value);
		return parsedValue === null ? defaultValue : parsedValue;
	}

	/**
	 * Whether a source is integrated over time (power, pulse rate) instead of reporting a meter reading.
	 * All power units are handled alike, not only W (#1267); pulse rates per minute too (#74).
	 * @param {{stateUnit?: string} | undefined} stateDetails - Active state details
	 * @returns {boolean} True for integrated sources
	 */
	isIntegratedSource(stateDetails) {
		const unitConfig = this.unitPriceDef && this.unitPriceDef.unitConfig ? this.unitPriceDef.unitConfig : defaultUnitConfig;
		return !!stateDetails && calculation.isIntegratedUnit(stateDetails.stateUnit || '', unitConfig);
	}

	/**
	 * Whether SourceAnalytix keeps the total of a source itself instead of reading a meter:
	 * integrated sources (power, pulse rate) and sources whose updates are increments (#479).
	 * Such sources start at 0 and need no reset detection, start value initialisation or gap split.
	 * @param {{stateUnit?: string, incrementValues?: boolean} | undefined} stateDetails - Active state details
	 * @returns {boolean} True if the total is kept by SourceAnalytix
	 */
	usesOwnTotal(stateDetails) {
		return this.isIntegratedSource(stateDetails) || !!(stateDetails && stateDetails.incrementValues === true);
	}

	/**
	 * Parse a configured period start value. Accepts numbers and numeric strings with comma or dot.
	 * @param {string} stateID - Source state ID, used for the warning
	 * @param {string} field - Name of the start value
	 * @param {unknown} value - Configured value
	 * @returns {number | undefined} Parsed value, or undefined if empty or not numeric
	 */
	parseStartValue(stateID, field, value) {
		if (value === null || value === undefined || value === '') return undefined;
		const parsedValue = dynamicPricing.parsePriceValue(value);
		if (parsedValue === null) {
			this.log.warn(`Start value ${field} ${JSON.stringify(value)} of ${stateID} is not a number and is ignored`);
			return undefined;
		}
		return parsedValue;
	}

	/**
	 * Add the configured monthly basic price to current period totals.
	 * @param {string} stateID - Source state ID
	 * @param {object} totals - Variable cost totals
	 * @param {Date} date - Calculation date
	 * @returns {Promise<object>} Rounded totals including the basic price
	 */
	async addBasicPriceTotals(stateID, totals, date) {
		const activeState = this.activeStates[stateID];
		const includeBasicPrice = !!(activeState && activeState.stateDetails && activeState.stateDetails.basicRate);
		const basicTotals = await this.getSourceBasicPriceTotals(includeBasicPrice ? activeState : null, date);

		return {
			priceDay: await this.roundCosts(this.getNumberOrDefault(totals.priceDay, 0) + basicTotals.priceDay, stateID),
			priceWeek: await this.roundCosts(this.getNumberOrDefault(totals.priceWeek, 0) + basicTotals.priceWeek, stateID),
			priceMonth: await this.roundCosts(this.getNumberOrDefault(totals.priceMonth, 0) + basicTotals.priceMonth, stateID),
			priceQuarter: await this.roundCosts(this.getNumberOrDefault(totals.priceQuarter, 0) + basicTotals.priceQuarter, stateID),
			priceYear: await this.roundCosts(this.getNumberOrDefault(totals.priceYear, 0) + basicTotals.priceYear, stateID),
		};
	}

	/**
	 * Price definitions of a source: its own one and optionally a second one for the same
	 * meter reading, such as fresh water and waste water (#1359).
	 * @param {object} activeState - Active source
	 * @returns {Array<{priceDefinition: string, unitPrice: ioBroker.StateValue}>} Definitions with their current unit price
	 */
	getSourceTariffs(activeState) {
		const tariffs = [{priceDefinition: activeState.stateDetails.stateType, unitPrice: activeState.prices ? activeState.prices.unitPrice : null}];
		if (activeState.stateDetails.additionalPrice) {
			tariffs.push({priceDefinition: activeState.stateDetails.additionalPrice, unitPrice: activeState.prices.additionalUnitPrice});
		}
		return tariffs;
	}

	/**
	 * Whether a source is billed with a price definition, as first or additional one (#1359).
	 * @param {object} stateDetails - Active state details
	 * @param {string} priceDefinition - Price definition category
	 * @returns {boolean} True if the price definition is part of the costs
	 */
	usesPriceDefinition(stateDetails, priceDefinition) {
		return stateDetails.stateType === priceDefinition || (!!stateDetails.additionalPrice && stateDetails.additionalPrice === priceDefinition);
	}

	/**
	 * Current price per unit of a source, the sum of all its price definitions (#1359).
	 * @param {object} activeState - Active source
	 * @returns {number} Unit price, 0 without a valid price
	 */
	getSourceUnitPrice(activeState) {
		return this.getSourceTariffs(activeState).reduce((sum, tariff) => sum + this.getNumberOrDefault(tariff.unitPrice, 0), 0);
	}

	/**
	 * Price per unit of a source at a point in time, the sum of all its price definitions (#1359).
	 * @param {object} activeState - Active source
	 * @param {number} timestamp - Consumption timestamp
	 * @returns {Promise<number>} Unit price, 0 without a valid price
	 */
	async getSourceUnitPriceForTimestamp(activeState, timestamp) {
		let sum = 0;
		for (const {priceDefinition, unitPrice} of this.getSourceTariffs(activeState)) {
			sum += await this.getDynamicPriceForTimestamp(priceDefinition, timestamp, unitPrice) || 0;
		}
		return sum;
	}

	/**
	 * Booked monthly basic prices of all price definitions of a source (#1359).
	 * @param {object | null} activeState - Active source, null if it does not include the basic price
	 * @param {Date} date - Calculation date
	 * @returns {Promise<{priceDay: number, priceWeek: number, priceMonth: number, priceQuarter: number, priceYear: number}>} Basic-price share per period
	 */
	async getSourceBasicPriceTotals(activeState, date) {
		const totals = calculation.calculateHistoricalBasicPriceTotals([], date);
		if (!activeState) return totals;
		for (const {priceDefinition} of this.getSourceTariffs(activeState)) {
			const share = calculation.calculateHistoricalBasicPriceTotals(await this.loadBasicPriceHistory(priceDefinition), date);
			totals.priceDay += share.priceDay;
			totals.priceWeek += share.priceWeek;
			totals.priceMonth += share.priceMonth;
			totals.priceQuarter += share.priceQuarter;
			totals.priceYear += share.priceYear;
		}
		return totals;
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @returns {boolean} Whether the state uses a dynamic price source
	 */
	isDynamicPriceState(stateID) {
		const activeState = this.activeStates[stateID];
		return !!(activeState && activeState.prices && activeState.prices.priceSource === 'state');
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @returns {boolean} Whether costs must be accumulated against historical prices
	 */
	usesHistoricalCostCalculation(stateID) {
		const activeState = this.activeStates[stateID];
		return !!(activeState && activeState.stateDetails && activeState.stateDetails.costs && activeState.prices);
	}

	/**
	 * @param {number | string | null | undefined} timestamp - ioBroker timestamp
	 * @returns {number} Valid timestamp or the current time
	 */
	getTimestampOrNow(timestamp) {
		const parsedTimestamp = Number(timestamp);
		return Number.isFinite(parsedTimestamp) && parsedTimestamp > 0 ? parsedTimestamp : Date.now();
	}

	/**
	 * Timestamp a reading is priced at. Integrated sources (power, pulse rate) use `ts` like the
	 * integration: a repeated value keeps `lc`, which would price the energy at an old price (#1300).
	 * @param {object} stateDetails - Active state details
	 * @param {ioBroker.State | null | undefined} state - ioBroker state
	 * @returns {number} Reading timestamp or the current time
	 */
	getReadingTimestamp(stateDetails, state) {
		if (this.isIntegratedSource(stateDetails)) return this.getTimestampOrNow(state && state.ts);
		return this.getStateChangeTimestamp(state);
	}

	/**
	 * @param {ioBroker.State | null | undefined} state - ioBroker state
	 * @returns {number} State change timestamp or the current time
	 */
	getStateChangeTimestamp(state) {
		return this.getTimestampOrNow(state && (state.lc || state.ts));
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {string} Local state ID for the price history
	 */
	getPriceHistoryStateName(priceDefinition) {
		return `priceHistory.${priceDefinition.toString().replace(/[^a-zA-Z0-9_-]/g, '_')}`;
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {string} Local state ID for the monthly basic-price history
	 */
	getBasicPriceHistoryStateName(priceDefinition) {
		return `basicPriceHistory.${priceDefinition.toString().replace(/[^a-zA-Z0-9_-]/g, '_')}`;
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {string} Local writable state ID
	 */
	getPriceControlStateName(priceDefinition) {
		return `priceDefinitions.${priceDefinition.toString().replace(/[^a-zA-Z0-9_-]/g, '_')}.currentPrice`;
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {string} State which remembers the last processed admin price
	 */
	getConfiguredPriceStateName(priceDefinition) {
		return `priceDefinitions.${priceDefinition.toString().replace(/[^a-zA-Z0-9_-]/g, '_')}.configuredPrice`;
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {string} State which remembers the effective date of the configured unit price
	 */
	getConfiguredPriceValidityStateName(priceDefinition) {
		return `priceDefinitions.${priceDefinition.toString().replace(/[^a-zA-Z0-9_-]/g, '_')}.configuredPriceValidFrom`;
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {string} State which remembers the last processed monthly basic price
	 */
	getConfiguredBasicPriceStateName(priceDefinition) {
		return `priceDefinitions.${priceDefinition.toString().replace(/[^a-zA-Z0-9_-]/g, '_')}.configuredBasicPrice`;
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {string} State which remembers the effective date of the configured monthly basic price
	 */
	getConfiguredBasicPriceValidityStateName(priceDefinition) {
		return `priceDefinitions.${priceDefinition.toString().replace(/[^a-zA-Z0-9_-]/g, '_')}.configuredBasicPriceValidFrom`;
	}

	/**
	 * Warn when a price changed but "valid from" stayed on the date of the old price (#1293):
	 * the new price then replaces the old one in the history from that date on.
	 * @param {string} priceDefinition - Price definition category
	 * @param {string} kind - 'price' or 'basic price', used for logging
	 * @param {number | null} storedPrice - Price stored before
	 * @param {number} configuredPrice - Price from adapter settings
	 * @param {number | null} storedValidityTimestamp - Valid-from of the stored price
	 * @param {number | null} requestedValidityTimestamp - Valid-from from adapter settings
	 */
	warnPriceChangedWithoutNewDate(priceDefinition, kind, storedPrice, configuredPrice, storedValidityTimestamp, requestedValidityTimestamp) {
		if (storedPrice === null || storedPrice === configuredPrice) return;
		if (requestedValidityTimestamp === null || requestedValidityTimestamp !== storedValidityTimestamp) return;
		this.log.warn(`The ${kind} of "${priceDefinition}" changed from ${storedPrice} to ${configuredPrice}, but "Valid from" is still ${new Date(requestedValidityTimestamp).toLocaleDateString()}. The new ${kind} replaces the old one from that date on. If the new ${kind} only applies from a later date, enter the old ${kind} again, tick "I only correct a typo (price or date)" above the table and save. Then reopen the settings and enter the new ${kind} together with its own "Valid from" date.`);
	}

	/**
	 * Store a fixed price only when the admin setting actually changed.
	 * @param {string} priceDefinition - Price definition category
	 * @param {number} configuredPrice - Price from adapter settings
	 * @param {unknown} validFrom - Optional effective date
	 * @param {boolean} [allowMove] - Move the history entry of an unchanged price to a new date, see getMovablePrices
	 */
	async storeConfiguredPrice(priceDefinition, configuredPrice, validFrom, allowMove = true) {
		const stateName = this.getConfiguredPriceStateName(priceDefinition);
		const validityStateName = this.getConfiguredPriceValidityStateName(priceDefinition);
		await this.extendObjectAsync(stateName, {
			type: 'state',
			common: {
				name: `Configured price ${priceDefinition}`,
				type: 'number',
				role: 'value.price',
				read: true,
				write: false,
			},
			native: {priceDefinition},
		});
		await this.extendObjectAsync(validityStateName, {
			type: 'state',
			common: {
				name: `Configured price validity ${priceDefinition}`,
				type: 'number',
				role: 'value.time',
				read: true,
				write: false,
			},
			native: {priceDefinition},
		});
		const storedConfigState = await this.getStateAsync(stateName);
		const storedConfigPrice = storedConfigState ? this.parsePriceValue(storedConfigState.val) : null;
		const storedValidityState = await this.getStateAsync(validityStateName);
		const storedValidityTimestamp = storedValidityState ? this.parsePriceValue(storedValidityState.val) : null;
		const history = await this.loadPriceHistory(priceDefinition);
		const hasValidityDate = validFrom !== null && validFrom !== undefined && validFrom !== '';
		const requestedValidityTimestamp = hasValidityDate
			? dynamicPricing.parseTariffValidityTimestamp(validFrom, Date.now())
			: null;
		let effectiveTimestamp = storedValidityTimestamp;
		if (effectiveTimestamp === null) {
			const latestMatchingEntry = history.filter(entry => entry.price === configuredPrice).at(-1);
			if (latestMatchingEntry) effectiveTimestamp = latestMatchingEntry.ts;
		}
		if (storedConfigPrice !== configuredPrice) {
			this.warnPriceChangedWithoutNewDate(priceDefinition, 'price', storedConfigPrice, configuredPrice, storedValidityTimestamp, requestedValidityTimestamp);
			effectiveTimestamp = requestedValidityTimestamp === null ? Date.now() : requestedValidityTimestamp;
			// The configured price replaces everything that was stored for a later time
			const changedFrom = effectiveTimestamp;
			if (history.some(entry => entry.ts > changedFrom)) {
				this.priceHistories[priceDefinition] = history.filter(entry => entry.ts <= changedFrom);
				await this.persistPriceHistory(priceDefinition);
			}
			await this.storeDynamicPriceHistory(priceDefinition, configuredPrice, effectiveTimestamp);
		} else if (allowMove && requestedValidityTimestamp !== null && requestedValidityTimestamp !== effectiveTimestamp) {
			const moved = dynamicPricing.moveConfiguredPriceHistoryEntry(
				history,
				configuredPrice,
				effectiveTimestamp,
				requestedValidityTimestamp,
			);
			if (moved.changed) {
				this.priceHistories[priceDefinition] = moved.history;
				await this.persistPriceHistory(priceDefinition);
				effectiveTimestamp = requestedValidityTimestamp;
				this.log.info(`Moved configured price ${configuredPrice} for ${priceDefinition} to ${new Date(requestedValidityTimestamp).toISOString()}`);
			}
		}
		await this.setStateChangedAsync(stateName, {val: configuredPrice, ack: true});
		if (effectiveTimestamp !== null) await this.setStateChangedAsync(validityStateName, {val: effectiveTimestamp, ack: true});
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {string} State which remembers the last processed "valid from" date, 0 without a date
	 */
	getConfiguredDateStateName(priceDefinition) {
		return `priceDefinitions.${priceDefinition.toString().replace(/[^a-zA-Z0-9_-]/g, '_')}.configuredValidFrom`;
	}

	/**
	 * Which history entries follow a corrected "valid from" date. Unit price and basic price share
	 * the date, so an entry only follows when the date itself changed and the entry belonged to the
	 * date before; otherwise a restart would move the price that had not changed (#1298).
	 * @param {string} priceDefinition - Price definition category
	 * @param {unknown} validFrom - Configured date
	 * @param {boolean} priceChanged - One of both prices changed, so the date belongs to that change
	 * @param {boolean} hasStaticPrice - Whether the unit price comes from the settings
	 * @returns {Promise<{unit: boolean, basic: boolean}>} Entries that may move
	 */
	async getMovablePrices(priceDefinition, validFrom, priceChanged, hasStaticPrice) {
		const read = async id => {
			const state = await this.getStateAsync(id);
			return state ? this.parsePriceValue(state.val) : null;
		};
		const dateStateName = this.getConfiguredDateStateName(priceDefinition);
		const hasDate = validFrom !== null && validFrom !== undefined && validFrom !== '';
		// An invalid date is handled like no date, so it cannot differ at every start
		const requested = hasDate ? dynamicPricing.parseTariffValidityTimestamp(validFrom, 0) : 0;
		const last = await read(dateStateName);
		const unit = hasStaticPrice ? await read(this.getConfiguredPriceValidityStateName(priceDefinition)) : null;
		const basic = await read(this.getConfiguredBasicPriceValidityStateName(priceDefinition));
		const latest = Math.max(unit || 0, basic || 0);

		const mayMove = effective => {
			if (priceChanged || !requested) return false;
			if (effective === null) return true;
			// First start that remembers the date: only the one-day correction of #1379
			if (last === null) return Math.abs(requested - effective) <= 25 * 60 * 60 * 1000;
			if (requested === last) return false;
			// A date added later belongs to the latest change; dated back, it covers both prices
			if (last === 0) return requested < effective || effective === latest;
			return effective === last;
		};

		await this.extendObjectAsync(dateStateName, {
			type: 'state',
			common: {
				name: `Configured valid from ${priceDefinition}`,
				type: 'number',
				role: 'value.time',
				read: true,
				write: false,
			},
			native: {priceDefinition},
		});
		await this.setStateChangedAsync(dateStateName, {val: requested, ack: true});
		return {unit: mayMove(unit), basic: mayMove(basic)};
	}

	/**
	 * Whether the unit price or the basic price of a definition differs from the stored one.
	 * @param {string} priceDefinition - Price definition category
	 * @param {number | null} unitPrice - Configured static unit price, null for state-based prices
	 * @param {number} basicPrice - Configured monthly basic price
	 * @returns {Promise<boolean>} True when one of the prices changed
	 */
	async hasConfiguredPriceChanged(priceDefinition, unitPrice, basicPrice) {
		const changed = async (stateName, price) => {
			if (price === null) return false;
			const state = await this.getStateAsync(stateName);
			const stored = state ? this.parsePriceValue(state.val) : null;
			return stored !== null && stored !== price;
		};
		return await changed(this.getConfiguredPriceStateName(priceDefinition), unitPrice)
			|| await changed(this.getConfiguredBasicPriceStateName(priceDefinition), basicPrice);
	}

	/**
	 * Create and publish the current unit price for scripts and VIS.
	 * @param {string} priceDefinition - Price definition category
	 * @param {number} unitPrice - Current unit price
	 * @param {string} unit - Consumption unit
	 */
	async ensurePriceControlState(priceDefinition, unitPrice, unit) {
		const stateName = this.getPriceControlStateName(priceDefinition);
		await this.extendObjectAsync(stateName, {
			type: 'state',
			common: {
				name: `Current price ${priceDefinition}`,
				type: 'number',
				role: 'value.price',
				read: true,
				write: true,
				unit: `${this.currency}/${unit}`,
			},
			native: {priceDefinition},
		});
		this.priceControlStates[`${this.namespace}.${stateName}`] = priceDefinition;
		this.subscribeStates(stateName);
		await this.setStateChangedAsync(stateName, {val: unitPrice, ack: true});
	}

	/**
	 * Update the active price definition and all states which use it.
	 * @param {string} priceDefinition - Price definition category
	 * @param {number} unitPrice - New unit price
	 */
	async applyCurrentPrice(priceDefinition, unitPrice) {
		const priceConfig = this.unitPriceDef.pricesConfig[priceDefinition];
		if (!priceConfig) return;
		priceConfig.uPpU = unitPrice;
		for (const stateID in this.activeStates) {
			const activeState = this.activeStates[stateID];
			if (!activeState || !activeState.stateDetails) continue;
			if (activeState.stateDetails.stateType === priceDefinition) activeState.prices.unitPrice = unitPrice;
			if (activeState.stateDetails.additionalPrice === priceDefinition) activeState.prices.additionalUnitPrice = unitPrice;
		}
		await this.setStateChangedAsync(this.getPriceControlStateName(priceDefinition), {val: unitPrice, ack: true});
	}

	/**
	 * @param {Array<{ts: number | string, price: ioBroker.StateValue}>} historyEntries - Raw history entries
	 * @returns {Array<{ts: number, price: number}>} Sorted and validated price history
	 */
	normalizePriceHistory(historyEntries) {
		return dynamicPricing.normalizePriceHistory(historyEntries);
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 */
	async ensurePriceHistoryState(priceDefinition) {
		const stateName = this.getPriceHistoryStateName(priceDefinition);
		await this.extendObjectAsync(stateName, {
			type: 'state',
			common: {
				name: `Price history ${priceDefinition}`,
				type: 'string',
				role: 'json',
				read: true,
				write: false,
				def: '[]',
			},
			native: {
				priceDefinition: priceDefinition
			},
		});
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {Promise<Array<{ts: number, price: number}>>} Stored price history
	 */
	async loadPriceHistory(priceDefinition) {
		if (this.priceHistories[priceDefinition]) return this.priceHistories[priceDefinition];

		await this.ensurePriceHistoryState(priceDefinition);
		const stateName = this.getPriceHistoryStateName(priceDefinition);
		const historyState = await this.getStateAsync(stateName);
		let historyEntries = [];
		if (historyState && historyState.val) {
			try {
				historyEntries = JSON.parse(historyState.val.toString());
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				this.log.warn(`[loadPriceHistory] Cannot parse dynamic price history for ${priceDefinition}: ${message}`);
			}
		}
		this.priceHistories[priceDefinition] = this.normalizePriceHistory(historyEntries);
		return this.priceHistories[priceDefinition];
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 */
	async persistPriceHistory(priceDefinition) {
		await this.ensurePriceHistoryState(priceDefinition);
		const stateName = this.getPriceHistoryStateName(priceDefinition);
		await this.setStateAsync(stateName, {
			val: JSON.stringify(this.priceHistories[priceDefinition] || []),
			ack: true
		});
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 */
	async ensureBasicPriceHistoryState(priceDefinition) {
		const stateName = this.getBasicPriceHistoryStateName(priceDefinition);
		await this.extendObjectAsync(stateName, {
			type: 'state',
			common: {
				name: `Monthly basic-price history ${priceDefinition}`,
				type: 'string',
				role: 'json',
				read: true,
				write: false,
				def: '[]',
			},
			native: {priceDefinition},
		});
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @returns {Promise<Array<{ts: number, price: number}>>} Stored monthly basic-price history
	 */
	async loadBasicPriceHistory(priceDefinition) {
		if (this.basicPriceHistories[priceDefinition]) return this.basicPriceHistories[priceDefinition];

		await this.ensureBasicPriceHistoryState(priceDefinition);
		const historyState = await this.getStateAsync(this.getBasicPriceHistoryStateName(priceDefinition));
		let historyEntries = [];
		if (historyState && historyState.val) {
			try {
				historyEntries = JSON.parse(historyState.val.toString());
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				this.log.warn(`[loadBasicPriceHistory] Cannot parse monthly basic-price history for ${priceDefinition}: ${message}`);
			}
		}
		this.basicPriceHistories[priceDefinition] = this.normalizePriceHistory(historyEntries);
		return this.basicPriceHistories[priceDefinition];
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 */
	async persistBasicPriceHistory(priceDefinition) {
		await this.ensureBasicPriceHistoryState(priceDefinition);
		await this.setStateAsync(this.getBasicPriceHistoryStateName(priceDefinition), {
			val: JSON.stringify(this.basicPriceHistories[priceDefinition] || []),
			ack: true,
		});
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @param {number} price - Monthly basic price
	 * @param {number} timestamp - Effective timestamp
	 * @returns {Promise<boolean>} Whether the stored history changed
	 */
	async storeBasicPriceHistory(priceDefinition, price, timestamp) {
		const history = await this.loadBasicPriceHistory(priceDefinition);
		const priceTimestamp = this.getTimestampOrNow(timestamp);
		const existingEntry = history.find(entry => entry.ts === priceTimestamp);
		if (existingEntry) {
			if (existingEntry.price === price) return false;
			existingEntry.price = price;
		} else {
			history.push({ts: priceTimestamp, price});
		}
		this.basicPriceHistories[priceDefinition] = this.normalizePriceHistory(history);
		await this.persistBasicPriceHistory(priceDefinition);
		this.log.info(`Stored monthly basic price ${price} for ${priceDefinition} at ${new Date(priceTimestamp).toISOString()}`);
		return true;
	}

	/**
	 * Store a monthly basic price when it is first configured or changed.
	 * Existing configurations without a validity date start at the current year boundary.
	 * @param {string} priceDefinition - Price definition category
	 * @param {number} configuredPrice - Monthly basic price from adapter settings
	 * @param {unknown} validFrom - Optional effective date for the tariff
	 * @param {boolean} [allowMove] - Move the history entry of an unchanged price to a new date, see getMovablePrices
	 */
	async storeConfiguredBasicPrice(priceDefinition, configuredPrice, validFrom, allowMove = true) {
		const stateName = this.getConfiguredBasicPriceStateName(priceDefinition);
		const validityStateName = this.getConfiguredBasicPriceValidityStateName(priceDefinition);
		await this.extendObjectAsync(stateName, {
			type: 'state',
			common: {
				name: `Configured monthly basic price ${priceDefinition}`,
				type: 'number',
				role: 'value.price',
				read: true,
				write: false,
			},
			native: {priceDefinition},
		});
		await this.extendObjectAsync(validityStateName, {
			type: 'state',
			common: {
				name: `Configured monthly basic-price validity ${priceDefinition}`,
				type: 'number',
				role: 'value.time',
				read: true,
				write: false,
			},
			native: {priceDefinition},
		});

		const storedConfigState = await this.getStateAsync(stateName);
		const storedConfigPrice = storedConfigState ? this.parsePriceValue(storedConfigState.val) : null;
		const storedValidityState = await this.getStateAsync(validityStateName);
		const storedValidityTimestamp = storedValidityState ? this.parsePriceValue(storedValidityState.val) : null;
		const history = await this.loadBasicPriceHistory(priceDefinition);
		const hasValidityDate = validFrom !== null && validFrom !== undefined && validFrom !== '';
		const requestedValidityTimestamp = hasValidityDate
			? dynamicPricing.parseTariffValidityTimestamp(validFrom, Date.now())
			: null;
		let effectiveTimestamp = storedValidityTimestamp;
		if (effectiveTimestamp === null) {
			const latestMatchingEntry = history.filter(entry => entry.price === configuredPrice).at(-1);
			if (latestMatchingEntry) effectiveTimestamp = latestMatchingEntry.ts;
		}
		if (history.length === 0 || storedConfigPrice !== configuredPrice) {
			this.warnPriceChangedWithoutNewDate(priceDefinition, 'basic price', storedConfigPrice, configuredPrice, storedValidityTimestamp, requestedValidityTimestamp);
			const defaultTimestamp = history.length === 0
				? new Date(new Date().getFullYear(), 0, 1).getTime()
				: Date.now();
			effectiveTimestamp = requestedValidityTimestamp === null ? defaultTimestamp : requestedValidityTimestamp;
			const changedFrom = effectiveTimestamp;
			if (history.some(entry => entry.ts > changedFrom)) {
				this.basicPriceHistories[priceDefinition] = history.filter(entry => entry.ts <= changedFrom);
				await this.persistBasicPriceHistory(priceDefinition);
			}
			await this.storeBasicPriceHistory(priceDefinition, configuredPrice, effectiveTimestamp);
		} else if (allowMove && requestedValidityTimestamp !== null && requestedValidityTimestamp !== effectiveTimestamp) {
			const moved = dynamicPricing.moveConfiguredPriceHistoryEntry(
				history,
				configuredPrice,
				effectiveTimestamp,
				requestedValidityTimestamp,
			);
			if (moved.changed) {
				this.basicPriceHistories[priceDefinition] = moved.history;
				await this.persistBasicPriceHistory(priceDefinition);
				effectiveTimestamp = requestedValidityTimestamp;
				this.log.info(`Moved monthly basic price ${configuredPrice} for ${priceDefinition} to ${new Date(requestedValidityTimestamp).toISOString()}`);
			}
		}
		await this.setStateChangedAsync(stateName, {val: configuredPrice, ack: true});
		if (effectiveTimestamp !== null) await this.setStateChangedAsync(validityStateName, {val: effectiveTimestamp, ack: true});
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @param {ioBroker.StateValue | undefined} price - Dynamic unit price
	 * @param {number | string | null | undefined} timestamp - Timestamp from price state
	 * @returns {Promise<boolean>} Whether the stored history changed
	 */
	async storeDynamicPriceHistory(priceDefinition, price, timestamp) {
		const priceNumber = this.parsePriceValue(price);
		if (priceNumber === null) {
			this.log.warn(`[storeDynamicPriceHistory] Cannot store dynamic price ${JSON.stringify(price)} for ${priceDefinition}, value is not numeric`);
			return false;
		}

		const history = await this.loadPriceHistory(priceDefinition);
		const priceTimestamp = this.getTimestampOrNow(timestamp);
		const existingEntry = history.find(entry => entry.ts === priceTimestamp);
		if (existingEntry) {
			if (existingEntry.price === priceNumber) return false;
			existingEntry.price = priceNumber;
			this.priceHistories[priceDefinition] = this.normalizePriceHistory(history);
			await this.persistPriceHistory(priceDefinition);
			return true;
		}

		const previousEntry = history.filter(entry => entry.ts <= priceTimestamp).at(-1) || null;
		if (previousEntry && previousEntry.price === priceNumber) return false;

		history.push({ts: priceTimestamp, price: priceNumber});
		// Older prices are not needed for any recalculation, so the history stays small (#1308)
		this.priceHistories[priceDefinition] = dynamicPricing.prunePriceHistory(this.normalizePriceHistory(history), Date.now());
		await this.persistPriceHistory(priceDefinition);
		this.log.info(`Stored unit price ${priceNumber} for ${priceDefinition} at ${new Date(priceTimestamp).toISOString()}`);
		return true;
	}

	/**
	 * @param {string} priceDefinition - Price definition category
	 * @param {number} timestamp - Consumption timestamp
	 * @param {ioBroker.StateValue | undefined} fallbackPrice - Fallback unit price
	 * @returns {Promise<number | null>} Price valid at the timestamp, or null if none is available
	 */
	async getDynamicPriceForTimestamp(priceDefinition, timestamp, fallbackPrice) {
		const priceTimestamp = this.getTimestampOrNow(timestamp);
		const history = await this.loadPriceHistory(priceDefinition);
		return dynamicPricing.getPriceForTimestamp(history, priceTimestamp, fallbackPrice);
	}

	/**
	 * Split a cumulative meter delta over all dynamic price intervals between two readings.
	 * @param {string} priceDefinition - Price definition category
	 * @param {number} delta - Consumption delta
	 * @param {number | string | null | undefined} startTimestamp - Previous reading timestamp
	 * @param {number | string | null | undefined} endTimestamp - Current reading timestamp
	 * @param {ioBroker.StateValue | undefined} fallbackPrice - Fallback unit price
	 * @returns {Promise<number | null>} Cost delta across all applicable price intervals
	 */
	async calculateDynamicPriceDelta(priceDefinition, delta, startTimestamp, endTimestamp, fallbackPrice) {
		const endTs = this.getTimestampOrNow(endTimestamp);
		const history = await this.loadPriceHistory(priceDefinition);
		return dynamicPricing.calculatePriceDelta(history, delta, startTimestamp, endTs, fallbackPrice);
	}

	/**
	 * @param {number} reading - Current cumulative reading
	 * @param {object} calcValues - Stored period start values
	 * @param {number} unitPrice - Unit price for fallback calculation
	 * @returns {object} Cost totals calculated with the fallback price
	 */
	getFallbackDynamicCostTotals(reading, calcValues, unitPrice) {
		return calculation.calculateVariablePriceTotals(reading, calcValues, unitPrice);
	}

	/**
	 * @param {string} stateID - Local ioBroker state ID
	 * @param {number} fallback - Fallback variable cost
	 * @param {number} basicPrice - Basic-price share already included in the state
	 * @returns {Promise<number>} Stored cost value or fallback
	 */
	async readVariableCostStateOrFallback(stateID, fallback, basicPrice) {
		try {
			const state = await this.getStateAsync(stateID);
			const stateValue = state ? this.parsePriceValue(state.val) : null;
			if (stateValue === null) return fallback;
			// Newly created ioBroker states use 0 before the first calculation.
			if (stateValue === 0) return fallback;
			return stateValue - basicPrice;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.log.debug(`[readVariableCostStateOrFallback] Could not read ${stateID}, using fallback ${fallback}: ${message}`);
			return fallback;
		}
	}

	/**
	 * @param {object} dynamicCosts - Dynamic cost memory
	 * @param {string} [stateID] - Source state ID for its individual decimals setting
	 * @returns {Promise<object>} Rounded dynamic cost totals
	 */
	async roundDynamicCostTotals(dynamicCosts, stateID) {
		return {
			priceDay: await this.roundCosts(this.getNumberOrDefault(dynamicCosts.totals.priceDay, 0), stateID),
			priceWeek: await this.roundCosts(this.getNumberOrDefault(dynamicCosts.totals.priceWeek, 0), stateID),
			priceMonth: await this.roundCosts(this.getNumberOrDefault(dynamicCosts.totals.priceMonth, 0), stateID),
			priceQuarter: await this.roundCosts(this.getNumberOrDefault(dynamicCosts.totals.priceQuarter, 0), stateID),
			priceYear: await this.roundCosts(this.getNumberOrDefault(dynamicCosts.totals.priceYear, 0), stateID),
		};
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @returns {string} Local state ID for persistent dynamic cost memory
	 */
	getDynamicCostMemoryStateName(stateID) {
		return `${this.activeStates[stateID].stateDetails.deviceName}.dynamicCostMemory`;
	}

	/**
	 * @param {string} stateID - Source state ID
	 */
	async ensureDynamicCostMemoryState(stateID) {
		if (this.activeStates[stateID].dynamicCostMemoryStateReady) return;
		const memoryStateName = this.getDynamicCostMemoryStateName(stateID);
		await this.extendObjectIfChanged(memoryStateName, {
			type: 'state',
			common: {
				name: 'Dynamic cost calculation memory',
				type: 'string',
				role: 'json',
				read: true,
				write: false,
				def: '',
			},
			native: {
				sourceState: stateID,
			},
		});
		this.activeStates[stateID].dynamicCostMemoryStateReady = true;
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @returns {Promise<object | null>} Valid persisted memory, or null when unavailable
	 */
	async loadDynamicCostMemory(stateID) {
		await this.ensureDynamicCostMemoryState(stateID);
		const memoryStateName = this.getDynamicCostMemoryStateName(stateID);
		const memoryState = await this.getStateAsync(memoryStateName);
		if (!memoryState || !memoryState.val) return null;

		try {
			const parsedMemory = JSON.parse(memoryState.val.toString());
			let memory = dynamicPricing.normalizeDynamicCostMemory(parsedMemory);
			if (!memory) {
				this.log.warn(`[loadDynamicCostMemory] Ignoring invalid calculation memory for ${stateID}`);
				return null;
			}
			const priceDefinition = this.activeStates[stateID].stateDetails.stateType;
			if (memory.priceDefinition !== priceDefinition) {
				this.log.info(`[loadDynamicCostMemory] Ignoring calculation memory for ${stateID} because price definition changed from ${memory.priceDefinition} to ${priceDefinition}`);
				return null;
			}
			if (memory.version === 1) {
				memory = await this.migrateLegacyDynamicCostMemory(stateID, memory);
			}
			if (!memory) return null;
			this.log.info(`Restored precise dynamic cost memory for ${stateID} from ${new Date(memory.lastTs).toISOString()}`);
			this.log.debug(`[loadDynamicCostMemory] Restored precise dynamic costs for ${stateID}: ${JSON.stringify(memory)}`);
			return memory;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.log.warn(`[loadDynamicCostMemory] Cannot parse calculation memory for ${stateID}: ${message}`);
			return null;
		}
	}

	/**
	 * Version 1 could initialize its accumulator from visible costs which already
	 * included the monthly basic price. Version 2 always stores variable costs.
	 * @param {string} stateID - Source state ID
	 * @param {object} memory - Valid version 1 memory
	 * @returns {Promise<object>} Migrated version 2 memory
	 */
	async migrateLegacyDynamicCostMemory(stateID, memory) {
		const activeState = this.activeStates[stateID];
		const priceHistory = this.priceHistories[activeState.stateDetails.stateType] || [];
		const unitPrice = this.getNumberOrDefault(activeState.prices.unitPrice, 0);
		const fallbackTotals = this.getFallbackDynamicCostTotals(memory.lastReading, activeState.calcValues, unitPrice);
		const monthlyPrice = activeState.stateDetails.basicRate ? this.getNumberOrDefault(activeState.prices.basicPrice, 0) : 0;
		const basicTotals = calculation.calculateBasicPriceTotals(monthlyPrice, new Date(memory.lastTs));
		const totals = calculation.migrateLegacyVariableCostTotals(
			memory.totals,
			basicTotals,
			fallbackTotals,
			activeState.prices.priceSource,
			priceHistory.length,
			activeState.stateDetails.basicRate,
		);

		const migratedMemory = {...memory, version: 2, totals};
		await this.persistDynamicCostMemory(stateID, migratedMemory);
		this.log.info(`Migrated dynamic cost memory for ${stateID} to variable-cost schema version 2`);
		return migratedMemory;
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @param {object} dynamicCosts - Unrounded dynamic cost memory
	 */
	async persistDynamicCostMemory(stateID, dynamicCosts) {
		await this.ensureDynamicCostMemoryState(stateID);
		const memoryStateName = this.getDynamicCostMemoryStateName(stateID);
		const payload = {
			version: 2,
			priceDefinition: this.activeStates[stateID].stateDetails.stateType,
			lastReading: dynamicCosts.lastReading,
			lastTs: dynamicCosts.lastTs,
			totals: dynamicCosts.totals,
		};
		const memory = dynamicPricing.normalizeDynamicCostMemory(payload);
		if (!memory) throw new Error(`Cannot persist invalid dynamic cost memory for ${stateID}`);
		await this.setStateAsync(memoryStateName, {
			val: JSON.stringify(memory),
			ack: true,
		});
	}

	/**
	 * Initialise dynamic cost memory from existing states, so restarts do not revalue past consumption.
	 * @param {string} stateID - Source state ID
	 * @param {number} reading - Current cumulative reading
	 * @param {number | string | null | undefined} timestamp - Timestamp of the current reading
	 * @returns {Promise<object | null>} Dynamic cost memory, or null for unsupported states
	 */
	async ensureDynamicCostMemory(stateID, reading, timestamp) {
		if (!this.usesHistoricalCostCalculation(stateID)) return null;
		if (!this.activeStates[stateID] || !this.activeStates[stateID].stateDetails || !this.activeStates[stateID].calcValues) return null;

		const readingNumber = this.parsePriceValue(reading);
		const readingTimestamp = this.getTimestampOrNow(timestamp);
		if (readingNumber === null) {
			this.log.warn(`[ensureDynamicCostMemory] Cannot initialize dynamic costs for ${stateID}, reading ${JSON.stringify(reading)} is not numeric`);
			return null;
		}

		const activeState = this.activeStates[stateID];
		if (activeState.dynamicCosts && activeState.dynamicCosts.totals) {
			if (activeState.dynamicCosts.lastReading === null || activeState.dynamicCosts.lastReading === undefined) {
				activeState.dynamicCosts.lastReading = readingNumber;
			}
			if (activeState.dynamicCosts.lastTs === null || activeState.dynamicCosts.lastTs === undefined) {
				activeState.dynamicCosts.lastTs = readingTimestamp;
			}
			return activeState.dynamicCosts;
		}

		const persistedMemory = await this.loadDynamicCostMemory(stateID);
		if (persistedMemory) {
			activeState.dynamicCosts = persistedMemory;
			return activeState.dynamicCosts;
		}

		const unitPrice = this.getSourceUnitPrice(activeState);
		const fallbackTotals = this.getFallbackDynamicCostTotals(readingNumber, activeState.calcValues, unitPrice);
		const basicTotals = await this.getSourceBasicPriceTotals(activeState.stateDetails.basicRate ? activeState : null, new Date(readingTimestamp));
		const stateRoot = `${activeState.stateDetails.deviceName}.currentYear.${activeState.stateDetails.financialCategory}`;
		const totals = {
			priceDay: await this.readVariableCostStateOrFallback(`${stateRoot}.01_currentDay`, fallbackTotals.priceDay, basicTotals.priceDay),
			priceWeek: await this.readVariableCostStateOrFallback(`${stateRoot}.02_currentWeek`, fallbackTotals.priceWeek, basicTotals.priceWeek),
			priceMonth: await this.readVariableCostStateOrFallback(`${stateRoot}.03_currentMonth`, fallbackTotals.priceMonth, basicTotals.priceMonth),
			priceQuarter: await this.readVariableCostStateOrFallback(`${stateRoot}.04_currentQuarter`, fallbackTotals.priceQuarter, basicTotals.priceQuarter),
			priceYear: await this.readVariableCostStateOrFallback(`${stateRoot}.05_currentYear`, fallbackTotals.priceYear, basicTotals.priceYear),
		};

		activeState.dynamicCosts = {
			version: 2,
			lastReading: readingNumber,
			lastTs: readingTimestamp,
			totals: totals
		};
		await this.persistDynamicCostMemory(stateID, activeState.dynamicCosts);
		this.log.info(`Initialized precise dynamic cost memory for ${stateID} from existing cost states`);
		this.log.debug(`[ensureDynamicCostMemory] Initialized dynamic costs for ${stateID}: ${JSON.stringify(activeState.dynamicCosts)}`);
		return activeState.dynamicCosts;
	}

	/**
	 * Add the newly consumed delta to dynamic cost totals with the active unit price.
	 * @param {string} stateID - Source state ID
	 * @param {number} reading - Current cumulative reading
	 * @param {number | string | null | undefined} timestamp - Timestamp of the current reading
	 * @returns {Promise<object | null>} Rounded dynamic costs, or null for unsupported states
	 */
	async calculateDynamicCostsForState(stateID, reading, timestamp) {
		const dynamicCosts = await this.ensureDynamicCostMemory(stateID, reading, timestamp);
		if (!dynamicCosts) return null;

		const readingNumber = this.parsePriceValue(reading);
		const activeState = this.activeStates[stateID];
		const readingTimestamp = this.getTimestampOrNow(timestamp);
		if (readingNumber === null) {
			this.log.warn(`[calculateDynamicCostsForState] Cannot calculate dynamic costs for ${stateID}, reading ${JSON.stringify(reading)} is not numeric`);
			return this.roundDynamicCostTotals(dynamicCosts, stateID);
		}

		const lastReading = this.parsePriceValue(dynamicCosts.lastReading);
		if (lastReading === null) {
			dynamicCosts.lastReading = readingNumber;
			dynamicCosts.lastTs = readingTimestamp;
			await this.persistDynamicCostMemory(stateID, dynamicCosts);
			return this.roundDynamicCostTotals(dynamicCosts, stateID);
		}

		const delta = readingNumber - lastReading;
		const sourceUnit = activeState && activeState.stateDetails
			? this.unitPriceDef.unitConfig[activeState.stateDetails.stateUnit]
			: null;
		const isIntegratedPower = sourceUnit && sourceUnit.category === 'Watt';
		if (delta < 0 && !isIntegratedPower) {
			this.log.warn(`[calculateDynamicCostsForState] Cumulative reading for ${stateID} decreased from ${lastReading} to ${readingNumber}, resetting dynamic cost tracker`);
			dynamicCosts.lastReading = readingNumber;
			dynamicCosts.lastTs = readingTimestamp;
			await this.persistDynamicCostMemory(stateID, dynamicCosts);
			return this.roundDynamicCostTotals(dynamicCosts, stateID);
		}

		if (delta !== 0) {
			let priceDelta = this.parsePriceValue(0);
			for (const {priceDefinition, unitPrice} of this.getSourceTariffs(activeState)) {
				const share = await this.calculateDynamicPriceDelta(priceDefinition, delta, dynamicCosts.lastTs, readingTimestamp, unitPrice);
				priceDelta = share === null || priceDelta === null ? null : priceDelta + share;
			}
			if (priceDelta === null) {
				this.log.warn(`[calculateDynamicCostsForState] Cannot calculate dynamic costs for ${stateID}, no valid price found for ${new Date(readingTimestamp).toISOString()}`);
				return this.roundDynamicCostTotals(dynamicCosts, stateID);
			}
			dynamicCosts.totals.priceDay = this.getNumberOrDefault(dynamicCosts.totals.priceDay, 0) + priceDelta;
			dynamicCosts.totals.priceWeek = this.getNumberOrDefault(dynamicCosts.totals.priceWeek, 0) + priceDelta;
			dynamicCosts.totals.priceMonth = this.getNumberOrDefault(dynamicCosts.totals.priceMonth, 0) + priceDelta;
			dynamicCosts.totals.priceQuarter = this.getNumberOrDefault(dynamicCosts.totals.priceQuarter, 0) + priceDelta;
			dynamicCosts.totals.priceYear = this.getNumberOrDefault(dynamicCosts.totals.priceYear, 0) + priceDelta;
			dynamicCosts.lastReading = readingNumber;
			dynamicCosts.lastTs = readingTimestamp;
			await this.persistDynamicCostMemory(stateID, dynamicCosts);
			this.log.debug(`[calculateDynamicCostsForState] Added dynamic cost delta ${priceDelta} for ${delta} consumption from ${stateID} at ${new Date(readingTimestamp).toISOString()}`);
		} else if (readingTimestamp > this.getNumberOrDefault(dynamicCosts.lastTs, 0)) {
			dynamicCosts.lastTs = readingTimestamp;
			await this.persistDynamicCostMemory(stateID, dynamicCosts);
		}

		return this.roundDynamicCostTotals(dynamicCosts, stateID);
	}

	/**
	 * Reset dynamic cost totals when period start values are reset.
	 * @param {string} stateID - Source state ID
	 * @param {number} reading - Current cumulative reading
	 * @param {{day: boolean, week: boolean, month: boolean, quarter: boolean, year: boolean}} changes - Periods that rolled over,
	 *   from getPeriodChanges: comparing weekday or month names would keep totals after exactly one week or year (#1309)
	 * @param {number} [timestamp] - Effective reset timestamp
	 */
	async resetDynamicCostMemory(stateID, reading, changes, timestamp = Date.now()) {
		if (!this.usesHistoricalCostCalculation(stateID)) return;

		const activeState = this.activeStates[stateID];
		const readingNumber = this.parsePriceValue(reading);
		if (!activeState || readingNumber === null) return;

		const existingTotals = activeState.dynamicCosts && activeState.dynamicCosts.totals ? activeState.dynamicCosts.totals : {};
		activeState.dynamicCosts = {
			lastReading: readingNumber,
			lastTs: timestamp,
			totals: {
				priceDay: changes.day ? 0 : this.getNumberOrDefault(existingTotals.priceDay, 0),
				priceWeek: changes.week ? 0 : this.getNumberOrDefault(existingTotals.priceWeek, 0),
				priceMonth: changes.month ? 0 : this.getNumberOrDefault(existingTotals.priceMonth, 0),
				priceQuarter: changes.quarter ? 0 : this.getNumberOrDefault(existingTotals.priceQuarter, 0),
				priceYear: changes.year ? 0 : this.getNumberOrDefault(existingTotals.priceYear, 0),
			}
		};
		await this.persistDynamicCostMemory(stateID, activeState.dynamicCosts);
		this.log.debug(`[resetDynamicCostMemory] Reset dynamic costs for ${stateID}: ${JSON.stringify(activeState.dynamicCosts)}`);
	}

	/**
	 * Write financial calculation states.
	 * @param {string} stateID - Source state ID
	 * @param {object} calculationRounded - Rounded calculation values
	 * @param {Date} date - Current date
	 */
	async writeFinancialStates(stateID, calculationRounded, date) {
		if (!this.activeStates[stateID] || !this.activeStates[stateID].stateDetails) return;

		const stateDetails = this.activeStates[stateID].stateDetails;
		let stateName = `${this.namespace}.${stateDetails.deviceName}.currentYear.${stateDetails.financialCategory}`;
		await this.setStateChangedAsync(`${stateName}.01_currentDay`, {
			val: calculationRounded.priceDay,
			ack: true
		});
		await this.setStateChangedAsync(`${stateName}.02_currentWeek`, {
			val: calculationRounded.priceWeek,
			ack: true
		});
		await this.setStateChangedAsync(`${stateName}.03_currentMonth`, {
			val: calculationRounded.priceMonth,
			ack: true
		});
		await this.setStateChangedAsync(`${stateName}.04_currentQuarter`, {
			val: calculationRounded.priceQuarter,
			ack: true
		});
		await this.setStateChangedAsync(`${stateName}.05_currentYear`, {
			val: calculationRounded.priceYear,
			ack: true
		});
		const currentValues = [
			['01_currentDay', calculationRounded.priceDay],
			['02_currentWeek', calculationRounded.priceWeek],
			['03_currentMonth', calculationRounded.priceMonth],
			['04_currentQuarter', calculationRounded.priceQuarter],
			['05_currentYear', calculationRounded.priceYear],
		];
		for (const [state, value] of currentValues) {
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.financialCategory}.${state}`, value);
		}
		await this.writeBillingYear(stateID, 'costs', calculationRounded.priceYear);
		await this.writeForecast(stateID, 'costs', calculationRounded.priceYear, calculationRounded.priceMonth, date);
		await this.writeAdvancePayment(stateID, calculationRounded.priceYear, date);

		if (this.config.store_weeks || this.config.store_months || this.config.store_quarters) {
			await this.setStateChangedAsync(`${this.namespace}.${stateDetails.deviceName}.${this.actualDate.year}.${stateDetails.financialCategory}Cumulative`, {
				val: calculationRounded.priceYear,
				ack: true
			});
		}

		if (this.config.currentYearDays) {
			await this.setStateChangedAsync(`${stateName}.currentWeek.${weekdays[date.getDay()]}`, {
				val: calculationRounded.priceDay,
				ack: true
			});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.financialCategory}.currentWeek.${weekdays[date.getDay()]}`, calculationRounded.priceDay);
		}
		if (this.config.currentYearWeek && this.isWeekInCurrentYear()) {
			await this.setStateChangedAsync(`${stateName}.weeks.${this.actualDate.week}`, {
				val: calculationRounded.priceWeek,
				ack: true
			});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.financialCategory}.weeks.${this.actualDate.week}`, calculationRounded.priceWeek);
		}
		if (this.config.currentYearMonth) {
			await this.setStateChangedAsync(`${stateName}.months.${this.actualDate.month}`, {
				val: calculationRounded.priceMonth,
				ack: true
			});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.financialCategory}.months.${this.actualDate.month}`, calculationRounded.priceMonth);
		}
		if (this.config.currentYearQuarter) {
			await this.setStateChangedAsync(`${stateName}.quarters.Q${this.actualDate.quarter}`, {
				val: calculationRounded.priceQuarter,
				ack: true
			});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.financialCategory}.quarters.Q${this.actualDate.quarter}`, calculationRounded.priceQuarter);
		}

		stateName = `${this.namespace}.${stateDetails.deviceName}.${this.actualDate.year}.${stateDetails.financialCategory}`;
		if (this.config.store_weeks) await this.setStateChangedAsync(`${this.getWeekArchiveRoot(stateDetails.deviceName, stateDetails.financialCategory)}.weeks.${this.actualDate.week}`, {
			val: calculationRounded.priceWeek,
			ack: true
		});
		if (this.config.store_months) await this.setStateChangedAsync(`${stateName}.months.${this.actualDate.month}`, {
			val: calculationRounded.priceMonth,
			ack: true
		});
		if (this.config.store_quarters) await this.setStateChangedAsync(`${stateName}.quarters.Q${this.actualDate.quarter}`, {
			val: calculationRounded.priceQuarter,
			ack: true
		});
	}

	/**
	 * Write consumption calculation states.
	 * @param {string} stateID - Source state ID
	 * @param {object} calculationRounded - Rounded consumption values
	 * @param {Date} date - Current date
	 */
	async writeConsumptionStates(stateID, calculationRounded, date) {
		if (!this.activeStates[stateID] || !this.activeStates[stateID].stateDetails) return;
		const stateDetails = this.activeStates[stateID].stateDetails;
		let stateName = `${this.namespace}.${stateDetails.deviceName}.currentYear.${stateDetails.headCategory}`;
		const currentValues = [
			['01_currentDay', calculationRounded.consumedDay],
			['02_currentWeek', calculationRounded.consumedWeek],
			['03_currentMonth', calculationRounded.consumedMonth],
			['04_currentQuarter', calculationRounded.consumedQuarter],
			['05_currentYear', calculationRounded.consumedYear],
		];
		for (const [state, value] of currentValues) {
			await this.setStateChangedAsync(`${stateName}.${state}`, {val: value, ack: true});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.headCategory}.${state}`, value);
		}
		await this.writeBillingYear(stateID, 'quantity', calculationRounded.consumedYear);
		await this.writeForecast(stateID, 'quantity', calculationRounded.consumedYear, calculationRounded.consumedMonth, date);

		if (this.config.store_weeks || this.config.store_months || this.config.store_quarters) {
			await this.setStateChangedAsync(`${this.namespace}.${stateDetails.deviceName}.${this.actualDate.year}.${stateDetails.headCategory}Cumulative`, {
				val: calculationRounded.consumedYear,
				ack: true
			});
		}
		if (this.config.currentYearDays) {
			await this.setStateChangedAsync(`${stateName}.currentWeek.${weekdays[date.getDay()]}`, {
				val: calculationRounded.consumedDay,
				ack: true
			});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.headCategory}.currentWeek.${weekdays[date.getDay()]}`, calculationRounded.consumedDay);
		}
		if (this.config.currentYearWeek && this.isWeekInCurrentYear()) {
			await this.setStateChangedAsync(`${stateName}.weeks.${this.actualDate.week}`, {
				val: calculationRounded.consumedWeek,
				ack: true
			});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.headCategory}.weeks.${this.actualDate.week}`, calculationRounded.consumedWeek);
		}
		if (this.config.currentYearMonth) {
			await this.setStateChangedAsync(`${stateName}.months.${this.actualDate.month}`, {
				val: calculationRounded.consumedMonth,
				ack: true
			});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.headCategory}.months.${this.actualDate.month}`, calculationRounded.consumedMonth);
		}
		if (this.config.currentYearQuarter) {
			await this.setStateChangedAsync(`${stateName}.quarters.Q${this.actualDate.quarter}`, {
				val: calculationRounded.consumedQuarter,
				ack: true
			});
			this.recordStatisticsValue(stateID, `currentYear.${stateDetails.headCategory}.quarters.Q${this.actualDate.quarter}`, calculationRounded.consumedQuarter);
		}

		stateName = `${this.namespace}.${stateDetails.deviceName}.${this.actualDate.year}.${stateDetails.headCategory}`;
		if (this.config.store_weeks) await this.setStateChangedAsync(`${this.getWeekArchiveRoot(stateDetails.deviceName, stateDetails.headCategory)}.weeks.${this.actualDate.week}`, {val: calculationRounded.consumedWeek, ack: true});
		if (this.config.store_months) await this.setStateChangedAsync(`${stateName}.months.${this.actualDate.month}`, {val: calculationRounded.consumedMonth, ack: true});
		if (this.config.store_quarters) await this.setStateChangedAsync(`${stateName}.quarters.Q${this.actualDate.quarter}`, {val: calculationRounded.consumedQuarter, ack: true});
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @returns {object|null} Empty snapshot for the active source
	 */
	createStatisticsJsonSnapshot(stateID) {
		const activeState = this.activeStates[stateID];
		if (!activeState || !activeState.stateDetails) return null;
		const details = activeState.stateDetails;
		return statisticsJson.createStatisticsSnapshot({
			year: this.actualDate.year,
			sourceId: stateID,
			sourceName: details.alias || details.name,
			unit: details.useUnit,
			quantityType: details.headCategory,
			financialType: details.financialCategory,
			currency: this.currency,
			consumption: details.consumption,
			costs: details.costs,
			meterValues: details.meter_values,
			days: this.config.currentYearDays,
			weeks: this.config.currentYearWeek,
			months: this.config.currentYearMonth,
			quarters: this.config.currentYearQuarter,
			previous: this.config.currentYearPrevious,
		});
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @returns {string|null} Local JSON state ID
	 */
	getStatisticsJsonStateName(stateID) {
		const activeState = this.activeStates[stateID];
		return activeState && activeState.stateDetails
			? `${activeState.stateDetails.deviceName}.statisticsJson`
			: null;
	}

	/**
	 * @param {string} stateID - Source state ID
	 */
	async ensureStatisticsJsonState(stateID) {
		const stateName = this.getStatisticsJsonStateName(stateID);
		if (!stateName) return;
		await this.extendObjectIfChanged(stateName, {
			type: 'state',
			common: {
				name: 'Statistics JSON',
				type: 'string',
				role: 'json',
				read: true,
				write: false,
				def: '',
			},
			native: {
				sourceState: stateID,
				schemaVersion: 1,
			},
		});
	}

	/**
	 * Rebuild the cache from existing current-year states.
	 * @param {string} stateID - Source state ID
	 */
	async refreshStatisticsJson(stateID) {
		const snapshot = this.createStatisticsJsonSnapshot(stateID);
		const stateName = this.getStatisticsJsonStateName(stateID);
		if (!snapshot || !stateName) return;

		const deviceName = this.activeStates[stateID].stateDetails.deviceName;
		const existingStates = await this.getStatesAsync(`${deviceName}.*`);
		for (const [id, state] of Object.entries(existingStates || {})) {
			if (!state) continue;
			const localPrefix = `${deviceName}.`;
			const fullPrefix = `${this.namespace}.${localPrefix}`;
			const relativePath = id.startsWith(fullPrefix)
				? id.slice(fullPrefix.length)
				: id.startsWith(localPrefix)
					? id.slice(localPrefix.length)
					: null;
			if (relativePath) statisticsJson.applyStatisticsState(snapshot, relativePath, state.val);
		}

		const existingJson = await this.getStateAsync(stateName);
		this.statisticsJsonLastValues[stateID] = existingJson && typeof existingJson.val === 'string'
			? existingJson.val
			: null;
		this.statisticsJsonSnapshots[stateID] = snapshot;
		this.scheduleStatisticsJsonWrite(stateID);
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @param {string} relativePath - State path below the source device
	 * @param {unknown} value - Calculated value
	 */
	recordStatisticsValue(stateID, relativePath, value) {
		const snapshot = this.statisticsJsonSnapshots[stateID];
		if (!snapshot) return;
		if (statisticsJson.applyStatisticsState(snapshot, relativePath, value)) {
			this.scheduleStatisticsJsonWrite(stateID);
		}
	}

	/**
	 * Recalculate the sums of the source groups a moment after the last change (#60).
	 * Also runs without any group, so the states of a group that is no longer used are removed.
	 */
	scheduleGroupSums() {
		if (this.groupSumTimer) return;
		this.groupSumTimer = this.setTimeout(() => {
			this.groupSumTimer = null;
			void this.writeGroupSums();
		}, 2000);
	}

	/**
	 * Write the sums of all sources that share a group name under groups.<name> (#60).
	 */
	async writeGroupSums() {
		try {
			const groups = new Map();
			for (const [sourceId, activeState] of Object.entries(this.activeStates)) {
				const name = activeState && activeState.stateDetails ? activeState.stateDetails.sumGroup : '';
				const snapshot = this.statisticsJsonSnapshots[sourceId];
				if (!name || !snapshot) continue;
				const id = groupSums.getGroupId(name);
				if (!groups.has(id)) groups.set(id, {name, members: []});
				groups.get(id).members.push({sourceId, snapshot});
			}
			for (const [id, group] of groups) {
				const {categories, skipped} = groupSums.sumGroup(group.members);
				// A group for an overview may mix units on purpose, so this is said once and not as a warning
				const hint = skipped.join(', ');
				if (hint && this.groupUnitHints[id] !== hint) {
					this.log.info(`[groups] "${group.name}" has sources with different units. Its costs include all sources, its consumption leaves out: ${hint}`);
				}
				this.groupUnitHints[id] = hint;
				await this.ensureGroupObject(`groups.${id}`, 'channel', {name: group.name});
				for (const [category, entry] of Object.entries(categories)) {
					await this.ensureGroupObject(`groups.${id}.${category}`, 'channel', {name: category});
					const decimals = calculation.normalizeDecimals(entry.kind === 'financial' ? this.config.decimalsCosts : this.config.decimalsQuantity, entry.kind === 'financial' ? 2 : 3);
					for (const [period, value] of Object.entries(entry.values)) {
						const stateId = `groups.${id}.${category}.${period}`;
						await this.ensureGroupObject(stateId, 'state', {name: period, type: 'number', role: 'value', read: true, write: false, unit: entry.unit, def: 0});
						await this.setStateChangedAsync(stateId, {val: calculation.roundValue(value, decimals), ack: true});
					}
				}
			}
			const names = [...groups.keys()].sort().join('|');
			if (this.groupNames !== names) {
				this.groupNames = names;
				await this.removeUnusedGroups(new Set(groups.keys()));
			}
		} catch (error) {
			this.errorHandling('[writeGroupSums]', error);
		}
	}

	/**
	 * Create a group object once per run of the adapter, or again after its unit changed.
	 * @param {string} id - Object ID relative to this instance
	 * @param {'channel' | 'state'} type - Object type
	 * @param {object} common - Common part of the object
	 */
	async ensureGroupObject(id, type, common) {
		const key = `${id}|${common.unit || ''}`;
		if (this.groupObjects.has(key)) return;
		await this.extendObjectIfChanged(id, {type, common, native: {}});
		this.groupObjects.add(key);
	}

	/**
	 * Delete the states of groups that no source uses any more (#60).
	 * @param {Set<string>} used - Group IDs in use
	 */
	async removeUnusedGroups(used) {
		const objects = await this.getObjectViewAsync('system', 'channel', {
			startkey: `${this.namespace}.groups.`,
			endkey: `${this.namespace}.groups.\u9999`,
		});
		for (const row of (objects && objects.rows) || []) {
			const id = row.id.slice(`${this.namespace}.groups.`.length);
			if (id.includes('.') || used.has(id)) continue;
			await this.delObjectAsync(`groups.${id}`, {recursive: true});
			for (const key of [...this.groupObjects]) {
				if (key.startsWith(`groups.${id}.`) || key.startsWith(`groups.${id}|`)) this.groupObjects.delete(key);
			}
		}
	}

	/**
	 * @param {string} stateID - Source state ID
	 */
	scheduleStatisticsJsonWrite(stateID) {
		this.scheduleGroupSums();
		if (this.statisticsJsonTimers[stateID]) return;
		this.statisticsJsonTimers[stateID] = this.setTimeout(() => {
			delete this.statisticsJsonTimers[stateID];
			void this.flushStatisticsJson(stateID);
		}, 300);
	}

	/**
	 * @param {string} stateID - Source state ID
	 */
	async flushStatisticsJson(stateID) {
		try {
			const snapshot = this.statisticsJsonSnapshots[stateID];
			const stateName = this.getStatisticsJsonStateName(stateID);
			if (!snapshot || !stateName || !this.activeStates[stateID]) return;
			const serialized = statisticsJson.serializeStatisticsSnapshot(snapshot);
			if (serialized === this.statisticsJsonLastValues[stateID]) return;
			await this.setStateChangedAsync(stateName, {val: serialized, ack: true});
			this.statisticsJsonLastValues[stateID] = serialized;
		} catch (error) {
			this.errorHandling(`[flushStatisticsJson] ${stateID}`, error);
		}
	}

	/**
	 * Stop updates while retaining the last persisted JSON state.
	 * @param {string} stateID - Source state ID
	 */
	stopStatisticsJsonUpdates(stateID) {
		if (this.statisticsJsonTimers[stateID]) {
			this.clearTimeout(this.statisticsJsonTimers[stateID]);
			delete this.statisticsJsonTimers[stateID];
		}
		delete this.statisticsJsonSnapshots[stateID];
		delete this.statisticsJsonLastValues[stateID];
	}

	//ToDo 0.5: Implement cleanup for unused states
	// async cleanupUnused() {
	//     const allStates = await this.getAdapterObjectsAsync()
	//     this.log.info((JSON.stringify(allStates)))
	// }

	/**
	 * Load unit definitions and price definitions and store them to memory
	 */
	async definitionLoader() {
		try {
			this.unitPriceDef.unitConfig = calculation.buildUnitConfig();

			// Load price definition from admin configuration
			const pricesConfig = this.config.pricesDefinition || [];
			const priceStore = this.unitPriceDef.pricesConfig;
			this.dynamicPriceStates = {};
			this.priceControlStates = {};

			// Names of the price history states, which several categories could share (#1310)
			const usedHistoryNames = new Map();
			for (const priceDef in pricesConfig) {
				const priceConfig = pricesConfig[priceDef];
				if (!priceConfig || typeof priceConfig.cat !== 'string' || !priceConfig.cat.trim()) {
					this.log.error(`Price definition ${Number(priceDef) + 1} has no category and is ignored; sources need the category name to find their price`);
					continue;
				}
				const historyName = this.getPriceHistoryStateName(priceConfig.cat);
				if (usedHistoryNames.has(historyName)) {
					this.log.error(`Price definition ${JSON.stringify(priceConfig.cat)} is ignored: ${JSON.stringify(usedHistoryNames.get(historyName))} already uses the same price history. Please give each price definition its own name.`);
					continue;
				}
				usedHistoryNames.set(historyName, priceConfig.cat);
				const priceSource = ['state', 'selector'].includes(priceConfig.priceSource) ? priceConfig.priceSource : 'static';
				const priceState = priceSource !== 'static' && typeof priceConfig.priceState === 'string' ? priceConfig.priceState.trim() : '';
				const configuredUnitPrice = this.parsePriceValue(priceConfig.uPpU);
				const alternatePrice = this.parsePriceValue(priceConfig.alternatePrice);
				const configuredBasicPrice = this.parsePriceValue(priceConfig.uPpM);
				const basicPrice = configuredBasicPrice === null ? 0 : configuredBasicPrice;
				let unitPrice = configuredUnitPrice;

				await this.ensurePriceHistoryState(priceConfig.cat);
				// Unit price and basic price share one "valid from": when one of them changes, the date
				// belongs to that change and must not move the history entry of the other one (#1298)
				const staticUnitPrice = priceSource === 'static' ? configuredUnitPrice : null;
				const priceChanged = await this.hasConfiguredPriceChanged(priceConfig.cat, staticUnitPrice, basicPrice);
				const mayMove = await this.getMovablePrices(priceConfig.cat, priceConfig.validFrom, priceChanged, staticUnitPrice !== null);
				await this.storeConfiguredBasicPrice(priceConfig.cat, basicPrice, priceConfig.validFrom, mayMove.basic);
				if (priceSource === 'static' && configuredUnitPrice !== null) {
					await this.storeConfiguredPrice(priceConfig.cat, configuredUnitPrice, priceConfig.validFrom, mayMove.unit);
					unitPrice = await this.getDynamicPriceForTimestamp(priceConfig.cat, Date.now(), configuredUnitPrice);
				} else if (priceSource !== 'static') {
					if (priceState) {
						if (!this.dynamicPriceStates[priceState]) {
							this.dynamicPriceStates[priceState] = [];
						}
						this.dynamicPriceStates[priceState].push(priceConfig.cat);
						this.subscribeForeignStates(priceState);

						const priceStateValue = await this.getForeignStateAsync(priceState);
						const dynamicUnitPrice = priceStateValue
							? (priceSource === 'selector'
								? dynamicPricing.getSelectorPrice(priceStateValue.val, configuredUnitPrice, alternatePrice, priceConfig.selectorValue)
								: this.parsePriceValue(priceStateValue.val))
							: null;
						if (dynamicUnitPrice !== null) {
							unitPrice = dynamicUnitPrice;
							const sourceTimestamp = priceSource === 'selector' ? Date.now() : this.getStateChangeTimestamp(priceStateValue);
							await this.storeDynamicPriceHistory(priceConfig.cat, dynamicUnitPrice, sourceTimestamp);
							this.log.info(`Loaded unit price ${unitPrice} for ${priceConfig.cat} from ${priceState}`);
						} else {
							this.log.warn(`Price source state ${priceState} for ${priceConfig.cat} has no valid value or tariff, using configured fallback price ${priceConfig.uPpU}`);
						}
					} else {
						this.log.warn(`Price definition ${priceConfig.cat} uses a state price source but no state ID is configured, using configured fallback price ${priceConfig.uPpU}`);
					}
				}

				if (unitPrice === null) {
					this.log.warn(`Price definition ${priceConfig.cat} has no valid unit price ${JSON.stringify(priceConfig.uPpU)}, using 0 to avoid invalid cost calculations`);
					unitPrice = 0;
				}

				priceStore[priceConfig.cat] = {
					cat: priceConfig.cat,
					uDes: priceConfig.cat,
					uPpU: unitPrice,
					basePrice: configuredUnitPrice,
					uPpM: basicPrice,
					costType: priceConfig.costType,
					unitType: priceConfig.unitType,
					priceSource: priceSource,
					priceState: priceState,
					alternatePrice: alternatePrice,
					selectorValue: priceConfig.selectorValue,
					validFrom: priceConfig.validFrom,
				};
				await this.ensurePriceControlState(priceConfig.cat, unitPrice, priceConfig.unitType);
			}

			console.debug(`All Unit category's ${JSON.stringify(this.unitPriceDef)}`);

		} catch (error) {
			this.errorHandling('[definitionLoader]', error);
		}

	}

	/**
	 * @param {string} deviceName - Local output device ID
	 * @returns {string} Full ioBroker object ID
	 */
	getFullOutputRoot(deviceName) {
		return `${this.namespace}.${deviceName}`;
	}

	/**
	 * @param {string} deviceName - Local output device ID
	 * @returns {Promise<Array<{id: string, object: ioBroker.Object}>>} Objects below the output root
	 */
	async getOutputTreeObjects(deviceName) {
		const fullRoot = this.getFullOutputRoot(deviceName);
		const result = await this.getObjectListAsync({startkey: fullRoot, endkey: `${fullRoot}\u9999`});
		const objects = [];
		for (const row of result && Array.isArray(result.rows) ? result.rows : []) {
			if (row.id !== fullRoot && !row.id.startsWith(`${fullRoot}.`)) continue;
			const object = await this.getForeignObjectAsync(row.id);
			if (object) objects.push({id: row.id, object});
		}
		return objects.sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id));
	}

	/**
	 * @param {string} deviceName - Local output device ID
	 * @returns {Promise<Record<string, ioBroker.State>>} States below the output root
	 */
	async getOutputTreeStates(deviceName) {
		const states = await this.getForeignStatesAsync(`${this.getFullOutputRoot(deviceName)}.*`);
		return Object.fromEntries(Object.entries(states || {}).filter(([, state]) => !!state));
	}

	/**
	 * @param {string} deviceName - Local output device ID
	 */
	async deleteOutputTree(deviceName) {
		const states = await this.getOutputTreeStates(deviceName);
		for (const stateId of Object.keys(states)) await this.delForeignStateAsync(stateId);

		const objects = await this.getOutputTreeObjects(deviceName);
		for (const entry of objects.sort((a, b) => b.id.length - a.id.length || b.id.localeCompare(a.id))) {
			await this.delForeignObjectAsync(entry.id);
		}
	}

	/**
	 * @param {string} sourceId - Source state ID
	 * @param {string} desiredOutputId - Configured output ID
	 * @returns {Promise<string|null>} Existing output ID owned by the source
	 */
	async findCurrentOutputId(sourceId, desiredOutputId) {
		const activeOutputId = this.activeStates[sourceId]
			&& this.activeStates[sourceId].stateDetails
			&& this.activeStates[sourceId].stateDetails.deviceName;
		if (activeOutputId) return activeOutputId;

		const desiredObject = await this.getObjectAsync(desiredOutputId);
		const desiredMigration = desiredObject && desiredObject.native && Reflect.get(desiredObject.native, 'outputMigration');
		if (desiredObject && desiredObject.native && desiredObject.native.sourceState === sourceId
			&& (!desiredMigration || desiredMigration.status !== 'copying')) {
			return desiredOutputId;
		}

		const devices = await this.getObjectViewAsync('system', 'device', {
			startkey: `${this.namespace}.`,
			endkey: `${this.namespace}.\u9999`,
		});
		const ownedRoots = [];
		for (const row of devices && Array.isArray(devices.rows) ? devices.rows : []) {
			const object = await this.getForeignObjectAsync(row.id);
			if (!object || !object.native || object.native.sourceState !== sourceId) continue;
			// A root still marked as copying is an unfinished migration target, not the live tree
			const migration = Reflect.get(object.native, 'outputMigration');
			if (migration && migration.status === 'copying') continue;
			ownedRoots.push({id: row.id.slice(`${this.namespace}.`.length), migration});
		}
		// A verified target supersedes the source tree whose cleanup is still pending
		const supersededIds = new Set(ownedRoots
			.filter(root => root.migration && root.migration.status === 'verified')
			.map(root => root.migration.from));
		const ownedOutputIds = ownedRoots.map(root => root.id).filter(id => !supersededIds.has(id));
		if (ownedOutputIds.length > 1) {
			throw new Error(`${sourceId} owns several output trees (${ownedOutputIds.join(', ')}); remove the stale ones before changing its output ID`);
		}
		if (ownedOutputIds.length === 1) return ownedOutputIds[0];

		const legacyOutputId = outputId.getLegacyOutputId(sourceId);
		return await this.getObjectAsync(legacyOutputId) ? legacyOutputId : null;
	}

	/**
	 * Resume or roll back a migration interrupted by an adapter restart.
	 * @param {string} sourceId - Source state ID
	 * @param {string} desiredOutputId - Configured output ID
	 */
	async recoverOutputMigration(sourceId, desiredOutputId) {
		const targetObject = await this.getObjectAsync(desiredOutputId);
		const migration = targetObject && targetObject.native && Reflect.get(targetObject.native, 'outputMigration');
		if (!migration || typeof migration.from !== 'string') return;

		if (migration.status === 'copying') {
			const oldObjects = await this.getOutputTreeObjects(migration.from);
			if (oldObjects.length === 0) {
				throw new Error(`Incomplete output migration for ${sourceId} has no intact source tree ${migration.from}`);
			}
			await this.deleteOutputTree(desiredOutputId);
			this.log.warn(`Removed incomplete output migration for ${sourceId}; migration from ${migration.from} will be retried`);
			return;
		}

		if (migration.status === 'verified') {
			await this.deleteOutputTree(migration.from);
			const cleanTargetObject = await this.getObjectAsync(desiredOutputId);
			if (cleanTargetObject) {
				const copiedObject = this.createMigratedObject(cleanTargetObject, false, sourceId, migration.from);
				if (copiedObject.native) Reflect.deleteProperty(copiedObject.native, 'outputMigration');
				await this.setObjectAsync(desiredOutputId, copiedObject);
			}
			this.log.info(`Completed pending output migration cleanup for ${sourceId}`);
		}
	}

	/**
	 * @param {string} sourceId - Source state ID
	 * @param {string} desiredOutputId - Configured output ID
	 * @param {string|null} currentOutputId - Current output ID
	 * @returns {Promise<{valid: boolean, reason: string|null}>} Availability result
	 */
	async validateOutputIdAvailability(sourceId, desiredOutputId, currentOutputId) {
		for (const [otherSourceId, activeState] of Object.entries(this.activeStates)) {
			if (otherSourceId !== sourceId && activeState && activeState.stateDetails
				&& activeState.stateDetails.deviceName === desiredOutputId) {
				return {valid: false, reason: `is already used by ${otherSourceId}`};
			}
		}
		if (desiredOutputId === currentOutputId) return {valid: true, reason: null};

		const existingObject = await this.getObjectAsync(desiredOutputId);
		if (!existingObject) return {valid: true, reason: null};
		if (existingObject.native && existingObject.native.sourceState === sourceId) return {valid: true, reason: null};
		return {valid: false, reason: `already exists below ${this.namespace}`};
	}

	/**
	 * Current total of a source in the unit of every price definition, used by the custom
	 * dialog to check start values (#1267). A source that is not running yet uses the
	 * current device value; an integrated source (power) starts at 0.
	 * @param {unknown} sourceId - Source state ID
	 * @returns {Promise<{readings: Record<string, number>, units: Record<string, string>}>} Totals and units by price definition
	 */
	async getStartValueContext(sourceId) {
		const unitConfig = this.unitPriceDef.unitConfig || defaultUnitConfig;
		const pricesConfig = this.unitPriceDef.pricesConfig || {};
		const context = {readings: Object.fromEntries([]), units: Object.fromEntries([])};
		for (const [priceDefinition, priceConfig] of Object.entries(pricesConfig)) {
			context.units[priceDefinition] = priceConfig.unitType;
		}
		if (typeof sourceId !== 'string' || !sourceId) return context;

		let total = null;
		let totalUnit = null;
		let pulsesPerUnit;
		let energyPerUnit;
		const activeState = this.activeStates[sourceId];
		if (activeState && activeState.stateDetails && activeState.calcValues && !activeState.firstActivation) {
			total = Number(activeState.calcValues.cumulativeValue);
			totalUnit = activeState.stateDetails.useUnit;
		} else {
			const object = await this.getForeignObjectAsync(sourceId);
			const custom = object && object.common && object.common.custom ? object.common.custom[this.namespace] : undefined;
			const sourceUnit = calculation.resolveUnit(custom && custom.selectedUnit, unitConfig)
				|| calculation.resolveUnit(object && object.common ? object.common.unit : undefined, unitConfig);
			if (!sourceUnit) return context;
			pulsesPerUnit = custom ? custom.pulsesPerUnit : undefined;
			energyPerUnit = custom ? custom.energyPerUnit : undefined;
			if (calculation.isIntegratedUnit(sourceUnit, unitConfig) || (custom && custom.incrementValues === true)) {
				// Power, pulse rates and increments start their own total at 0 (#74, #479)
				for (const [priceDefinition, priceConfig] of Object.entries(pricesConfig)) {
					if (calculation.areUnitsCompatible(unitConfig[sourceUnit], unitConfig[priceConfig.unitType], pulsesPerUnit, energyPerUnit)) context.readings[priceDefinition] = 0;
				}
				return context;
			}
			const state = await this.getForeignStateAsync(sourceId);
			total = state ? this.parsePriceValue(state.val) : null;
			totalUnit = sourceUnit;
		}
		if (!Number.isFinite(total) || !totalUnit) return context;
		for (const [priceDefinition, priceConfig] of Object.entries(pricesConfig)) {
			const converted = calculation.convertUnitValue(Number(total), unitConfig[totalUnit], unitConfig[priceConfig.unitType], pulsesPerUnit, energyPerUnit);
			if (converted !== null && Number.isFinite(converted)) context.readings[priceDefinition] = Number(converted.toFixed(6));
		}
		return context;
	}

	/**
	 * Additional price definition of a source (#1359). One that does not fit is ignored with a warning.
	 * @param {string} stateID - Source state ID
	 * @param {Record<string, unknown>} customData - SourceAnalytix settings of the source
	 * @returns {object | null} Loaded price definition, null without a usable one
	 */
	getAdditionalPriceConfig(stateID, customData) {
		const problem = sourceChecks.checkAdditionalPrice(customData, this.unitPriceDef.pricesConfig);
		if (problem) {
			this.log.warn(`Additional price definition ${JSON.stringify(customData.additionalPrice)} of ${stateID} is ignored: ${problem === 'priceMissing'
				? 'it does not exist in the price definitions'
				: `it must differ from ${customData.selectedPrice} and have the same unit and the same type (costs or earnings)`}`);
			return null;
		}
		const name = sourceChecks.normalizePriceName(customData.additionalPrice);
		return name ? this.unitPriceDef.pricesConfig[name] : null;
	}

	/**
	 * Warn about start values that will produce negative or inconsistent period values (#1267).
	 * @param {string} stateID - Source state ID
	 * @param {Record<string, unknown>} startValues - Start values as configured
	 * @param {number} total - Current total in the unit of the price definition
	 */
	warnAboutStartValues(stateID, startValues, total) {
		const fieldNames = {start_day: 'day', start_week: 'week', start_month: 'month', start_quarter: 'quarter', start_year: 'year'};
		for (const problem of sourceChecks.checkStartValues(startValues, total, new Date())) {
			const name = fieldNames[problem.field];
			const value = JSON.stringify(startValues[problem.field]);
			if (problem.problem === 'aboveReading') {
				this.log.warn(`Start value ${name} (${value}) of ${stateID} is larger than the current total ${total}; the ${name} values will be negative. Correct the start value in the source settings`);
			} else if (problem.problem === 'order' && problem.other) {
				this.log.warn(`Start value ${name} (${value}) of ${stateID} is larger than start value ${fieldNames[problem.other]} (${JSON.stringify(startValues[problem.other])}), although the ${name} began earlier. Correct the start values in the source settings`);
			}
		}
	}

	/**
	 * Running sources that include the basic fee, by price definition (#1268).
	 * @returns {Record<string, string[]>} Source IDs by price definition
	 */
	getBasicRateSources() {
		const sources = Object.fromEntries([]);
		for (const [stateID, activeState] of Object.entries(this.activeStates || {})) {
			const details = activeState && activeState.stateDetails;
			if (!details || details.basicRate !== true || typeof details.stateType !== 'string') continue;
			(sources[details.stateType] = sources[details.stateType] || []).push(stateID);
		}
		return sources;
	}

	/**
	 * Log a hint for every price definition whose basic fee is included by several sources (#1268).
	 */
	logSharedBasicRates() {
		const sources = Object.entries(this.activeStates || {}).map(([id, activeState]) => ({
			id,
			priceDefinition: activeState && activeState.stateDetails ? activeState.stateDetails.stateType : undefined,
			basicRate: activeState && activeState.stateDetails ? activeState.stateDetails.basicRate : undefined,
		}));
		for (const [priceDefinition, ids] of Object.entries(sourceChecks.findSharedBasicRates(sources))) {
			this.log.info(`The basic fee of price definition ${priceDefinition} is included by ${ids.length} sources (${ids.join(', ')}) and is counted once per source. If they belong to one connection, enable "Include basic fee" on one source only`);
		}
	}

	/**
	 * @returns {Promise<Record<string, string|null>>} Output IDs and their owning source states
	 */
	async getUsedOutputIds() {
		const usedOutputIds = Object.fromEntries([]);
		const devices = await this.getObjectViewAsync('system', 'device', {
			startkey: `${this.namespace}.`,
			endkey: `${this.namespace}.\u9999`,
		});
		for (const row of devices && Array.isArray(devices.rows) ? devices.rows : []) {
			const object = await this.getForeignObjectAsync(row.id);
			const localId = row.id.slice(`${this.namespace}.`.length);
			usedOutputIds[localId] = object && object.native && typeof object.native.sourceState === 'string'
				? object.native.sourceState
				: null;
		}
		return usedOutputIds;
	}

	/**
	 * @param {ioBroker.Object} object - Object to copy
	 * @param {boolean} isRoot - Whether this is the output device root
	 * @param {string} sourceId - Source state ID
	 * @param {string} oldOutputId - Previous local output ID
	 * @returns {ioBroker.SettableObject} Copy suitable for setForeignObjectAsync
	 */
	createMigratedObject(object, isRoot, sourceId, oldOutputId) {
		const copiedObject = JSON.parse(JSON.stringify(object));
		delete copiedObject._id;
		delete copiedObject.from;
		delete copiedObject.ts;
		delete copiedObject.user;
		if (isRoot) {
			copiedObject.native = {
				...(copiedObject.native || {}),
				sourceState: sourceId,
				outputIdSchema: 1,
				outputMigration: {from: oldOutputId, status: 'copying'},
			};
		}
		return copiedObject;
	}

	/**
	 * @param {ioBroker.State} state - State to copy
	 * @returns {ioBroker.SettableState} State fields supported when writing
	 */
	createMigratedState(state) {
		return {
			val: state.val,
			ack: state.ack,
			q: state.q,
			...(Number.isFinite(state.ts) ? {ts: state.ts} : {}),
			...(typeof state.c === 'string' ? {c: state.c} : {}),
			...(Number.isFinite(state.expire) ? {expire: state.expire} : {}),
		};
	}

	/**
	 * @param {Record<string, ioBroker.State>} sourceStates - States below the old root
	 * @param {Record<string, ioBroker.State>} targetStates - States below the new root
	 * @param {string} oldRoot - Full old root ID
	 * @param {string} newRoot - Full new root ID
	 * @returns {boolean} Whether all persisted values match
	 */
	verifyMigratedStates(sourceStates, targetStates, oldRoot, newRoot) {
		const sourceIds = Object.keys(sourceStates);
		if (sourceIds.length !== Object.keys(targetStates).length) return false;
		return sourceIds.every(sourceStateId => {
			const targetStateId = outputId.mapOutputTreeId(sourceStateId, oldRoot, newRoot);
			const sourceState = sourceStates[sourceStateId];
			const targetState = targetStateId ? targetStates[targetStateId] : null;
			return !!targetState
				&& JSON.stringify(targetState.val) === JSON.stringify(sourceState.val)
				&& targetState.ack === sourceState.ack
				&& (targetState.q || 0) === (sourceState.q || 0);
		});
	}

	/**
	 * Copy and verify a complete SourceAnalytix device tree before deleting it.
	 * @param {string} sourceId - Source state ID
	 * @param {string} oldOutputId - Previous local output ID
	 * @param {string} newOutputId - Requested local output ID
	 * @returns {Promise<boolean>} Whether migration succeeded
	 */
	async migrateOutputTree(sourceId, oldOutputId, newOutputId) {
		if (oldOutputId === newOutputId) return true;
		const sourceObjects = await this.getOutputTreeObjects(oldOutputId);
		if (sourceObjects.length === 0) return true;

		this.migratingStates.add(sourceId);
		let verified = false;
		let wroteTarget = false;
		try {
			const existingTargetObjects = await this.getOutputTreeObjects(newOutputId);
			if (existingTargetObjects.length > 0) {
				const targetRoot = existingTargetObjects.find(entry => entry.id === this.getFullOutputRoot(newOutputId));
				const migration = targetRoot && targetRoot.object.native && targetRoot.object.native.outputMigration;
				if (!migration || migration.from !== oldOutputId) {
					throw new Error(`target ${newOutputId} is not an incomplete migration from ${oldOutputId}`);
				}
				await this.deleteOutputTree(newOutputId);
			}

			const oldRoot = this.getFullOutputRoot(oldOutputId);
			const newRoot = this.getFullOutputRoot(newOutputId);
			const sourceStates = await this.getOutputTreeStates(oldOutputId);
			for (const entry of sourceObjects) {
				const targetId = outputId.mapOutputTreeId(entry.id, oldRoot, newRoot);
				if (!targetId) throw new Error(`cannot map object ${entry.id}`);
				wroteTarget = true;
				await this.setForeignObjectAsync(
					targetId,
					this.createMigratedObject(entry.object, entry.id === oldRoot, sourceId, oldOutputId),
				);
			}
			for (const [stateId, state] of Object.entries(sourceStates)) {
				const targetId = outputId.mapOutputTreeId(stateId, oldRoot, newRoot);
				if (!targetId) throw new Error(`cannot map state ${stateId}`);
				await this.setForeignStateAsync(targetId, this.createMigratedState(state));
			}

			const targetObjects = await this.getOutputTreeObjects(newOutputId);
			const targetStates = await this.getOutputTreeStates(newOutputId);
			if (!outputId.verifyMappedObjects(sourceObjects, targetObjects, oldRoot, newRoot)
				|| !this.verifyMigratedStates(sourceStates, targetStates, oldRoot, newRoot)) {
				throw new Error(`verification failed (${sourceObjects.length} objects, ${Object.keys(sourceStates).length} states)`);
			}
			verified = true;
			await this.extendObjectAsync(newOutputId, {
				native: {sourceState: sourceId, outputIdSchema: 1, outputMigration: {from: oldOutputId, status: 'verified'}},
			});

			try {
				await this.deleteOutputTree(oldOutputId);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				this.log.warn(`Output ID migration for ${sourceId} was verified, but cleanup of ${oldOutputId} must be retried: ${message}`);
				return true;
			}
			const targetRootObject = await this.getObjectAsync(newOutputId);
			if (targetRootObject) {
				const cleanRootObject = JSON.parse(JSON.stringify(targetRootObject));
				delete cleanRootObject._id;
				delete cleanRootObject.from;
				delete cleanRootObject.ts;
				delete cleanRootObject.user;
				if (cleanRootObject.native) delete cleanRootObject.native.outputMigration;
				await this.setObjectAsync(newOutputId, cleanRootObject);
			}
			this.log.info(`Migrated SourceAnalytix output for ${sourceId} from ${oldOutputId} to ${newOutputId}`);
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (!verified && wroteTarget) {
				try {
					await this.deleteOutputTree(newOutputId);
				} catch (cleanupError) {
					const cleanupMessage = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
					this.log.warn(`Cannot remove incomplete output tree ${newOutputId}: ${cleanupMessage}`);
				}
			}
			this.log.error(`Cannot migrate output ID for ${sourceId} from ${oldOutputId} to ${newOutputId}: ${message}`);
			return false;
		} finally {
			this.migratingStates.delete(sourceId);
		}
	}

	/**
	 * Keep a source operational on its existing output tree after a requested output ID cannot be used.
	 * Never falls back to a fresh tree: that would hide the failure and could orphan an interrupted migration.
	 * @param {string} sourceId - Source state ID
	 * @param {string|null} currentOutputId - Previously active or persisted output ID
	 * @param {string} requestedOutputId - Rejected output ID
	 * @param {string} reason - User-facing log reason
	 * @returns {Promise<string>} Existing output ID to keep, or an empty string when the source has none
	 */
	async restoreEffectiveOutputId(sourceId, currentOutputId, requestedOutputId, reason) {
		let fallbackOutputId = currentOutputId;
		if (!fallbackOutputId) {
			try {
				fallbackOutputId = await this.findCurrentOutputId(sourceId, outputId.getLegacyOutputId(sourceId));
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				this.log.error(`Cannot use output ID ${JSON.stringify(requestedOutputId)} for ${sourceId}: ${reason}; cannot determine its existing output: ${message}`);
				return '';
			}
		}
		if (!fallbackOutputId) {
			this.log.error(`Cannot use output ID ${JSON.stringify(requestedOutputId)} for ${sourceId}: ${reason}; no existing output tree to keep`);
			return '';
		}

		this.log.warn(`Cannot use output ID ${JSON.stringify(requestedOutputId)} for ${sourceId}: ${reason}; keeping ${JSON.stringify(fallbackOutputId)}`);
		return fallbackOutputId;
	}

	/**
	 * Store defaults which were missing from the source custom configuration in a single write.
	 * @param {string} sourceId - Source state ID
	 * @param {object} customData - Existing SourceAnalytix custom configuration
	 * @param {string} effectiveOutputId - Effective local output ID
	 * @param {number} decimalsQuantity - Effective consumption decimals
	 * @param {number} decimalsCosts - Effective cost decimals
	 * @param {boolean} [outputIdRejected] - Whether the configured output ID was rejected and must be replaced
	 */
	async persistCustomConfigDefaults(sourceId, customData, effectiveOutputId, decimalsQuantity, decimalsCosts, outputIdRejected = false) {
		const updates = {};
		if (customData.decimalsQuantity !== decimalsQuantity) updates.decimalsQuantity = decimalsQuantity;
		if (customData.decimalsCosts !== decimalsCosts) updates.decimalsCosts = decimalsCosts;
		// Legacy IDs may contain characters which are no longer offered for custom IDs.
		const hasOutputId = typeof customData.outputId === 'string' && customData.outputId.trim();
		if ((!hasOutputId || outputIdRejected) && customData.outputId !== effectiveOutputId
			&& outputId.validateOutputId(effectiveOutputId).valid) {
			updates.outputId = effectiveOutputId;
		}
		if (!Object.keys(updates).length) return;
		const marker = {...customData, ...updates};
		this.customConfigBackfills.set(sourceId, marker);
		try {
			await this.extendForeignObjectAsync(sourceId, {
				common: {custom: {[this.namespace]: updates}},
			});
		} finally {
			this.setTimeout(() => {
				if (this.customConfigBackfills.get(sourceId) === marker) this.customConfigBackfills.delete(sourceId);
			}, 5000);
		}
	}

	/**
	 * Load state definitions to memory this.activeStates[stateID].
	 * Builds for the same source run one after another, so a second configuration change
	 * cannot start an output ID migration while the previous one is still copying.
	 * @param {string} stateID ID  of state to refresh memory values
	 * @returns {Promise<boolean|undefined>} Result of the build
	 */
	buildStateDetailsArray(stateID) {
		return outputId.runQueued(this.stateBuildQueues, stateID, () => this.buildStateDetailsArrayNow(stateID));
	}

	/**
	 * @param {string} stateID ID  of state to refresh memory values
	 */
	async buildStateDetailsArrayNow(stateID) {
		let initError  = false;
		this.log.debug(`[buildStateDetailsArray] started for ${stateID}`);
		try {

			let stateInfo;
			try {
				// Load configuration as provided in object
				stateInfo = await this.getForeignObjectAsync(stateID);
				if (!stateInfo) {
					this.log.error(`Can't get information for ${stateID}, state will be ignored`);
					this.stopStatisticsJsonUpdates(stateID);
					delete this.activeStates[stateID];
					this.unsubscribeForeignStates(stateID);
					initError = true;
					return false;
				}
			} catch (error) {
				this.log.error(`${stateID} is incorrectly correctly formatted, ${JSON.stringify(error)}`);
				this.stopStatisticsJsonUpdates(stateID);
				delete this.activeStates[stateID];
				this.unsubscribeForeignStates(stateID);
				initError = true;
				return false;
			}
			this.rememberSourceObjectSnapshot(stateID, stateInfo);

			// Check if configuration for SourceAnalytix is present, trow error in case of issue in configuration
			if (stateInfo && stateInfo.common && stateInfo.common.custom && stateInfo.common.custom[this.namespace]) {
				const customData = stateInfo.common.custom[this.namespace];
				const commonData = stateInfo.common;
				const decimalsQuantity = calculation.resolveDecimals(
					customData.decimalsQuantity,
					this.config.decimalsQuantity,
					3,
				);
				const decimalsCosts = calculation.resolveDecimals(
					customData.decimalsCosts,
					this.config.decimalsCosts,
					2,
				);
				this.log.debug(`[buildStateDetailsArray] commonData ${JSON.stringify(commonData)}`);
				const requestedOutputId = outputId.resolveOutputId(customData.outputId, stateID);
				let newDeviceName = requestedOutputId;
				let currentOutputId = this.activeStates[stateID]
					&& this.activeStates[stateID].stateDetails
					&& this.activeStates[stateID].stateDetails.deviceName;
				const idValidation = outputId.validateResolvedOutputId(customData.outputId, stateID);
				if (!idValidation.valid) {
					newDeviceName = await this.restoreEffectiveOutputId(
						stateID, currentOutputId, requestedOutputId, idValidation.reason || 'is invalid',
					);
				} else {
					try {
						await this.recoverOutputMigration(stateID, newDeviceName);
						currentOutputId = await this.findCurrentOutputId(stateID, newDeviceName);
						const availability = await this.validateOutputIdAvailability(stateID, newDeviceName, currentOutputId);
						if (!availability.valid) {
							newDeviceName = await this.restoreEffectiveOutputId(
								stateID, currentOutputId, requestedOutputId, availability.reason || 'is unavailable',
							);
						} else if (currentOutputId && currentOutputId !== newDeviceName
							&& !await this.migrateOutputTree(stateID, currentOutputId, newDeviceName)) {
							newDeviceName = await this.restoreEffectiveOutputId(
								stateID, currentOutputId, requestedOutputId, 'migration failed',
							);
						}
					} catch (error) {
						const message = error instanceof Error ? error.message : String(error);
						newDeviceName = await this.restoreEffectiveOutputId(
							stateID, currentOutputId, requestedOutputId, message,
						);
					}
				}
				if (!newDeviceName) {
					if (!this.activeStates[stateID] || !this.activeStates[stateID].stateDetails) {
						this.stopStatisticsJsonUpdates(stateID);
						delete this.activeStates[stateID];
						this.unsubscribeForeignStates(stateID);
					}
					return false;
				}
				await this.persistCustomConfigDefaults(
					stateID,
					customData,
					newDeviceName,
					decimalsQuantity,
					decimalsCosts,
					newDeviceName !== requestedOutputId,
				);

				// Load start value from config to memory (avoid wrong calculations at meter reset, set to 0 if empty)
				let valueAtDeviceReset = (customData.valueAtDeviceReset || customData.valueAtDeviceReset === 0) ? customData.valueAtDeviceReset : null;

				// Read current known total value to memory (if present)
				let cumulativeValue = await this.getCumulatedValue(stateID, newDeviceName);
				cumulativeValue = cumulativeValue ? cumulativeValue : 0;
				this.log.debug(`[buildStateDetailsArray] cumulativeValue ${JSON.stringify(cumulativeValue)} | valueAtDeviceReset ${JSON.stringify(valueAtDeviceReset)}`);

				// Check and load unit definition
				let useUnit = '';
				const selectedUnit = calculation.resolveUnit(customData.selectedUnit, this.unitPriceDef.unitConfig);
				const detectedUnit = calculation.resolveUnit(commonData.unit, this.unitPriceDef.unitConfig);
				// Check if a unit is manually selected, if yes use that one
				if (selectedUnit) {
					useUnit = selectedUnit;
					this.log.debug(`[buildStateDetailsArray] unit manually chosen ${JSON.stringify(useUnit)}`);

				// If not, try to automatically get unit from state object (accepts spellings like m3 or kwh)
				} else if (detectedUnit) {

					useUnit = detectedUnit;
					if (detectedUnit !== commonData.unit) {
						this.log.info(`Unit ${JSON.stringify(commonData.unit)} of ${stateID} is used as ${detectedUnit}`);
					}
					this.log.debug(`[buildStateDetailsArray] unit automatically detected ${JSON.stringify(useUnit)}`);
				} else {
					this.log.error(`No unit defined for ${stateID}, cannot execute calculations !`);
					this.log.error(`Please choose unit manually in state configuration`);
					initError = true;
				}

				// Pulse counters: pulses per unit of the price definition, and sources whose updates are increments (#74, #479)
				const pulsesPerUnit = calculation.normalizePulsesPerUnit(customData.pulsesPerUnit);
				// Gas and heating oil: kWh per m³ or litre for a price definition in kWh (#6, #935)
				const energyPerUnit = calculation.normalizePulsesPerUnit(customData.energyPerUnit);
				const integratedSource = calculation.isIntegratedUnit(useUnit, this.unitPriceDef.unitConfig);
				const incrementValues = !integratedSource && customData.incrementValues === true;
				const ownTotal = integratedSource || incrementValues;

				// Load state price definition
				if (!customData.selectedPrice || customData.selectedPrice === '' || customData.selectedPrice === 'Choose') {
					this.log.error(`No cost type defined for ${stateID}, please Select Type of calculation at state setting`);
					initError = true;
				} else if (!this.unitPriceDef.pricesConfig[customData.selectedPrice]) {
					this.log.error(`Selected Type ${customData.selectedPrice} does not exist in Price Definitions`);
					this.log.error(`Please choose proper type for state ${stateID}`);
					this.log.error(`Or add price definition ${customData.selectedPrice} in adapter settings`);
					initError = true;
				} else if (useUnit) {
					// Reject unit combinations that cannot be converted (#1278)
					const targetUnit = this.unitPriceDef.pricesConfig[customData.selectedPrice].unitType;
					if (!calculation.areUnitsCompatible(this.unitPriceDef.unitConfig[useUnit], this.unitPriceDef.unitConfig[targetUnit], pulsesPerUnit, energyPerUnit)) {
						this.log.error(`Unit ${useUnit} of ${stateID} cannot be converted to unit ${targetUnit} of price definition ${customData.selectedPrice}`);
						if (['piece', 'piece/min'].includes(useUnit)) {
							this.log.error(`Please enter "Pulses per ${targetUnit}" (for example 1000 for 1000 imp/kWh) or choose a price definition with unit piece`);
						} else if (['Liter', 'Cubic_meter'].includes(this.unitPriceDef.unitConfig[useUnit].category) && this.unitPriceDef.unitConfig[targetUnit].category === 'Watt_hour') {
							this.log.error(`Please enter "kWh per unit" (gas: calorific value × correction factor from your gas bill, heating oil: about 10 kWh per litre) or choose a price definition in ${useUnit}`);
						} else {
							this.log.error(`Please choose a price definition with a matching unit (power sources need an energy unit such as kWh)`);
						}
						initError = true;
					} else {
						// Total, start values and offset are stored in the unit of the price definition. After a
						// change to another unit of the same kind (kWh to MWh, m³ to l) they are converted once,
						// otherwise 48213 kWh would be read as 48213 MWh (#1310)
						const outputUnit = await this.getOutputUnit(newDeviceName);
						if (sourceOverview.isOutputUnitChanged(outputUnit, targetUnit, this.unitPriceDef.unitConfig)) {
							const factor = sourceOverview.getOutputUnitFactor(outputUnit, targetUnit, this.unitPriceDef.unitConfig);
							if (factor === null) {
								this.log.error(`The data of ${stateID} is stored in ${outputUnit}, but price definition ${customData.selectedPrice} uses ${targetUnit}, which cannot be converted.`);
								this.log.error(`Please choose a price definition in ${outputUnit}, or delete the data of this source on the settings page to start again in ${targetUnit}`);
								initError = true;
							} else {
								const converted = await this.convertOutputUnit(stateID, newDeviceName, customData, String(outputUnit), targetUnit, factor);
								Object.assign(customData, converted);
								cumulativeValue = Number((Number(cumulativeValue) * factor).toPrecision(12));
								if (valueAtDeviceReset !== null && converted.valueAtDeviceReset !== undefined) valueAtDeviceReset = converted.valueAtDeviceReset;
							}
						}
					}
				}

				// The offset can be larger than the known total after a manual correction of
				// cumulativeReading or a meter swap. Keep the source running and realign the
				// offset with the next reading so the known total is continued (#1257).
				let realignDeviceOffset = false;
				if (valueAtDeviceReset > cumulativeValue){
					// Ignore issue for sources with their own total (power, pulse rate, increments), offset not used
					if (!ownTotal) {
						this.log.warn(`Known valueAtDeviceReset (${valueAtDeviceReset}) of ${stateID} is larger than the known cumulative value (${cumulativeValue}); the offset will be realigned with the next reading so the total continues from ${cumulativeValue}`);
						this.log.debug(`Troubleshoot Data ${stateID} custom Data : ${JSON.stringify(stateInfo)} `);
						realignDeviceOffset = true;
					}
				}

				// In case of one of above checks fails, abort procedure
				if (initError){
					this.log.error(`Cannot handle calculations for ${stateID}, check log messages and adjust settings!`);
					this.stopStatisticsJsonUpdates(stateID);
					delete this.activeStates[stateID];
					this.unsubscribeForeignStates(stateID);
					return false;
				}

				// Load price definition from settings & library
				const selectedPriceConfig = this.unitPriceDef.pricesConfig[customData.selectedPrice];
				const stateType = selectedPriceConfig.costType;
				const additionalPriceConfig = this.getAdditionalPriceConfig(stateID, customData);

				// Load state settings to memory
				this.activeStates[stateID] = {
					// Sources with their own total (power, pulse rate, increments) start at 0 and need no start values (#1267)
					firstActivation: !ownTotal && valueAtDeviceReset === null,
					realignDeviceOffset,
					pendingMeterSwap: !ownTotal && customData.pendingMeterSwap && typeof customData.pendingMeterSwap === 'object'
						? customData.pendingMeterSwap
						: null,
					stateDetails: {
						alias: typeof customData.alias === 'string' ? customData.alias.trim() : '',
						averagePowerValues: customData.averagePowerValues === true,
						basicRate: customData.basicRate === true,
						consumption: customData.consumption,
						costs: customData.costs,
						decimalsCosts,
						decimalsQuantity,
						deviceName: newDeviceName.toString(),
						financialCategory: stateType,
						headCategory: stateType === 'earnings' ? 'delivered' : 'consumed',
						meter_values: customData.meter_values,
						name: commonData.name || 'No name known, please provide alias',
						pulsesPerUnit,
						energyPerUnit,
						advancePayment: calculation.normalizePulsesPerUnit(customData.advancePayment),
						sumGroup: groupSums.normalizeGroupName(customData.sumGroup),
						stateType: customData.selectedPrice,
						additionalPrice: additionalPriceConfig ? additionalPriceConfig.cat : '',
						stateUnit: useUnit,
						useUnit: selectedPriceConfig.unitType,
						deviceResetLogicEnabled: customData.deviceResetLogicEnabled ?? true,
						ignoreNegativeValues: customData.ignoreNegativeValues === true,
						incrementValues,
						maxPowerGap: calculation.normalizeMaxPowerGap(customData.maxPowerGap),
						// An emptied threshold uses the default, not 0 (#1312)
						threshold: calculation.normalizeThreshold(customData.threshold),
					},
					calcValues: {
						cumulativeValue: cumulativeValue,
						start_day: this.parseStartValue(stateID, 'start_day', customData.start_day),
						start_month: this.parseStartValue(stateID, 'start_month', customData.start_month),
						start_quarter: this.parseStartValue(stateID, 'start_quarter', customData.start_quarter),
						start_week: this.parseStartValue(stateID, 'start_week', customData.start_week),
						start_year: this.parseStartValue(stateID, 'start_year', customData.start_year),
						valueAtDeviceReset: valueAtDeviceReset,
					},
					prices: {
						basicPrice: selectedPriceConfig.uPpM,
						unitPrice: selectedPriceConfig.uPpU,
						additionalUnitPrice: additionalPriceConfig ? additionalPriceConfig.uPpU : null,
						priceSource: selectedPriceConfig.priceSource,
						priceState: selectedPriceConfig.priceState,
					},
				};
				// Extend memory with objects for watt to kWh calculation
				if (calculation.isIntegratedUnit(useUnit, this.unitPriceDef.unitConfig)) {
					this.activeStates[stateID].calcValues.previousReadingWatt = null;
					this.activeStates[stateID].calcValues.previousReadingWattTs = null;
				}
				// A known total is only available once SourceAnalytix has processed the source (#1267)
				if (!this.activeStates[stateID].firstActivation) {
					this.warnAboutStartValues(stateID, customData, Number(cumulativeValue));
				}
				this.log.debug(`[buildStateDetailsArray] completed for ${stateID}: with content ${JSON.stringify(this.activeStates[stateID])}`);
				return true;
			}
		} catch (error) {
			this.errorHandling(`[buildStateDetailsArray] ${stateID}`, error);
			return false;
		}
	}

	/**
	 * Create the configured statistics objects for the active calendar year.
	 * @param {string} stateID - Source state ID
	 */
	async initializeYearStatisticsStates(stateID) {
		if (!this.activeStates[stateID] || !this.activeStates[stateID].stateDetails) return;
		const stateDetails = this.activeStates[stateID].stateDetails;

		for (let yearWeek = 1; yearWeek < 54; yearWeek++) {
			const weekNumber = yearWeek < 10 ? `0${yearWeek}` : yearWeek.toString();
			await this.doLocalStateCreate(stateID, `weeks.${weekNumber}`, weekNumber, false, !this.config.store_weeks);
		}
		await this.ensureWeekArchiveState(stateID);
		for (const month of months) {
			await this.doLocalStateCreate(stateID, `months.${month}`, month, false, !this.config.store_months);
		}
		for (let quarter = 1; quarter < 5; quarter++) {
			await this.doLocalStateCreate(stateID, `quarters.Q${quarter}`, `Q${quarter}`, false, !this.config.store_quarters);
		}

		const storeYearStatistics = !!(this.config.store_weeks || this.config.store_months || this.config.store_quarters);
		await this.doLocalStateCreate(stateID, `${this.actualDate.year}.${stateDetails.headCategory}Cumulative`, `${stateDetails.headCategory}Cumulative`, true, !storeYearStatistics || !stateDetails.consumption);
		await this.doLocalStateCreate(stateID, `${this.actualDate.year}.${stateDetails.financialCategory}Cumulative`, `${stateDetails.financialCategory}Cumulative`, true, !storeYearStatistics || !stateDetails.costs, false, this.currency);
		await this.doLocalStateCreate(stateID, `${this.actualDate.year}.readingCumulative`, 'Cumulative Reading of Year total', true, !storeYearStatistics);
	}

	/**
	 * Create the archive state of the running week when it belongs to the neighbouring
	 * ISO week-numbering year (for example 29–31 December in week 01 of the next year).
	 * @param {string} stateID - Source state ID
	 */
	async ensureWeekArchiveState(stateID) {
		if (!this.config.store_weeks || this.isWeekInCurrentYear() || !this.actualDate.week) return;
		await this.doLocalStateCreate(stateID, `weeks.${this.actualDate.week}`, this.actualDate.week, false, false, false, undefined, this.actualDate.weekYear);
	}

	/**
	 * Create or remove optional period collections below currentYear.
	 * @param {string} stateID - Source state ID
	 */
	async initializeCurrentYearPeriodStates(stateID) {
		const definitions = calculation.getCurrentYearPeriodStateDefinitions(this.config, weekdays, months);
		for (const definition of definitions) {
			await this.doLocalStateCreate(
				stateID,
				definition.stateRoot,
				definition.name,
				false,
				!definition.enabled,
				true,
			);
		}
	}

	// Create object tree and states for all devices to be handled
	async initialize(stateID) {
		try {

			this.log.debug(`Initialising ${stateID} with configuration ${JSON.stringify(this.activeStates[stateID])}`);

			// Shorten configuration details for easier access
			if (!this.activeStates[stateID] || !this.activeStates[stateID].stateDetails) {
				this.log.error(`Cannot handle initialisation for ${stateID}`);
				return;
			}

			const stateDetails = this.activeStates[stateID].stateDetails;

			this.log.debug(`Defined calculation attributes for ${stateID} : ${JSON.stringify(this.activeStates[stateID])}`);
			// Check if alias is used and update object with new naming (if changed)
			let alias = stateDetails.name;
			if (stateDetails.alias && stateDetails.alias !== '') {
				alias = stateDetails.alias;
			}

			this.log.debug('Name after alias renaming' + alias);

			// Create Device Object
			await this.extendObjectIfChanged(stateDetails.deviceName, {
				type: 'device',
				common: {
					name: alias
				},
				native: {sourceState: stateID, outputIdSchema: 1},
			});

			await this.initializeCurrentYearPeriodStates(stateID);
			await this.initializeYearStatisticsStates(stateID);

			// Create basic current states
			for (const state of basicStates) {
				await this.doLocalStateCreate(stateID, state, state, false, false, true);
			}

			// Create basic current states for previous periods
			if (this.config.currentYearPrevious) {
				for (const state of basicPreviousStates) {
					await this.doLocalStateCreate(stateID, state, state, false, false, true);
				}
			} else {
				for (const state of basicPreviousStates) {
					await this.doLocalStateCreate(stateID, state, state, false, true, true);
				}
			}

			// Billing year that starts in another month than January (#2, #496, #595)
			for (const state of billingStates) {
				await this.doLocalStateCreate(stateID, state, state, false, !this.isBillingYearActive(), true);
			}

			// Expected value of the whole year (#151)
			const forecastUnit = this.unitPriceDef.unitConfig[stateDetails.useUnit];
			for (const [category, enabled, unit] of [
				[stateDetails.headCategory, stateDetails.consumption, stateDetails.useUnit],
				[stateDetails.financialCategory, stateDetails.costs, this.currency],
			]) {
				const id = `${stateDetails.deviceName}.currentYear.${category}.${forecastState}`;
				if (enabled) {
					await this.localSetObject(id, {
						name: stateNames.getPeriodStateName(category, forecastState) || forecastState,
						role: stateNames.getStateRole(category, unit === this.currency ? undefined : forecastUnit && forecastUnit.category),
						unit,
					});
				} else {
					await this.localDeleteState(id);
				}
			}

			// Monthly advance payment compared with the costs of the year (#3)
			for (const [state, name] of Object.entries(advanceStates)) {
				const id = `${stateDetails.deviceName}.currentYear.costs.${state}`;
				if (this.usesAdvancePayment(stateDetails)) {
					await this.localSetObject(id, {name, type: 'number', role: 'value', read: true, write: false, unit: this.currency, def: 0});
				} else {
					await this.localDeleteState(id);
				}
			}

			// Create state for cumulative reading
			const stateName = 'cumulativeReading';
			await this.doLocalStateCreate(stateID, stateName, 'Cumulative Reading', true);

			await this.ensureStatisticsJsonState(stateID);
			await this.refreshStatisticsJson(stateID);

			// Recover a calendar reset missed while the adapter was stopped.
			await this.processPeriodRollover(stateID, new Date());
			await this.refreshBillingYear(stateID, new Date());
			await this.refreshForecast(stateID, new Date());

			// Handle calculation
			const value = await this.getForeignStateAsync(stateID);
			if (!this.activeStates[stateID]) {
				this.log.debug(`[initialize] ${stateID} was switched off during the initialisation`);
				return;
			}
			this.log.debug(`First time calc result after initialising ${stateID}  with value ${JSON.stringify(value)}`);
			if (value && stateDetails.incrementValues) {
				// The current value of an increment source was already counted when it arrived (#479)
				this.activeStates[stateID].lastIncrementTs = this.getTimestampOrNow(value.ts);
			} else if (value) {
				// await this.buildVisWidgetJson(stateID);
				await this.calculationHandler(stateID, value);
			}

			// Subscribe state, every state change will trigger calculation now automatically
			if (this.activeStates[stateID]) this.subscribeForeignStates(stateID);

		} catch (error) {
			if (!this.activeStates[stateID]) {
				this.log.debug(`[initialize] ${stateID} was switched off during the initialisation: ${error}`);
				return;
			}
			this.errorHandling(`[initialize] ${stateID}`, error);
		}
	}

	/**
	 * Keep only source-object fields which affect SourceAnalytix configuration or generated labels.
	 * Object metadata such as `ts`, `from`, ACLs and other adapters' custom settings must not rebuild a source.
	 * @param {ioBroker.Object | null | undefined} obj - Source object
	 * @returns {{custom: object, name: ioBroker.StringOrTranslated, unit: string|null}|null} Relevant snapshot
	 */
	createSourceObjectSnapshot(obj) {
		const common = obj && obj.common;
		const custom = common && common.custom && common.custom[this.namespace];
		if (!custom || typeof custom !== 'object') return null;
		return JSON.parse(JSON.stringify({
			custom,
			name: common.name ?? null,
			unit: common.unit ?? null,
		}));
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @param {ioBroker.Object | null | undefined} obj - Source object
	 * @returns {{custom: object, name: ioBroker.StringOrTranslated, unit: string|null}|null} Stored snapshot
	 */
	rememberSourceObjectSnapshot(stateID, obj) {
		const snapshot = this.createSourceObjectSnapshot(obj);
		if (snapshot) this.sourceObjectSnapshots.set(stateID, snapshot);
		else this.sourceObjectSnapshots.delete(stateID);
		return snapshot;
	}

	/**
	 * Keep the snapshot aligned when SourceAnalytix persists calculation memory in its custom settings.
	 * @param {string} stateID - Source state ID
	 * @param {object} updates - Persisted SourceAnalytix custom settings
	 */
	rememberSourceCustomUpdate(stateID, updates) {
		const snapshot = this.sourceObjectSnapshots.get(stateID);
		if (!snapshot) return;
		this.sourceObjectSnapshots.set(stateID, JSON.parse(JSON.stringify({
			...snapshot,
			custom: {...snapshot.custom, ...updates},
		})));
	}

	/**
	 * Is called if an object changes to ensure (de-) activation of calculation or update configuration settings
	 * @param {string} id - ID of the changed object
	 * @param {ioBroker.Object | null | undefined} obj - Changed object, or null when deleted
	 */
	async onObjectChange(id, obj) {
		const customConfigBackfill = this.customConfigBackfills.get(id);
		if (customConfigBackfill) {
			this.customConfigBackfills.delete(id);
			const changedCustomData = obj && obj.common && obj.common.custom && obj.common.custom[this.namespace];
			if (isDeepStrictEqual(changedCustomData, customConfigBackfill)) {
				this.rememberSourceObjectSnapshot(id, obj);
				this.log.debug(`Ignored SourceAnalytix custom configuration backfill for ${id}`);
				return;
			}
		}
		if (this.calcBlock) {
			// Settings saved during the start or a rollover are applied afterwards, not dropped
			const hasSettings = !!(obj && obj.common && obj.common.custom && obj.common.custom[this.namespace]);
			if (hasSettings || this.activeStates[id] || this.sourceObjectSnapshots.has(id)) this.pendingObjectChanges.add(id);
			return;
		}
		try {
			const stateID = id;
			const previousSnapshot = this.sourceObjectSnapshots.get(stateID);
			const sourceObjectSnapshot = this.createSourceObjectSnapshot(obj);
			if (previousSnapshot && sourceObjectSnapshot
				&& isDeepStrictEqual(sourceObjectSnapshot, previousSnapshot)) {
				this.log.debug(`Ignored unchanged SourceAnalytix source object for ${stateID}`);
				return;
			}
			if (sourceObjectSnapshot) this.sourceObjectSnapshots.set(stateID, sourceObjectSnapshot);
			else if (previousSnapshot) this.sourceObjectSnapshots.delete(stateID);

			// Check if object is activated for SourceAnalytix
			if (obj && obj.common) {

				// if (obj.from === `system.adapter.${this.namespace}`) return; // Ignore object change if cause by SourceAnalytix to prevent overwrite
				// Verify if custom information is available regarding SourceAnalytix
				if (obj.common.custom && sourceOverview.isSourceRunning(obj.common.custom[this.namespace])) {

					// ignore object changes when caused by SA (memory is handled internally)
					// if (obj.from !== `system.adapter.${this.namespace}`) {
					this.log.debug(`Object array of SourceAnalytix activated state changed : ${JSON.stringify(obj)} stored config : ${JSON.stringify(this.activeStates)}`);
					// const newDeviceName = stateID.split('.').join('__');

					// Verify if the object was already activated, if not initialize new device
					if (!this.activeStates[stateID]) {
						this.log.info(`Enable SourceAnalytix for : ${stateID}`);
						await this.buildStateDetailsArray(id);
						this.log.debug(`Active state array after enabling ${stateID} : ${JSON.stringify(this.activeStates)}`);
						if (this.activeStates[stateID]){
							await this.initialize(stateID);
						} else {
							this.log.warn(`[Cannot enable SourceAnalytix for ${stateID}, check settings and error messages`);
						}
					} else {
						this.log.info(`Updating SourceAnalytix configuration for : ${stateID}`);
						await this.buildStateDetailsArray(id);
						this.log.debug(`Active state array after updating configuration of ${stateID} : ${JSON.stringify(this.activeStates)}`);
						// Only run initialisation if state is successfully created during buildStateDetailsArray
						if (this.activeStates[stateID]){
							await this.initialize(stateID);
						} else {
							this.log.warn(`[Cannot update SourceAnalytix configuration for ${stateID}, check settings and error messages`);
						}
					}

				} else if (this.activeStates[stateID]) {
					this.stopStatisticsJsonUpdates(stateID);
					delete this.activeStates[stateID];
					this.log.info(`Disabled SourceAnalytix for : ${stateID}`);
					this.log.debug(`Active state array after deactivation of ${stateID} : ${JSON.stringify(this.activeStates)}`);
					this.unsubscribeForeignStates(stateID);
				}

			} else if (this.activeStates[stateID]) {
				this.stopStatisticsJsonUpdates(stateID);
				delete this.activeStates[stateID];
				delete this.previousCalculationRounded[stateID];
				this.unsubscribeForeignStates(stateID);
				this.log.info(`Source state ${stateID} was deleted; SourceAnalytix disabled it while retaining calculated history`);
			}
		} catch (error) {
			// Send code failure to sentry
			this.errorHandling(`[onObjectChange] ${id}`, error);
		}
	}

	/**
	 * Apply the settings that changed while the calculations were blocked. The object is read again,
	 * so several changes of one source are applied once, with the latest settings.
	 */
	async replayPendingObjectChanges() {
		const ids = [...this.pendingObjectChanges];
		this.pendingObjectChanges.clear();
		for (const id of ids) {
			try {
				// A rollover that started meanwhile blocks again; onObjectChange then remembers the source once more
				const object = /** @type {ioBroker.Object | null | undefined} */ (await this.getForeignObjectAsync(id));
				await this.onObjectChange(id, object);
			} catch (error) {
				this.errorHandling(`[replayPendingObjectChanges] ${id}`, error);
			}
		}
	}

	/**
	 * Handle updates from numeric price states and tariff selectors.
	 * @param {string} priceStateID - ioBroker state ID of the dynamic price source
	 * @param {ioBroker.State} state - New price state value
	 */
	async handleDynamicPriceChange(priceStateID, state) {
		try {
			for (const priceDefinition of this.dynamicPriceStates[priceStateID]) {
				const priceConfig = this.unitPriceDef.pricesConfig[priceDefinition];
				if (!priceConfig) {
					this.log.warn(`Dynamic price update for ${priceDefinition} ignored because the price definition is not loaded`);
					continue;
				}

				const unitPrice = priceConfig.priceSource === 'selector'
					? dynamicPricing.getSelectorPrice(state.val, priceConfig.basePrice, priceConfig.alternatePrice, priceConfig.selectorValue)
					: this.parsePriceValue(state.val);
				if (unitPrice === null) {
					this.log.warn(`Price source state ${priceStateID} changed but value ${JSON.stringify(state.val)} cannot select a valid price, keeping previous price`);
					continue;
				}

				const previousPrice = priceConfig.uPpU;
				await this.storeDynamicPriceHistory(priceDefinition, unitPrice, this.getStateChangeTimestamp(state));
				await this.applyCurrentPrice(priceDefinition, unitPrice);
				this.log.info(`Unit price for ${priceDefinition} changed from ${previousPrice} to ${unitPrice}`);
			}
		} catch (error) {
			this.errorHandling(`[handleDynamicPriceChange] ${priceStateID}`, error);
		}
	}

	/**
	 * Apply an immediate price entered through the writable adapter state.
	 * @param {string} id - Full local price state ID
	 * @param {ioBroker.State} state - User-written state
	 */
	async handleWritablePriceChange(id, state) {
		const priceDefinition = this.priceControlStates[id];
		const unitPrice = this.parsePriceValue(state.val);
		if (!priceDefinition || unitPrice === null) {
			this.log.warn(`Writable price state ${id} received invalid value ${JSON.stringify(state.val)}`);
			return;
		}
		await this.storeDynamicPriceHistory(priceDefinition, unitPrice, this.getStateChangeTimestamp(state));
		await this.applyCurrentPrice(priceDefinition, unitPrice);
		this.log.info(`Unit price for ${priceDefinition} was set to ${unitPrice} through ${id}`);
	}

	/**
	 * Is called if a subscribed state changes
	 * @param {string} id of state
	 * @param {ioBroker.State | null | undefined} state - Changed state, or null when deleted
	 * @param {boolean} [fromQueue] - Value buffered during a rollover, processed while the block still holds (#1270)
	 */
	async onStateChange(id, state, fromQueue = false) {
		// Handled before the calculation block, a manual rollover must always be possible
		if (state && !state.ack && id === `${this.namespace}.${recoverPeriodsState}`) {
			try {
				this.log.info(`Manual period rollover requested`);
				await this.runPeriodRollovers('button');
				await this.setStateAsync(recoverPeriodsState, {val: false, ack: true});
			} catch (error) {
				this.errorHandling(`[onStateChange] for ${id}`, error);
			}
			return;
		}
		if (this.calcBlock && !fromQueue) {
			// Values arriving during a rollover are processed afterwards, not dropped (#1270)
			if (this.queueStateChanges && state && this.queuedStateChanges.length < 10000) this.queuedStateChanges.push({id, state});
			return;
		}
		try {
			// Check if a valid state change has been received
			if (state) {
				if (this.priceControlStates[id]) {
					if (!state.ack) await this.handleWritablePriceChange(id, state);
					return;
				}
				// The state was changed
				this.log.debug(`state ${id} changed : ${JSON.stringify(state)} SourceAnalytix calculation executed`);

				//ToDo: Implement x ignore time (configurable) to avoid overload of unneeded calculations
				// Avoid unneeded calculation if value is equal to known value in memory
				// 10-01-2021 : disable IF check for new value to analyse if this solves 0 watt calc bug
				// 11-01-2021 : removing if successfully result, but need to check debounce !

				const isDynamicPriceState = !!this.dynamicPriceStates[id];
				if (isDynamicPriceState) {
					await this.handleDynamicPriceChange(id, state);
				}

				// Handle calculation for state
				// Check if for some reason calculation handler ist called for an object not initialised
				if (this.migratingStates.has(id)) {
					this.log.debug(`[onStateChange] calculation for ${id} paused during output ID migration`);
				} else if (this.activeStates[id]){
					await this.calculationHandler(id, state);
				} else if (!isDynamicPriceState) {
					this.log.debug(`[onStateChange] state not initialised, calculation cancelled]`);
				}

				// } else {
				//     this.log.debug(`Update of state ${id} received with equal value ${state.val} ignoring`);
				// }

			}
		} catch (error) {
			this.errorHandling(`[onStateChange] for ${id}`, error);
		}
	}

	/**
	 * Copy completed generic periods to their configured previous-period states.
	 * @param {object} stateDetails - Active state details
	 * @param {object} changes - Changed calendar periods
	 * @param {number} [previousPeriodTimestamp] - Timestamp of the completed period
	 */
	async copyPreviousPeriodStates(stateDetails, changes, previousPeriodTimestamp) {
		if (!this.config.currentYearPrevious) return;
		const periods = [
			['day', '01_currentDay', '01_previousDay'],
			['week', '02_currentWeek', '02_previousWeek'],
			['month', '03_currentMonth', '03_previousMonth'],
			['quarter', '04_currentQuarter', '04_previousQuarter'],
			['year', '05_currentYear', '05_previousYear'],
		];
		for (const [period, currentState, previousState] of periods) {
			if (!changes[period]) continue;
			if (stateDetails.consumption) {
				const root = `${stateDetails.deviceName}.currentYear.${stateDetails.headCategory}`;
				await this.setPreviousValues(`${root}.${currentState}`, `${root}.${previousState}`, previousPeriodTimestamp);
			}
			if (stateDetails.costs) {
				const root = `${stateDetails.deviceName}.currentYear.${stateDetails.financialCategory}`;
				await this.setPreviousValues(`${root}.${currentState}`, `${root}.${previousState}`, previousPeriodTimestamp);
			}
			if (stateDetails.meter_values) {
				await this.setPreviousValues(`${stateDetails.deviceName}.cumulativeReading`, `${stateDetails.deviceName}.currentYear.meterReadings.${previousState}`, previousPeriodTimestamp);
			}
		}
	}

	/**
	 * Move weekday values to previousWeek and clear the new week.
	 * @param {object} stateDetails - Active state details
	 * @param {boolean} weekChanged - Whether a new week started
	 * @param {number} [previousPeriodTimestamp] - Timestamp of the completed week
	 */
	async resetCurrentWeekdayStates(stateDetails, weekChanged, previousPeriodTimestamp) {
		if (!weekChanged || !this.config.currentYearDays) return;
		for (const weekday of weekdays) {
			const stateRoots = [];
			if (stateDetails.consumption) stateRoots.push(stateDetails.headCategory);
			if (stateDetails.costs) stateRoots.push(stateDetails.financialCategory);
			if (stateDetails.meter_values) stateRoots.push('meterReadings');
			for (const root of stateRoots) {
				const currentState = `${stateDetails.deviceName}.currentYear.${root}.currentWeek.${weekday}`;
				if (this.config.currentYearPrevious) {
					await this.setPreviousValues(currentState, `${stateDetails.deviceName}.currentYear.${root}.previousWeek.${weekday}`, previousPeriodTimestamp);
				}
				await this.setStateAsync(currentState, {val: 0, ack: true});
			}
		}
	}

	/**
	 * Clear optional current-year collections when a new calendar year starts.
	 * @param {object} stateDetails - Active state details
	 * @param {boolean} yearChanged - Whether a new year started
	 */
	async resetCurrentYearCollectionStates(stateDetails, yearChanged) {
		if (!yearChanged) return;
		const stateRoots = [];
		if (stateDetails.consumption) stateRoots.push(stateDetails.headCategory);
		if (stateDetails.costs) stateRoots.push(stateDetails.financialCategory);
		if (stateDetails.meter_values) stateRoots.push('meterReadings');

		const periodStates = calculation.getCurrentYearPeriodStateDefinitions(this.config, weekdays, months)
			.filter(definition => definition.enabled && ['weeks', 'months', 'quarters'].includes(definition.collection))
			.map(definition => definition.stateRoot);

		for (const root of stateRoots) {
			for (const periodState of periodStates) {
				await this.setStateAsync(`${stateDetails.deviceName}.currentYear.${root}.${periodState}`, {val: 0, ack: true});
			}
		}
	}

	/**
	 * @param {Date} [date] - Date to represent
	 * @returns {{date: string, day: string, week: string, weekYear: number, month: string, quarter: number, year: number}} Calendar identifiers
	 */
	getPeriodSnapshot(date = new Date()) {
		const year = date.getFullYear();
		const monthNumber = date.getMonth() + 1;
		const dayNumber = date.getDate();
		const isoWeek = calculation.getIsoWeek(date);
		return {
			date: `${year}-${monthNumber.toString().padStart(2, '0')}-${dayNumber.toString().padStart(2, '0')}`,
			day: weekdays[date.getDay()],
			week: isoWeek.week,
			weekYear: isoWeek.weekYear,
			month: months[date.getMonth()],
			quarter: Math.floor((date.getMonth() + 3) / 3),
			year,
		};
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @returns {string} Local state ID for persisted calendar identifiers
	 */
	getPeriodMemoryStateName(stateID) {
		return `${this.activeStates[stateID].stateDetails.deviceName}.periodMemory`;
	}

	/**
	 * @param {string} stateID - Source state ID
	 */
	async ensurePeriodMemoryState(stateID) {
		if (this.activeStates[stateID].periodMemoryStateReady) return;
		await this.extendObjectIfChanged(this.getPeriodMemoryStateName(stateID), {
			type: 'state',
			common: {
				name: 'Last processed calendar periods',
				type: 'string',
				role: 'json',
				read: true,
				write: false,
				def: '',
			},
			native: {
				sourceState: stateID,
			},
		});
		this.activeStates[stateID].periodMemoryStateReady = true;
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @returns {Promise<object | null>} Last processed calendar identifiers
	 */
	async loadPeriodMemory(stateID) {
		await this.ensurePeriodMemoryState(stateID);
		const state = await this.getStateAsync(this.getPeriodMemoryStateName(stateID));
		if (!state || !state.val) return null;
		try {
			const payload = JSON.parse(state.val.toString());
			if (!payload || payload.version !== 1) return null;
			return calculation.normalizePeriodSnapshot(payload.periods);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.log.warn(`[loadPeriodMemory] Ignoring invalid period memory for ${stateID}: ${message}`);
			return null;
		}
	}

	/**
	 * @param {string} stateID - Source state ID
	 * @param {object} periods - Processed calendar identifiers
	 */
	async persistPeriodMemory(stateID, periods) {
		await this.ensurePeriodMemoryState(stateID);
		const normalized = calculation.normalizePeriodSnapshot(periods);
		if (!normalized) throw new Error(`Cannot persist invalid period memory for ${stateID}`);
		await this.setStateAsync(this.getPeriodMemoryStateName(stateID), {
			val: JSON.stringify({version: 1, periods: normalized}),
			ack: true,
		});
	}

	/**
	 * Process a regular or missed calendar rollover once for an active source.
	 * @param {string} stateID - Source state ID
	 * @param {Date} date - Current local date
	 * @returns {Promise<boolean>} Whether a rollover was processed
	 */
	async processPeriodRollover(stateID, date) {
		const activeState = this.activeStates[stateID];
		if (!activeState || !activeState.calcValues || !activeState.stateDetails) return false;

		const currentPeriods = this.getPeriodSnapshot(date);
		const previousPeriods = await this.loadPeriodMemory(stateID);
		if (!previousPeriods) {
			await this.persistPeriodMemory(stateID, currentPeriods);
			return false;
		}

		const changes = calculation.getPeriodChanges(previousPeriods, currentPeriods);
		if (!Object.values(changes).some(Boolean)) {
			if (previousPeriods.date === undefined) await this.persistPeriodMemory(stateID, currentPeriods);
			return false;
		}

		const stateValues = activeState.calcValues;
		const stateDetails = activeState.stateDetails;
		const reading = stateValues.cumulativeValue;
		if (!Number.isFinite(Number(reading))) {
			this.log.warn(`[processPeriodRollover] Cannot process period rollover for ${stateID} without a cumulative reading`);
			return false;
		}

		this.log.info(`Processing calendar rollover for ${stateID}: ${JSON.stringify(changes)}`);
		const boundaryTimestamp = calculation.getPeriodBoundaryTimestamp(date);
		const previousPeriodTimestamp = calculation.getPreviousPeriodTimestamp(date);
		await this.rememberReadingGap(stateID, changes, previousPeriods, Number(reading), previousPeriodTimestamp);
		if (changes.year) await this.initializeYearStatisticsStates(stateID);
		else if (changes.week) await this.ensureWeekArchiveState(stateID);
		await this.copyPreviousPeriodStates(stateDetails, changes, previousPeriodTimestamp);
		await this.resetCurrentWeekdayStates(stateDetails, changes.week, previousPeriodTimestamp);
		await this.resetCurrentYearCollectionStates(stateDetails, changes.year);

		const newCalcValues = {
			...stateValues,
			start_day: changes.day ? reading : stateValues.start_day,
			start_month: changes.month ? reading : stateValues.start_month,
			start_quarter: changes.quarter ? reading : stateValues.start_quarter,
			start_week: changes.week ? reading : stateValues.start_week,
			start_year: changes.year ? reading : stateValues.start_year,
		};
		// A power interval closed at the boundary (closePowerIntervals) continues into the new
		// period; any older interval cannot be assigned and starts over with the next reading.
		if (this.isIntegratedSource(stateDetails) && !(Number(stateValues.previousReadingWattTs) >= boundaryTimestamp - 1)) {
			newCalcValues.previousReadingWatt = null;
			newCalcValues.previousReadingWattTs = null;
		}

		activeState.calcValues = newCalcValues;
		if (this.usesHistoricalCostCalculation(stateID)) {
			await this.ensureDynamicCostMemory(stateID, Number(reading), boundaryTimestamp);
		}
		await this.resetDynamicCostMemory(stateID, Number(reading), changes, boundaryTimestamp);
		// Remember before writing: the resulting objectChange may arrive before the write resolves
		this.rememberSourceCustomUpdate(stateID, newCalcValues);
		await this.extendForeignObject(stateID, {
			common: {
				custom: {
					[this.namespace]: newCalcValues,
				},
			},
		});
		if (changes.month) await this.refreshBillingYear(stateID, date);
		if (changes.month) await this.refreshForecast(stateID, date);
		await this.writeCurrentPeriodValuesAfterReset(stateID, Number(reading), date);
		await this.persistPeriodMemory(stateID, currentPeriods);
		await this.refreshStatisticsJson(stateID);
		return true;
	}

	/**
	 * Whether a billing year that starts in another month than January is configured (#2).
	 * It is derived from the month archives, so it needs "Months" in the year statistics.
	 * @returns {boolean} True when the billing year states are written
	 */
	isBillingYearActive() {
		const config = this.config || {};
		const startMonth = Number(config.billingStartMonth);
		return Number.isInteger(startMonth) && startMonth >= 2 && startMonth <= 12 && !!config.store_months;
	}

	/**
	 * Recalculate how far the billing year differs from the calendar year, from the month
	 * archives, and write the previous billing year (#2, #496, #595). Runs at the start of a
	 * source and at every change of month.
	 * @param {string} stateID - Source state ID
	 * @param {Date} date - Current date
	 */
	async refreshBillingYear(stateID, date) {
		const activeState = this.activeStates[stateID];
		if (!this.billingOffsets) this.billingOffsets = {};
		delete this.billingOffsets[stateID];
		if (!activeState || !activeState.stateDetails || !this.isBillingYearActive()) return;
		const details = activeState.stateDetails;
		const plan = calculation.getBillingYearMonths(date, Number(this.config.billingStartMonth));
		const offsets = Object.fromEntries([]);
		for (const [kind, category, enabled] of [
			['quantity', details.headCategory, details.consumption],
			['costs', details.financialCategory, details.costs],
		]) {
			if (!enabled) continue;
			const sum = async list => {
				let total = 0;
				for (const {year, month} of list) {
					const state = await this.getStateAsync(`${details.deviceName}.${year}.${category}.months.${months[month - 1]}`);
					const value = state ? this.parsePriceValue(state.val) : null;
					if (value !== null) total += value;
				}
				return total;
			};
			offsets[kind] = await sum(plan.add) - await sum(plan.subtract);
			const previous = await sum(plan.previous);
			const rounded = kind === 'costs' ? await this.roundCosts(previous, stateID) : await this.roundDigits(previous, stateID);
			await this.setStateChangedAsync(`${details.deviceName}.currentYear.${category}.06_previousBillingYear`, {val: rounded, ack: true});
		}
		this.billingOffsets[stateID] = offsets;
	}

	/**
	 * Read last year's month archives for the forecast of the whole year (#151).
	 * Runs at the start of a source and at every change of month.
	 * @param {string} stateID - Source state ID
	 * @param {Date} date - Current date
	 */
	async refreshForecast(stateID, date) {
		const activeState = this.activeStates[stateID];
		if (!this.forecastBase) this.forecastBase = {};
		delete this.forecastBase[stateID];
		if (!activeState || !activeState.stateDetails) return;
		const details = activeState.stateDetails;
		const lastYear = date.getFullYear() - 1;
		const month = date.getMonth() + 1;
		const base = Object.fromEntries([]);
		for (const [kind, category, enabled] of [
			['quantity', details.headCategory, details.consumption],
			['costs', details.financialCategory, details.costs],
		]) {
			if (!enabled) continue;
			let rest = 0;
			let current = 0;
			let found = false;
			for (let entry = month; entry <= 12; entry++) {
				const state = await this.getStateAsync(`${details.deviceName}.${lastYear}.${category}.months.${months[entry - 1]}`);
				const value = state ? this.parsePriceValue(state.val) : null;
				if (value === null) continue;
				found = true;
				if (entry === month) current = value;
				else rest += value;
			}
			base[kind] = found ? {rest, month: current} : null;
		}
		this.forecastBase[stateID] = base;
	}

	/**
	 * Write the expected value of the whole calendar year (#151).
	 * @param {string} stateID - Source state ID
	 * @param {'quantity' | 'costs'} kind - Consumption or costs
	 * @param {number} yearValue - Value of the running calendar year
	 * @param {number} monthValue - Value of the running month
	 * @param {Date} date - Current date
	 */
	async writeForecast(stateID, kind, yearValue, monthValue, date) {
		const activeState = this.activeStates[stateID];
		if (!activeState || !activeState.stateDetails) return;
		const base = this.forecastBase && this.forecastBase[stateID];
		const forecast = calculation.forecastYear({yearValue, monthValue, lastYear: base ? base[kind] || null : null, date: date || new Date()});
		if (forecast === null) return;
		const details = activeState.stateDetails;
		const category = kind === 'costs' ? details.financialCategory : details.headCategory;
		const rounded = kind === 'costs' ? await this.roundCosts(forecast, stateID) : await this.roundDigits(forecast, stateID);
		await this.setStateChangedAsync(`${details.deviceName}.currentYear.${category}.${forecastState}`, {val: rounded, ack: true});
	}

	/**
	 * Write the running billing year: calendar year plus the difference from the archives (#2).
	 * @param {string} stateID - Source state ID
	 * @param {'quantity' | 'costs'} kind - Consumption or costs
	 * @param {number} yearValue - Value of the running calendar year
	 */
	async writeBillingYear(stateID, kind, yearValue) {
		const offsets = this.billingOffsets && this.billingOffsets[stateID];
		if (!offsets || offsets[kind] === undefined || !Number.isFinite(Number(yearValue))) return;
		const details = this.activeStates[stateID].stateDetails;
		const category = kind === 'costs' ? details.financialCategory : details.headCategory;
		const value = Number(yearValue) + offsets[kind];
		const rounded = kind === 'costs' ? await this.roundCosts(value, stateID) : await this.roundDigits(value, stateID);
		await this.setStateChangedAsync(`${details.deviceName}.currentYear.${category}.06_currentBillingYear`, {val: rounded, ack: true});
	}

	/**
	 * Whether a source compares a monthly advance payment with its costs (#3)
	 * @param {object} stateDetails - Source details
	 * @returns {boolean} True when the advance payment states are written
	 */
	usesAdvancePayment(stateDetails) {
		return !!stateDetails && !!stateDetails.costs && stateDetails.financialCategory === 'costs' && stateDetails.advancePayment > 0;
	}

	/**
	 * Write the advance payments paid in the running (billing) year and the balance against
	 * its costs: positive means a refund, negative an additional payment (#3).
	 * @param {string} stateID - Source state ID
	 * @param {number} yearCosts - Costs of the running calendar year
	 * @param {Date} date - Current date
	 */
	async writeAdvancePayment(stateID, yearCosts, date) {
		const details = this.activeStates[stateID] && this.activeStates[stateID].stateDetails;
		if (!this.usesAdvancePayment(details)) return;
		const billing = this.isBillingYearActive();
		const offsets = this.billingOffsets && this.billingOffsets[stateID];
		const costs = Number(yearCosts) + (billing && offsets && offsets.costs !== undefined ? offsets.costs : 0);
		const startMonth = billing ? Number(this.config.billingStartMonth) : 1;
		const result = calculation.calculateAdvancePayment(details.advancePayment, date || new Date(), startMonth, costs);
		if (!result) return;
		const root = `${details.deviceName}.currentYear.costs`;
		await this.setStateChangedAsync(`${root}.07_advancePaid`, {val: await this.roundCosts(result.paid, stateID), ack: true});
		await this.setStateChangedAsync(`${root}.08_advanceBalance`, {val: await this.roundCosts(result.balance, stateID), ack: true});
	}

	/**
	 * Remember the last reading before a day rollover of a cumulative source, so the first
	 * reading after it can be split between the ending day and the new one (#1260).
	 * A second rollover without a reading in between drops the memory: the previous-day
	 * states then describe another day and the gap is booked to the new period as before.
	 * @param {string} stateID - Source state ID
	 * @param {{day: boolean, week: boolean, month: boolean, quarter: boolean, year: boolean}} changes - Changed periods
	 * @param {object} previousPeriods - Calendar identifiers of the ending period
	 * @param {number} lastTotal - Cumulative value at the rollover
	 * @param {number} previousPeriodTimestamp - Timestamp the ending period is stamped with
	 */
	async rememberReadingGap(stateID, changes, previousPeriods, lastTotal, previousPeriodTimestamp) {
		const activeState = this.activeStates[stateID];
		if (!activeState || !activeState.stateDetails || this.usesOwnTotal(activeState.stateDetails)) return;
		if (activeState.readingGap || !changes.day) {
			activeState.readingGap = null;
			return;
		}
		const dateMatch = typeof previousPeriods.date === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(previousPeriods.date);
		if (!dateMatch || !Number.isFinite(lastTotal)) return;
		const oldDayStart = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3])).getTime();
		const oldDayEnd = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]) + 1).getTime();

		let lastTs = Number(activeState.lastReadingTs);
		if (!Number.isFinite(lastTs)) {
			// After a restart the last change of cumulativeReading is the best known reading time
			const lastState = await this.getStateAsync(`${activeState.stateDetails.deviceName}.cumulativeReading`);
			lastTs = lastState ? Number(lastState.ts) : NaN;
		}
		if (!Number.isFinite(lastTs) || lastTs >= oldDayEnd) return;

		activeState.readingGap = {
			changes: {...changes},
			oldPeriods: {...this.getPeriodSnapshot(new Date(oldDayEnd - 1))},
			oldDayStart,
			oldDayEnd,
			lastTs,
			lastTotal,
			previousPeriodTimestamp,
		};
	}

	/**
	 * Book the share of a reading gap that belongs to the ending day to that day (#1260):
	 * add it to the previous-period values and archives of all periods that ended at the
	 * rollover and move the start values of the new periods by the same amount.
	 * Meter readings keep the last measured value.
	 * @param {string} stateID - Source state ID
	 * @param {number} reading - First cumulative reading after the rollover
	 * @param {number} timestamp - Timestamp of that reading
	 */
	async splitReadingGap(stateID, reading, timestamp) {
		const activeState = this.activeStates[stateID];
		const gap = activeState.readingGap;
		activeState.readingGap = null;
		if (!gap) return;
		const oldPart = await this.roundDigits(calculation.getGapShareOfEndingDay(gap, reading, timestamp), stateID);
		if (!(typeof oldPart === 'number' && oldPart > 0)) return;

		const stateDetails = activeState.stateDetails;
		const calcValues = activeState.calcValues;
		this.log.info(`Reading gap of ${stateID} from ${new Date(gap.lastTs).toISOString()} to ${new Date(timestamp).toISOString()}: booking ${oldPart} of ${reading - gap.lastTotal} to ${gap.oldPeriods.date}`);

		// The new periods only count what was consumed after the boundary
		const startMemory = {};
		for (const period of ['day', 'week', 'month', 'quarter', 'year']) {
			if (!gap.changes[period]) continue;
			const field = `start_${period}`;
			startMemory[field] = this.getNumberOrDefault(calcValues[field], gap.lastTotal) + oldPart;
		}
		Object.assign(calcValues, startMemory);
		this.rememberSourceCustomUpdate(stateID, startMemory);
		await this.extendForeignObject(stateID, {common: {custom: {[this.namespace]: startMemory}}});

		if (stateDetails.consumption) {
			await this.addToEndedPeriodStates(stateID, stateDetails.headCategory, gap, oldPart, value => this.roundDigits(value, stateID));
		}
		if (stateDetails.costs) {
			const oldCost = oldPart * await this.getSourceUnitPriceForTimestamp(activeState, gap.oldDayEnd - 1);
			if (this.usesHistoricalCostCalculation(stateID) && activeState.dynamicCosts) {
				const lastReading = this.parsePriceValue(activeState.dynamicCosts.lastReading);
				if (lastReading !== null) {
					// The share is priced here, so the cost tracker only prices the new-day share;
					// periods that keep running across this boundary still contain it (#1299)
					activeState.dynamicCosts.lastReading = lastReading + oldPart;
					const totals = activeState.dynamicCosts.totals || (activeState.dynamicCosts.totals = {});
					const totalFields = {day: 'priceDay', week: 'priceWeek', month: 'priceMonth', quarter: 'priceQuarter', year: 'priceYear'};
					for (const [period, field] of Object.entries(totalFields)) {
						if (!gap.changes[period]) totals[field] = this.getNumberOrDefault(totals[field], 0) + oldCost;
					}
					await this.persistDynamicCostMemory(stateID, activeState.dynamicCosts);
				}
			}
			if (oldCost !== 0) {
				await this.addToEndedPeriodStates(stateID, stateDetails.financialCategory, gap, oldCost, value => this.roundCosts(value, stateID));
			}
		}
		await this.refreshStatisticsJson(stateID);
		await this.refreshBillingYear(stateID, new Date());
		await this.refreshForecast(stateID, new Date());
	}

	/**
	 * State IDs that hold values of the periods which ended at a rollover.
	 * @param {object} stateDetails - Active state details
	 * @param {string} root - consumed, delivered, costs or earnings
	 * @param {{changes: object, oldPeriods: {day: string, week: string, weekYear: number, month: string, quarter: number, year: number}}} gap - Reading gap memory
	 * @returns {string[]} Local state IDs
	 */
	getEndedPeriodStateIds(stateDetails, root, gap) {
		const {changes, oldPeriods} = gap;
		const device = stateDetails.deviceName;
		const current = `${device}.currentYear.${root}`;
		const ids = [];
		const previousStates = {day: '01_previousDay', week: '02_previousWeek', month: '03_previousMonth', quarter: '04_previousQuarter', year: '05_previousYear'};
		if (this.config.currentYearPrevious) {
			for (const [period, state] of Object.entries(previousStates)) {
				if (changes[period]) ids.push(`${current}.${state}`);
			}
		}
		if (this.config.currentYearDays) {
			if (!changes.week) ids.push(`${current}.currentWeek.${oldPeriods.day}`);
			else if (this.config.currentYearPrevious) ids.push(`${current}.previousWeek.${oldPeriods.day}`);
		}
		if (!changes.year) {
			if (changes.week && this.config.currentYearWeek && oldPeriods.weekYear === oldPeriods.year) ids.push(`${current}.weeks.${oldPeriods.week}`);
			if (changes.month && this.config.currentYearMonth) ids.push(`${current}.months.${oldPeriods.month}`);
			if (changes.quarter && this.config.currentYearQuarter) ids.push(`${current}.quarters.Q${oldPeriods.quarter}`);
		}
		if (changes.week && this.config.store_weeks) ids.push(`${device}.${oldPeriods.weekYear}.${root}.weeks.${oldPeriods.week}`);
		if (changes.month && this.config.store_months) ids.push(`${device}.${oldPeriods.year}.${root}.months.${oldPeriods.month}`);
		if (changes.quarter && this.config.store_quarters) ids.push(`${device}.${oldPeriods.year}.${root}.quarters.Q${oldPeriods.quarter}`);
		if (changes.year) ids.push(`${device}.${oldPeriods.year}.${root}Cumulative`);
		return ids;
	}

	/**
	 * Add an amount to all existing states of the periods which ended at a rollover.
	 * @param {string} stateID - Source state ID
	 * @param {string} root - consumed, delivered, costs or earnings
	 * @param {object} gap - Reading gap memory
	 * @param {number} amount - Amount to add
	 * @param {(value: number) => Promise<unknown>} round - Rounding for the category
	 */
	async addToEndedPeriodStates(stateID, root, gap, amount, round) {
		const stateDetails = this.activeStates[stateID].stateDetails;
		for (const id of this.getEndedPeriodStateIds(stateDetails, root, gap)) {
			const state = await this.getStateAsync(id);
			const value = state ? this.parsePriceValue(state.val) : null;
			if (value === null) continue;
			await this.setStateAsync(id, {val: Number(await round(value + amount)), ack: true, ts: gap.previousPeriodTimestamp});
		}
	}

	/**
	 * Recalculate visible current-period values immediately after a calendar reset.
	 * @param {string} stateID - Source state ID
	 * @param {number} reading - Current cumulative reading
	 * @param {Date} date - Reset date
	 */
	async writeCurrentPeriodValuesAfterReset(stateID, reading, date) {
		const activeState = this.activeStates[stateID];
		const stateDetails = activeState.stateDetails;
		const calcValues = activeState.calcValues;
		const consumed = {
			consumedDay: reading - this.getNumberOrDefault(calcValues.start_day, reading),
			consumedWeek: reading - this.getNumberOrDefault(calcValues.start_week, reading),
			consumedMonth: reading - this.getNumberOrDefault(calcValues.start_month, reading),
			consumedQuarter: reading - this.getNumberOrDefault(calcValues.start_quarter, reading),
			consumedYear: reading - this.getNumberOrDefault(calcValues.start_year, reading),
		};
		const calculationRounded = {
			consumedDay: await this.roundDigits(consumed.consumedDay, stateID),
			consumedWeek: await this.roundDigits(consumed.consumedWeek, stateID),
			consumedMonth: await this.roundDigits(consumed.consumedMonth, stateID),
			consumedQuarter: await this.roundDigits(consumed.consumedQuarter, stateID),
			consumedYear: await this.roundDigits(consumed.consumedYear, stateID),
		};
		if (stateDetails.consumption) await this.writeConsumptionStates(stateID, calculationRounded, date);

		if (stateDetails.costs) {
			let variableCosts;
			if (this.usesHistoricalCostCalculation(stateID)) {
				variableCosts = activeState.dynamicCosts ? activeState.dynamicCosts.totals : {};
			} else {
				const unitPrice = this.getSourceUnitPrice(activeState);
				variableCosts = {
					priceDay: unitPrice * consumed.consumedDay,
					priceWeek: unitPrice * consumed.consumedWeek,
					priceMonth: unitPrice * consumed.consumedMonth,
					priceQuarter: unitPrice * consumed.consumedQuarter,
					priceYear: unitPrice * consumed.consumedYear,
				};
			}
			Object.assign(calculationRounded, await this.addBasicPriceTotals(stateID, variableCosts, date));
			await this.writeFinancialStates(stateID, calculationRounded, date);
		}
		this.previousCalculationRounded[stateID] = calculationRounded;
	}

	/**
	 * Daily logic to store start values in memory and previous values at states
	 */
	async resetStartValues() {
		try {
			// The cron library does not await the callback, so it must never reject.
			this.resetDayJob = new schedule('0 0 * * *', async () => {
				try {
					await this.runPeriodRollovers('midnight scheduler');
				} catch (error) {
					this.errorHandling(`[resetStartValues]`, error);
					this.calcBlock = false; // Continue all calculations
				}
			});

			this.resetDayJob.start();

			// Recover a rollover the scheduler could have missed while the adapter kept
			// running, for example after a host suspend or a system time correction.
			this.periodCheckInterval = this.setInterval(async () => {
				try {
					await this.runPeriodRollovers('safety check');
					await this.checkSourceProblems();
				} catch (error) {
					this.errorHandling(`[periodCheck]`, error);
					this.calcBlock = false;
				}
			}, 3600000);

		} catch (error) {
			this.errorHandling(`[resetStartValues]`, error);
			this.calcBlock = false; // Continue all calculations
		}

	}

	/**
	 * Process the source values that arrived while a rollover blocked the calculations (#1270).
	 */
	async replayQueuedStateChanges() {
		try {
			// Values that arrive meanwhile are queued as well, so they keep their order
			while (this.queuedStateChanges.length) {
				const {id, state} = this.queuedStateChanges.shift();
				await this.onStateChange(id, state, true);
			}
		} finally {
			// A rollover that started meanwhile keeps the block and replays afterwards
			if (!this.rolloverRunning) {
				this.calcBlock = false;
				this.queueStateChanges = false;
				void this.replayPendingObjectChanges();
			}
		}
	}

	/**
	 * Process a calendar rollover for all active sources, from the scheduler,
	 * the safety check, the button state or a sendTo message.
	 * @param {string} trigger - What asked for the rollover, used for logging
	 * @param {string} [onlySource] - Only process this source; all active sources when omitted
	 * @returns {Promise<number>} Number of sources with a processed rollover
	 */
	async runPeriodRollovers(trigger, onlySource) {
		if (this.rolloverRunning) {
			this.log.debug(`[runPeriodRollovers] Rollover already running, ignoring ${trigger}`);
			return 0;
		}
		this.rolloverRunning = true;
		this.calcBlock = true;
		this.queueStateChanges = true;
		let recovered = 0;
		try {
			const date = new Date();
			await this.closePowerIntervals(date, onlySource);
			await this.refreshDates();
			await this.refreshScheduledPrices(date.getTime());
			for (const stateID in this.activeStates) {
				// The settings page recovers one source at a time (#1292)
				if (onlySource && stateID !== onlySource) continue;
				try {
					if (await this.processPeriodRollover(stateID, date)) recovered = recovered + 1;
				} catch (error) {
					this.errorHandling(`[runPeriodRollovers] ${stateID}`, error);
				}
			}
		} finally {
			this.rolloverRunning = false;
			if (this.calcBlockTimer) this.clearTimeout(this.calcBlockTimer);
			this.calcBlockTimer = this.setTimeout(() => {
				this.replayQueuedStateChanges().catch(error => this.errorHandling('[runPeriodRollovers] replay', error));
			}, 500);
		}

		if (recovered > 0) {
			this.log.info(`Processed calendar rollover for ${recovered} source(s), triggered by ${trigger}`);
		} else {
			this.log.debug(`[runPeriodRollovers] No rollover needed, triggered by ${trigger}`);
		}
		return recovered;
	}

	/**
	 * Before a day rollover, book the energy of the running interval of every power source (W)
	 * to the ending day: the last power value is integrated up to the boundary and calculated
	 * with the old period, so nothing is lost at midnight (#1254). The new period continues
	 * with the same power value from the boundary.
	 * Only intervals that started on the ending day are closed; longer gaps are not extrapolated.
	 * @param {Date} date - Current local date
	 * @param {string} [onlySource] - Only close the interval of this source
	 */
	async closePowerIntervals(date, onlySource) {
		const boundaryTimestamp = calculation.getPeriodBoundaryTimestamp(date);
		const closingTimestamp = boundaryTimestamp - 1;
		const previousDayStart = calculation.getPeriodBoundaryTimestamp(new Date(closingTimestamp));
		for (const stateID in this.activeStates) {
			if (onlySource && stateID !== onlySource) continue;
			try {
				const activeState = this.activeStates[stateID];
				if (!activeState || !activeState.calcValues || !activeState.stateDetails) continue;
				if (!this.isIntegratedSource(activeState.stateDetails)) continue;
				const calcValues = activeState.calcValues;
				if (calcValues.previousReadingWatt == null || calcValues.previousReadingWattTs == null) continue;
				const previousPower = Number(calcValues.previousReadingWatt);
				const previousTimestamp = Number(calcValues.previousReadingWattTs);
				if (!Number.isFinite(previousPower) || !Number.isFinite(previousTimestamp)) continue;
				// An interval closed at the previous boundary continues at previousDayStart - 1 (#1301)
				if (previousTimestamp >= closingTimestamp || previousTimestamp < previousDayStart - 1) continue;

				const previousPeriods = await this.loadPeriodMemory(stateID);
				if (!previousPeriods) continue;
				const changes = calculation.getPeriodChanges(previousPeriods, this.getPeriodSnapshot(date));
				// Only close when a day rollover follows and the in-memory dates still describe the ending day
				if (!changes.day || this.actualDate.date !== previousPeriods.date) continue;

				this.log.debug(`[closePowerIntervals] Booking ${previousPower} W from ${new Date(previousTimestamp).toISOString()} up to the period boundary for ${stateID}`);
				await this.calculationHandler(stateID, {
					val: previousPower,
					ack: true,
					ts: closingTimestamp,
					lc: closingTimestamp,
					from: `system.adapter.${this.namespace}`,
				}, new Date(closingTimestamp));
			} catch (error) {
				this.errorHandling(`[closePowerIntervals] ${stateID}`, error);
			}
		}
	}

	/**
	 * Switch the current price of static price definitions when a price entry with a
	 * "valid from" date in the past has become active since the last check.
	 * Costs already use the price history by timestamp; this keeps currentPrice in line.
	 * @param {number} timestamp - Current timestamp
	 */
	async refreshScheduledPrices(timestamp) {
		for (const priceDefinition in this.unitPriceDef.pricesConfig) {
			try {
				const priceConfig = this.unitPriceDef.pricesConfig[priceDefinition];
				if (!priceConfig || priceConfig.priceSource !== 'static' || priceConfig.basePrice === null) continue;
				const unitPrice = await this.getDynamicPriceForTimestamp(priceDefinition, timestamp, priceConfig.basePrice);
				if (unitPrice === null || unitPrice === priceConfig.uPpU) continue;
				const previousPrice = priceConfig.uPpU;
				await this.applyCurrentPrice(priceDefinition, unitPrice);
				this.log.info(`Unit price for ${priceDefinition} changed from ${previousPrice} to ${unitPrice} (valid from date reached)`);
			} catch (error) {
				this.errorHandling(`[refreshScheduledPrices] ${priceDefinition}`, error);
			}
		}
	}

	/**
	 * Create the button which runs a missed rollover without restarting the instance.
	 */
	async ensureRecoverPeriodsState() {
		await this.extendObjectAsync('info', {
			type: 'channel',
			common: {name: 'Information'},
			native: {},
		});
		await this.extendObjectAsync(recoverPeriodsState, {
			type: 'state',
			common: {
				name: 'Run missed period rollover',
				type: 'boolean',
				role: 'button',
				read: false,
				write: true,
				def: false,
			},
			native: {},
		});
		this.subscribeStates(recoverPeriodsState);
		// Problems of all sources for VIS, scripts and push messages (#1317)
		await this.extendObjectIfChanged('info.problems', {
			type: 'state',
			common: {name: 'Problems of the sources', type: 'string', role: 'json', read: true, write: false, def: '[]'},
			native: {},
		});
		await this.extendObjectIfChanged('info.problemCount', {
			type: 'state',
			common: {name: 'Number of problems', type: 'number', role: 'value', read: true, write: false, def: 0},
			native: {},
		});
	}

	/**
	 * Check all sources and write the problems to the info states (#1317).
	 */
	async checkSourceProblems() {
		try {
			const sources = await this.buildSourceSummaries();
			const {problems} = sourceOverview.buildProblems(sources, Date.now());
			await this.writeProblemStates(problems);
		} catch (error) {
			this.errorHandling('[checkSourceProblems]', error);
		}
	}

	/**
	 * Write info.problems and info.problemCount, and send an ioBroker notification for each
	 * error that was not there at the last check (#1317).
	 * @param {Array<{id: string, source: string, name: string, code: string, severity: string}>} problems - Result of buildProblems
	 */
	async writeProblemStates(problems) {
		const summary = sourceOverview.summarizeProblems(problems);
		if (!this.knownProblems) {
			const stored = await this.getStateAsync('info.problems');
			let previous = [];
			try {
				previous = stored && typeof stored.val === 'string' ? JSON.parse(stored.val) : [];
			} catch {
				previous = [];
			}
			this.knownProblems = new Set(Array.isArray(previous) ? previous.map(problem => problem && problem.id) : []);
		}
		const newErrors = sourceOverview.getNewErrors(summary, this.knownProblems);
		this.knownProblems = new Set(summary.map(problem => problem.id));
		await this.setStateChangedAsync('info.problems', {val: JSON.stringify(summary), ack: true});
		await this.setStateChangedAsync('info.problemCount', {val: summary.length, ack: true});
		if (newErrors.length && typeof this.registerNotification === 'function') {
			const message = newErrors.map(problem => `${problem.name}: ${problem.text}`).join('\n');
			await this.registerNotification('sourceanalytix', 'sourceProblem', message);
		}
	}

	/**
	 * Function to handle previousState values
	 * @param {string} currentState - RAW state ID currentValue
	 * @param {string} [previousState] - RAW state ID previousValue
	 * @param {number} [timestamp] - Timestamp of the completed period, defaults to now
	 */
	async setPreviousValues(currentState, previousState, timestamp) {
		// Only set previous state if option is chosen
		try {
			if (this.config.currentYearPrevious) {
				// Check if function input is correctly
				if (currentState && previousState) {
					// Get value of currentState
					const currentVal = await this.getStateAsync(currentState);
					if (currentVal) {
						// Set current value to previous state, stamped at the end of the
						// period it belongs to so history adapters plot it there
						await this.setStateAsync(previousState, {
							val: currentVal.val,
							ack: true,
							...(Number.isFinite(timestamp) ? {ts: timestamp} : {})
						});
					}
				} else {
					this.log.debug(`[setPreviousValues] invalid data for currentState  ${currentState} and/or previousState ${previousState} received`);
				}
			}
		} catch (e) {
			this.errorHandling(`[setPreviousValues]`, e);
		}

	}

	/**
	 * Function to handle state creation
	 * @param {string} stateID - RAW state ID of monitored state
	 * @param {string} stateRoot - Root folder location
	 * @param {string} name - Name of state (also used for state ID !
	 * @param {boolean} [atDeviceRoot] - store value at root instead of Year-Folder
	 * @param {boolean} [deleteState] - Set to true will delete the state
	 * @param {boolean} [isCurrent] - Store value in current Year
	 * @param {string} [forceUnit] - Force unit to be set on state
	 * @param {number} [yearRoot] - Year folder to use instead of the running calendar year
	 */
	async doLocalStateCreate(stateID, stateRoot, name, atDeviceRoot, deleteState, isCurrent, forceUnit, yearRoot) {
		this.log.debug(`[doLocalStateCreate] ${stateID} | root : ${stateRoot} | name : ${name}) | atDeviceRoot ${atDeviceRoot} | isCurrent : ${isCurrent}`);

		// Check if stateDetails are preset in memory, other wise abort
		if (this.activeStates[stateID] == null || this.activeStates[stateID].stateDetails == null) return;
		this.log.debug(`[doLocalStateCreate] stateDetails ${stateID} : ${JSON.stringify(this.activeStates[stateID].stateDetails)}`);

		try {
			const stateDetails = this.activeStates[stateID].stateDetails;
			const dateRoot = isCurrent ? `currentYear` : (yearRoot === undefined ? this.actualDate.year : yearRoot);
			let stateName = null;

			// Common object content
			const commonData = {
				name: name,
				type: 'number',
				role: 'value',
				read: true,
				write: false,
				unit: forceUnit ? forceUnit : stateDetails.useUnit,
				def: 0,
			};
			// Readable, translated names and matching roles for the period states (#1318)
			const unitDefinition = this.unitPriceDef && this.unitPriceDef.unitConfig ? this.unitPriceDef.unitConfig[stateDetails.useUnit] : undefined;
			const describe = category => ({
				...commonData,
				name: (isCurrent && stateNames.getPeriodStateName(category, stateRoot)) || name,
				role: stateNames.getStateRole(category, forceUnit ? undefined : unitDefinition && unitDefinition.category),
			});

			// Define if state should be created at root level
			if (atDeviceRoot) {
				stateName = `${stateDetails.deviceName}.${stateRoot}`;
				if (!deleteState){
					await this.localSetObject(stateName, commonData);
				} else {
					await this.localDeleteState(stateName);
				}

			} else {

				// Create consumption states
				if (!deleteState && stateDetails.consumption) {
					switch (stateDetails.headCategory) {

						case 'consumed':
							await this.localSetObject(`${stateDetails.deviceName}.${dateRoot}.consumed.${stateRoot}`, describe('consumed'));
							await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.delivered.${stateRoot}`);
							break;

						case 'delivered':
							await this.localSetObject(`${stateDetails.deviceName}.${dateRoot}.delivered.${stateRoot}`, describe('delivered'));
							await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.consumed.${stateRoot}`);
							break;

						default:

					}

				} else if (deleteState || !stateDetails.consumption) {

					// If state deletion chosen, clean everything up else define state name
					await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.consumed.${stateRoot}`);
					this.log.debug(`Try deleting state ${stateDetails.deviceName}.${dateRoot}.consumed.${stateRoot}`);
					await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.delivered.${stateRoot}`);
					this.log.debug(`Try deleting state ${stateDetails.deviceName}.${dateRoot}.delivered.${stateRoot}`);

				}

				// Create MeterReading states
				if (!deleteState && stateDetails.meter_values) {

					// Do not create StateRoot values
					if (!basicStates.includes(stateRoot)) {
						await this.localSetObject(`${stateDetails.deviceName}.${dateRoot}.meterReadings.${stateRoot}`, describe('meterReadings'));
					}

				} else if (deleteState || !stateDetails.meter_values) {

					// If state deletion chosen, clean everything up else define state name
					await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.meterReadings.${stateRoot}`);

				}

				// Create cost states
				if (!deleteState && stateDetails.costs) {

				    //Use cost unit as defined in admin settings (currency)
					commonData.unit = this.currency; // Switch Unit to money

					switch (stateDetails.financialCategory) {

						case 'costs':
							// await this.ChannelCreate(device, head_category, head_category);
							await this.localSetObject(`${stateDetails.deviceName}.${dateRoot}.costs.${stateRoot}`, describe('costs'));
							await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.earnings.${stateRoot}`);
							break;

						case 'earnings':
							// await this.ChannelCreate(device, head_category, head_category);
							await this.localSetObject(`${stateDetails.deviceName}.${dateRoot}.earnings.${stateRoot}`, describe('earnings'));
							await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.costs.${stateRoot}`);
							break;

						default:

					}

					} else if (deleteState || !stateDetails.costs) {

					// If state deletion chosen, clean everything up else define state name
					await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.costs.${stateRoot}`);
					this.log.debug(`Try deleting state ${stateDetails.deviceName}.${dateRoot}.costs.${stateRoot}`);
					await this.localDeleteState(`${stateDetails.deviceName}.${dateRoot}.earnings.${stateRoot}`);
					this.log.debug(`Try deleting state ${stateDetails.deviceName}.${dateRoot}.earnings.${stateRoot}`);
				}
			}

		} catch (error) {
			// Send code failure to sentry
			this.errorHandling(`[localStateCreate] ${stateID}`, error);
		}
	}

	/**
	 * Extend an own object only when the extension changes its content.
	 * Every object write is broadcast to all object subscribers (js-controller, admin, javascript),
	 * so re-initialising a source must not rewrite an unchanged output tree (#1233).
	 * @param {string} id - Object ID relative to this adapter instance
	 * @param {object} extension - Partial object as passed to extendObjectAsync
	 * @returns {Promise<boolean>} Whether the object was written
	 */
	async extendObjectIfChanged(id, extension) {
		const current = await this.getObjectAsync(id);
		if (current && containsExtension(current, extension)) return false;
		if (!current) {
			for (const parent of stateNames.getParentFolderIds(id)) {
				if (!await this.getObjectAsync(parent)) await this.createFolder(parent);
			}
		}
		await this.extendObjectAsync(id, extension);
		return true;
	}

	/**
	 * @param {string} id - Folder ID relative to this adapter instance
	 */
	async createFolder(id) {
		await this.extendObjectAsync(id, stateNames.getFolderObject(id));
	}

	/**
	 * Add missing folders above existing states, also in archived years, and remove folders
	 * that lost all their states (#1375).
	 */
	async repairFolders() {
		try {
			const prefix = `${this.namespace}.`;
			const result = await this.getObjectListAsync({startkey: prefix, endkey: `${prefix}\u9999`});
			const objects = ((result && result.rows) || []).map(row => ({
				id: row.id.slice(prefix.length),
				type: row.value ? row.value.type : undefined,
			}));
			const {missing, empty} = stateNames.compareFolders(objects);
			for (const id of missing) await this.createFolder(id);
			for (const id of empty) await this.delObjectAsync(id);
			if (missing.length) this.log.info(`Added ${missing.length} missing folders to the object tree`);
		} catch (error) {
			this.errorHandling('[repairFolders]', error);
		}
	}

	/**
	 * create/extend function for objects
	 * @param {string} stateName - RAW state ID of monitored state
	 * @param {object} commonData - common data content
	 */
	async localSetObject(stateName, commonData) {
		// Ensure name and unit changes are propagated
		await this.extendObjectIfChanged(stateName, {
			type: 'state',
			common: {
				name: commonData.name,
				unit: commonData.unit,
				type: 'number',
				role: commonData.role || 'value',
				read: true,
				write: false,
				def : 0
			},
			native: {},
		});
	}

	/**
	 * proper deletion of state and object
	 * @param {string} stateName - RAW state ID of monitored state
	 */
	async localDeleteState(stateName) {
		try {
			const obj = await this.getObjectAsync(stateName);
			if (obj) {
				await this.delObjectAsync(stateName);
			}
		} catch {
			// do nothing
		}
	}

	/**
	 *Logic to handle all calculations
	 *  @param {string} [stateID] - state id of source value
	 *  @param {object} [stateVal] - object with current value (val) and timestamp (ts)
	 *  @param {Date} [calculationDate] - Date of the period to calculate in, default now
	 */
	async calculationHandler(stateID, stateVal, calculationDate) {
		let activeState;
		try {
			this.log.debug(`[calculationHandler] Calculation for ${stateID} with values : ${JSON.stringify(stateVal)}`);
			activeState = stateID ? this.activeStates[stateID] : undefined;
			this.log.debug(`[calculationHandler] Configuration : ${JSON.stringify(activeState)}`);

			// Verify if received value is null or undefined
			if (!stateVal){
				this.log.error(`Input value for ${stateID} with ${JSON.stringify((stateVal))} is null or undefined, cannot continue calculation`);
				return;
			}

			// Verify if received value is null or undefined
			if (!stateID){
				// Cancel operation when function iis called with empty stateID
				return;
			}

			// Check if for some reason calculation handler ist called for an object not initialised
			if (!activeState){

				// The source was switched off while its value was on the way
				this.log.debug(`[calculationHandler] ${stateID} is not active any more, value ignored`);
				return;
			}

			const calcValues = activeState.calcValues;
			const stateDetails = activeState.stateDetails;
			const statePrices = activeState.prices;
			const currentCath = this.unitPriceDef.unitConfig[stateDetails.stateUnit].category;
			// Power and pulse rates are integrated over time, increments are added up: both keep their own total (#74, #479)
			const integrated = this.isIntegratedSource(stateDetails);
			const ownTotal = this.usesOwnTotal(stateDetails);
			const targetCath = this.unitPriceDef.unitConfig[stateDetails.useUnit].category;
			const date = calculationDate instanceof Date ? calculationDate : new Date();
			const readingTimestamp = this.getReadingTimestamp(stateDetails, stateVal);

			this.log.debug(`[calculationHandler] calcValues : ${JSON.stringify(calcValues)}`);
			this.log.debug(`[calculationHandler] stateDetails : ${JSON.stringify(stateDetails)}`);
			this.log.debug(`[calculationHandler] statePrices : ${JSON.stringify(statePrices)}`);
			this.log.debug(`[calculationHandler] currentCath : ${JSON.stringify(currentCath)}`);
			this.log.debug(`[calculationHandler] targetCath : ${JSON.stringify(targetCath)}`);

			let stateName = `${this.namespace}.${stateDetails.deviceName}`;

			// Define proper calculation value
			let reading;

			if (integrated) {
				// Integrate power (or a pulse rate) over the interval since the last value
				reading = await this.wattToWattHour(stateID, stateVal);
				if (reading === null || reading === undefined) return;
			} else {
				// Accept numeric strings like "12,5" or ".14" from the source state; a pulse may arrive as true (#479)
				const sourceValue = stateDetails.incrementValues && typeof stateVal.val === 'boolean'
					? Number(stateVal.val)
					: this.parsePriceValue(stateVal.val);
				if (sourceValue === null) {
					this.log.warn(`Value ${JSON.stringify(stateVal.val)} of ${stateID} is not a number, reading ignored`);
					return;
				}
				if (stateDetails.incrementValues) {
					// Every update adds its value, also an unchanged one, so compare the update time (ts), not
					// the last change (lc); the same update must not be counted twice (#479)
					const updateTimestamp = this.getTimestampOrNow(stateVal.ts);
					if (updateTimestamp === activeState.lastIncrementTs) return;
					if (sourceValue < 0) {
						this.log.debug(`[calculationHandler] Ignoring negative increment ${sourceValue} of ${stateID}`);
						return;
					}
					activeState.lastIncrementTs = updateTimestamp;
				}
				reading = calculation.convertUnitValue(
					sourceValue,
					this.unitPriceDef.unitConfig[stateDetails.stateUnit],
					this.unitPriceDef.unitConfig[stateDetails.useUnit],
					stateDetails.pulsesPerUnit,
					stateDetails.energyPerUnit,
				);
			}

			this.log.debug(`[calculationHandler] value : ${JSON.stringify(reading)}`);
			if (reading === null || reading === undefined) {
				this.log.error(`[calculationHandler] reading incorrect after conversion contact DEV and provide these info | Reading : ${JSON.stringify(reading)} | start reading ${JSON.stringify(stateVal)} | stateDetails ${JSON.stringify(stateDetails)}`);
				return;
			}

			const currentExponent = this.unitPriceDef.unitConfig[stateDetails.stateUnit].exponent;
			const targetExponent = this.unitPriceDef.unitConfig[stateDetails.useUnit].exponent;
			this.log.debug(`[calculationHandler] Reading value ${reading} before exponent multiplier | currentExponent : ${JSON.stringify(currentExponent)} | targetExponent : ${JSON.stringify(targetExponent)}`);
			if (!Number.isFinite(reading)) {
				this.log.error(`Input value for ${stateID}, type = ${typeof reading} but should be a number, cannot handle calculation`);
				return;
			}

			if (integrated) {
				// Add the integrated energy (or pulses converted with the pulse factor) to the stored total
				const integratedValue = calculation.convertIntegratedValue(
					reading,
					this.unitPriceDef.unitConfig[stateDetails.stateUnit],
					this.unitPriceDef.unitConfig[stateDetails.useUnit],
					stateDetails.pulsesPerUnit,
				);
				reading = integratedValue === null ? NaN : integratedValue + calcValues.cumulativeValue;
			} else if (stateDetails.incrementValues) {
				// The value is an increment, not a meter reading (#479)
				reading = reading + this.getNumberOrDefault(calcValues.cumulativeValue, 0);
			}

			if (!Number.isFinite(reading)) {
				this.log.error(`[calculationHandler] reading incorrect after Exponent conversion contact DEV and provide these info | Reading : ${JSON.stringify(reading)} | start reading ${JSON.stringify(stateVal)} | currentExponent ${currentExponent} | targetExponent ${targetExponent} | stateDetails ${stateDetails}`);
				return;
			}

			this.log.debug(`[calculationHandler] reading value ${reading} after exponent multiplier : ${JSON.stringify(targetExponent)}`);

			if (!ownTotal) {
				if (activeState.pendingMeterSwap) {
					// After "meter swapped" the device may still report the old meter until it is replaced
					if (sourceActions.isOldMeterReading(reading, activeState.pendingMeterSwap)) {
						this.log.debug(`[calculationHandler] Ignoring reading ${reading} of ${stateID}: still from the old meter`);
						return;
					}
					this.log.info(`First reading ${reading} of the new meter received for ${stateID}`);
					activeState.pendingMeterSwap = null;
					await this.persistSourceMemory(stateID, {pendingMeterSwap: null});
				}
				if (activeState.realignDeviceOffset) {
					activeState.realignDeviceOffset = false;
					const knownTotal = this.getNumberOrDefault(calcValues.cumulativeValue, 0);
					const realignedOffset = knownTotal - reading;
					this.log.warn(`Realigned valueAtDeviceReset of ${stateID} from ${calcValues.valueAtDeviceReset} to ${realignedOffset}: device value ${reading}, total continues from ${knownTotal}`);
					calcValues.valueAtDeviceReset = realignedOffset;
					activeState.pendingDeviceReset = null;
					const realignMemory = {valueAtDeviceReset: realignedOffset};
					this.rememberSourceCustomUpdate(stateID, realignMemory);
					await this.extendForeignObject(stateID, {common: {custom: {[this.namespace]: realignMemory}}});
				}
				if (calcValues.valueAtDeviceReset == null) {
					this.log.info(`Initiating ${stateID} for the first time in SourceAnalytix`);
					calcValues.valueAtDeviceReset = 0;
				} else {
					let rolledBack = false;
					if (activeState.confirmedDeviceReset && stateDetails.deviceResetLogicEnabled) {
						const rollback = calculation.checkConfirmedResetRollback(
							reading,
							activeState.confirmedDeviceReset,
							this.getNumberOrDefault(stateDetails.threshold, 0),
						);
						activeState.confirmedDeviceReset = rollback.confirmedReset;
						if (rollback.action === 'rollback' && rollback.resetOffset !== null) {
							const previousTotal = this.getNumberOrDefault(calcValues.cumulativeValue, reading + rollback.resetOffset);
							this.log.warn(`Rolled back the device reset of ${stateID}: raw reading ${reading} returned to the level before the reset, restoring offset ${rollback.resetOffset} instead of ${calcValues.valueAtDeviceReset}`);
							calcValues.valueAtDeviceReset = rollback.resetOffset;
							activeState.pendingDeviceReset = null;
							const rollbackMemory = {valueAtDeviceReset: rollback.resetOffset};
							this.rememberSourceCustomUpdate(stateID, rollbackMemory);
							await this.extendForeignObject(stateID, {common: {custom: {[this.namespace]: rollbackMemory}}});
							// Never lower the total: consumption counted since the reset stays counted
							reading = Math.max(reading + rollback.resetOffset, previousTotal);
							rolledBack = true;
						}
					}
					if (!rolledBack) {
						// Reset candidates are intentionally transient; losing one only postpones confirmation until another reading.
						const resolvedReading = calculation.resolveCumulativeReading(
							reading,
							this.getNumberOrDefault(calcValues.valueAtDeviceReset, 0),
							this.getNumberOrDefault(calcValues.cumulativeValue, reading),
							stateDetails.deviceResetLogicEnabled,
							this.getNumberOrDefault(stateDetails.threshold, 0),
							activeState.pendingDeviceReset,
						);
						if (resolvedReading.type === 'invalid') {
							this.log.warn(`[calculationHandler] Ignoring non-finite cumulative reading for ${stateID}`);
							return;
						}
						const rejectedReset = activeState.pendingDeviceReset;
						activeState.pendingDeviceReset = resolvedReading.pendingReset;
						if (resolvedReading.type === 'resetPending') {
							this.log.info(`[calculationHandler] Waiting for another reading before confirming a possible device reset for ${stateID}`);
							return;
						}
						if (resolvedReading.type === 'resetRejected') {
							// A genuine reset whose next reading already exceeds half the previous value is indistinguishable from a glitch
							this.log.warn(`[calculationHandler] Rejected a possible device reset for ${stateID}: raw reading ${reading} is closer to the previous ${rejectedReset && rejectedReset.previousRawReading} than to the low reading ${rejectedReset && rejectedReset.rawReading}. If the device was really reset, consumption since the reset was not counted`);
						}
						if (resolvedReading.type === 'jitter') {
							this.log.debug(`[calculationHandler] Ignoring cumulative reading jitter of ${resolvedReading.decrease} for ${stateID}`);
							return;
						}
						if (resolvedReading.type === 'reset') {
							const previousOffset = this.getNumberOrDefault(calcValues.valueAtDeviceReset, 0);
							this.log.warn(`Device reset detected for ${stateID}; preserving cumulative value ${resolvedReading.reading} with new offset ${resolvedReading.resetOffset}`);
							calcValues.valueAtDeviceReset = resolvedReading.resetOffset;
							const resetMemory = {valueAtDeviceReset: resolvedReading.resetOffset};
							this.rememberSourceCustomUpdate(stateID, resetMemory);
							await this.extendForeignObject(stateID, {common: {custom: {[this.namespace]: resetMemory}}});
							// Remember the reset so it can be rolled back if the previous level returns (#1258)
							activeState.confirmedDeviceReset = rejectedReset ? {
								rawReading: rejectedReset.rawReading,
								previousRawReading: rejectedReset.previousRawReading,
								previousOffset: previousOffset,
								lastRawReading: reading,
							} : null;
						} else if (resolvedReading.type === 'decrease') {
							// Shown as a problem on the settings page (#1269)
							activeState.decreasesWhileResetOff = (activeState.decreasesWhileResetOff || 0) + 1;
							this.log.debug(`Cumulative reading for ${stateID} decreased while reset detection is disabled`);
						}
						reading = resolvedReading.reading;
					}
				}
			}

			if (activeState.firstActivation) {
				const initializedStarts = calculation.initializePeriodStartValues(calcValues, reading, true);
				Object.assign(calcValues, initializedStarts);
				activeState.firstActivation = false;
				const startMemory = {
					...initializedStarts,
					valueAtDeviceReset: calcValues.valueAtDeviceReset,
				};
				this.rememberSourceCustomUpdate(stateID, startMemory);
				await this.extendForeignObject(stateID, {common: {custom: {[this.namespace]: startMemory}}});
				this.log.info(`Initialized empty period start values for ${stateID} from current reading ${reading}`);
			} else {
				// Sources with their own total and emptied start fields: count from now on instead of
				// showing 0 until the next rollover of that period (#1302)
				const missingStarts = calculation.getMissingPeriodStartValues(calcValues, reading);
				if (Object.keys(missingStarts).length) {
					Object.assign(calcValues, missingStarts);
					this.rememberSourceCustomUpdate(stateID, missingStarts);
					await this.extendForeignObject(stateID, {common: {custom: {[this.namespace]: missingStarts}}});
					this.log.info(`Initialized missing period start values ${Object.keys(missingStarts).join(', ')} for ${stateID} from current reading ${reading}`);
				}
			}

			if (!ownTotal) {
				if (activeState.readingGap) await this.splitReadingGap(stateID, reading, readingTimestamp);
				activeState.lastReadingTs = readingTimestamp;
			}

			this.log.debug(`[calculationHandler] ${stateID} set cumulated value ${reading}`);
			// Update current value to memory
			activeState.calcValues.cumulativeValue = reading;
			this.log.debug(`[calculationHandler] ActiveStatesArray ${JSON.stringify(activeState)})`);

			// Write current reading at device root
			await this.setStateChangedAsync(`${stateDetails.deviceName}.cumulativeReading`, {
				val: reading,
				ack: true
			});
			this.recordStatisticsValue(stateID, 'cumulativeReading', reading);

			// Write current reading at year statistics
			if (this.config.store_weeks || this.config.store_months || 	this.config.store_quarters){
				await this.setStateChangedAsync(`${stateDetails.deviceName}.${this.actualDate.year}.readingCumulative`, {
					val: reading,
					ack: true
				});
			}

			//TODO 0.5; implement counters
			// 	// Handle impulse counters
			// 	if (obj_custom.state_type == 'impulse'){

			// 		// cancel calculation in case of impulse counter
			// 		return;

			// 	}

			const parsedUnitPrice = this.parsePriceValue(statePrices.unitPrice);
			const unitPrice = this.getSourceUnitPrice(activeState);
			if (stateDetails.costs && parsedUnitPrice === null) {
				this.log.warn(`[calculationHandler] Unit price ${JSON.stringify(statePrices.unitPrice)} for ${stateID} is not numeric, using 0 to avoid invalid cost calculations`);
			}

			this.log.debug(`[calculationHandler] PreviousCalculationRounded for ${stateID} : ${JSON.stringify(this.previousCalculationRounded[stateID])}`);

			// Store meter values
			if (stateDetails.meter_values === true) {
				// Always write generic meterReadings for current year
				stateName = `${this.namespace}.${stateDetails.deviceName}.currentYear.meterReadings`;
				const readingRounded = await this.roundDigits(reading, stateID);

				// Store meter reading to related period (0 is a valid reading)
				if (typeof readingRounded === 'number' && Number.isFinite(readingRounded)) {
					if (this.config.currentYearDays) {
						await this.setStateChangedAsync(`${stateName}.currentWeek.${weekdays[date.getDay()]}`, {
							val: readingRounded,
							ack: true
						});
						this.recordStatisticsValue(stateID, `currentYear.meterReadings.currentWeek.${weekdays[date.getDay()]}`, readingRounded);
					}
					if (this.config.currentYearWeek && this.isWeekInCurrentYear()) {
						await this.setStateChangedAsync(`${stateName}.weeks.${this.actualDate.week}`, {
							val: readingRounded,
							ack: true
						});
						this.recordStatisticsValue(stateID, `currentYear.meterReadings.weeks.${this.actualDate.week}`, readingRounded);
					}
					if (this.config.currentYearMonth) {
						await this.setStateChangedAsync(`${stateName}.months.${this.actualDate.month}`, {
							val: readingRounded,
							ack: true
						});
						this.recordStatisticsValue(stateID, `currentYear.meterReadings.months.${this.actualDate.month}`, readingRounded);
					}
					if (this.config.currentYearQuarter) {
						await this.setStateChangedAsync(`${stateName}.quarters.Q${this.actualDate.quarter}`, {
							val: readingRounded,
							ack: true
						});
						this.recordStatisticsValue(stateID, `currentYear.meterReadings.quarters.Q${this.actualDate.quarter}`, readingRounded);
					}
					stateName = `${`${this.namespace}.${stateDetails.deviceName}`}.${this.actualDate.year}.meterReadings`;
					if (this.config.store_weeks) await this.setStateChangedAsync(`${this.getWeekArchiveRoot(stateDetails.deviceName, 'meterReadings')}.weeks.${this.actualDate.week}`, {
						val: readingRounded,
						ack: true
					});
					// Month
					if (this.config.store_months) await this.setStateChangedAsync(`${stateName}.months.${this.actualDate.month}`, {
						val: readingRounded,
						ack: true
					});
					// Quarter
					if (this.config.store_quarters) await this.setStateChangedAsync(`${stateName}.quarters.Q${this.actualDate.quarter}`, {
						val: readingRounded,
						ack: true
					});
				}
			}

			// Handle calculations
			const startValues = {
				day: this.getNumberOrDefault(calcValues.start_day, reading),
				week: this.getNumberOrDefault(calcValues.start_week, reading),
				month: this.getNumberOrDefault(calcValues.start_month, reading),
				quarter: this.getNumberOrDefault(calcValues.start_quarter, reading),
				year: this.getNumberOrDefault(calcValues.start_year, reading),
			};
			const calculations = {
				consumedDay: (reading - startValues.day),
				consumedWeek: (reading - startValues.week),
				consumedMonth: (reading - startValues.month),
				consumedQuarter: (reading - startValues.quarter),
				consumedYear: (reading - startValues.year),
				priceDay: unitPrice * (reading - startValues.day),
				priceWeek: unitPrice * (reading - startValues.week),
				priceMonth: unitPrice * (reading - startValues.month),
				priceQuarter: unitPrice * (reading - startValues.quarter),
				priceYear: unitPrice * (reading - startValues.year),
			};

			this.log.debug(`[calculationHandler] Result of calculation: ${JSON.stringify(calculations)}`);

			// Handle rounding of values
			const calculationRounded = {
				consumedDay: await this.roundDigits(calculations.consumedDay, stateID),
				consumedWeek: await this.roundDigits(calculations.consumedWeek, stateID),
				consumedMonth: await this.roundDigits(calculations.consumedMonth, stateID),
				consumedQuarter: await this.roundDigits(calculations.consumedQuarter, stateID),
				consumedYear: await this.roundDigits(calculations.consumedYear, stateID),
			};

			let variableCosts = {
				priceDay: calculations.priceDay,
				priceWeek: calculations.priceWeek,
				priceMonth: calculations.priceMonth,
				priceQuarter: calculations.priceQuarter,
				priceYear: calculations.priceYear,
			};
			if (this.usesHistoricalCostCalculation(stateID)) {
				const dynamicCalculationRounded = await this.calculateDynamicCostsForState(stateID, reading, readingTimestamp);
				if (dynamicCalculationRounded && activeState.dynamicCosts) {
					variableCosts = activeState.dynamicCosts.totals;
				}
			}
			if (stateDetails.costs) Object.assign(calculationRounded, await this.addBasicPriceTotals(stateID, variableCosts, date));

			this.log.debug(`[calculationHandler] Result of rounding: ${JSON.stringify(calculations)}`);

			if (stateDetails.consumption) await this.writeConsumptionStates(stateID, calculationRounded, date);

			// Store prices
			if (stateDetails.costs) {
				await this.writeFinancialStates(stateID, calculationRounded, date);

			}

			// Store results of current calculation to memory
			this.previousCalculationRounded[stateID] = calculationRounded;

			this.log.debug(`[calculationHandler] Meter Calculation executed consumed data for ${stateID} : ${JSON.stringify(calculationRounded)}`);


		} catch (error) {
			this.errorHandling(`[calculationHandler] ${stateID}`, error, `config ${JSON.stringify(activeState)}`);
		}

	}

	/**
	 * Decimals to apply for a source. Active sources always contain an explicit setting.
	 * @param {string | undefined} stateID - Source state ID
	 * @param {'quantity' | 'costs'} kind - Type of value to round
	 * @returns {number} Decimals to apply, or -1 to keep the exact value
	 */
	getDecimals(stateID, kind) {
		const globalSetting = kind === 'costs' ? this.config.decimalsCosts : this.config.decimalsQuantity;
		const globalDecimals = calculation.normalizeDecimals(globalSetting, kind === 'costs' ? 2 : 3);
		const stateDetails = stateID && this.activeStates[stateID] ? this.activeStates[stateID].stateDetails : null;
		if (!stateDetails) return globalDecimals;
		const sourceSetting = kind === 'costs' ? stateDetails.decimalsCosts : stateDetails.decimalsQuantity;
		return calculation.normalizeDecimals(sourceSetting, kind === 'costs' ? 2 : 3);
	}

	/**
	 * @param {number} [value] - Consumption or meter value to round
	 * @param {string} [stateID] - Source state ID for its individual decimals setting
	 */
	async roundDigits(value, stateID) {
		try {
			const rounded = calculation.roundValue(value, this.getDecimals(stateID, 'quantity'));
			if (rounded === null) {
				this.log.debug(`roundDigits received non-numeric value ${JSON.stringify(value)}, returning it unchanged`);
				return value;
			}
			this.log.debug(`roundDigits with ${value} rounded ${rounded}`);
			return rounded;
		} catch (error) {
			this.errorHandling(`[roundDigits] ${value}`, error);
			return value;
		}
	}

	/**
	 * @param {number} [value] - Cost value to round
	 * @param {string} [stateID] - Source state ID for its individual decimals setting
	 */
	async roundCosts(value, stateID) {
		try {
			const rounded = calculation.roundValue(value, this.getDecimals(stateID, 'costs'));
			if (rounded === null) {
				this.log.warn(`roundCosts received non-numeric value ${JSON.stringify(value)}, returning 0`);
				return 0;
			}
			this.log.debug(`roundCosts with ${value} rounded ${rounded}`);
			return rounded;
		} catch (error) {
			this.errorHandling(`[roundCosts] ${value}`, error);
			return 0;
		}
	}

	/**
	 * @param {string} stateID - ID of the source state
	 * @param {ioBroker.State} value - Current power value and timestamp
	 */
	async wattToWattHour(stateID, value) {
		try {

			const calcValues = this.activeStates[stateID].calcValues;
			const stateDetails = this.activeStates[stateID].stateDetails;

			this.log.debug(`[wattToWattHour] Watt to kWh, current reading : ${value.val} previousReading : ${JSON.stringify(calcValues)}`);

			// Prepare needed data to handle calculations
			// Accept numeric strings like "1,5" like meter readings (#1255)
			const rawReadingWatt = this.parsePriceValue(value.val);
			if (rawReadingWatt === null) {
				this.log.warn(`Value ${JSON.stringify(value.val)} of ${stateID} is not a number, reading ignored`);
				return null;
			}
			const currentReadingWatt = calculation.normalizePowerReading(rawReadingWatt, stateDetails.ignoreNegativeValues);
			if (currentReadingWatt !== rawReadingWatt) {
				this.log.debug(`[wattToWattHour] ${stateID} negative power reading ${rawReadingWatt} treated as 0 W`);
			}
			const readingData = {
				previousReadingWatt: Number(calcValues.previousReadingWatt),
				previousReadingWattTs: Number(calcValues.previousReadingWattTs),
				currentReadingWatt: currentReadingWatt,
				currentReadingWattTs: Number(value.ts),
			};

			// Prepare function return
			let calckWh;

			const hasPreviousReading = calcValues.previousReadingWatt !== null
				&& calcValues.previousReadingWatt !== undefined
				&& calcValues.previousReadingWattTs !== null
				&& calcValues.previousReadingWattTs !== undefined;

			if (hasPreviousReading) {

				// Calculation logic W to kWh
				const gapExceeded = calculation.isPowerGapExceeded(
					readingData.previousReadingWattTs,
					readingData.currentReadingWattTs,
					stateDetails.maxPowerGap,
				);
				if (gapExceeded) {
					const gapMinutes = Math.round((readingData.currentReadingWattTs - readingData.previousReadingWattTs) / 60000);
					this.log.info(`No new power value from ${stateID} for ${gapMinutes} min, longer than the maximum gap of ${stateDetails.maxPowerGap} min; this interval is not counted`);
				}
				calckWh = gapExceeded ? 0 : calculation.calculatePowerEnergy(
					readingData.previousReadingWatt,
					readingData.currentReadingWatt,
					readingData.previousReadingWattTs,
					readingData.currentReadingWattTs,
					stateDetails.averagePowerValues,
				);
				if (calckWh === null) {
					this.log.warn(`[wattToWattHour] Invalid power reading interval for ${stateID}, using current reading as new baseline`);
					calckWh = 0;
				}
				this.log.debug(`[wattToWattHour] ${stateID} result of watt to kWh calculation : ${calckWh}`);

				// Update timestamp current reading to memory
				this.activeStates[stateID]['calcValues'].previousReadingWatt = readingData.currentReadingWatt;
				this.activeStates[stateID]['calcValues'].previousReadingWattTs = readingData.currentReadingWattTs;

			} else {

				this.log.debug(`[wattToWattHour] No previous reading available, store current to memory`);

				// Update timestamp current reading to memory
				this.activeStates[stateID]['calcValues'].previousReadingWatt = readingData.currentReadingWatt;
				this.activeStates[stateID]['calcValues'].previousReadingWattTs = readingData.currentReadingWattTs;
				calckWh = 0; // return 0 kWh consumption as measurement

			}

			this.log.debug(`[wattToWattHour] ${stateID} Watt to kWh outcome : ${JSON.stringify(this.activeStates[stateID].calcValues)}`);
			return calckWh;
		} catch (error) {
			this.errorHandling(`[wattToWattHour] ${stateID}`, error);
		}
	}

	/**
	 * @param {string} stateID - ID of the source state
	 * @param {string} deviceName - Name of the device
	 */
	async getCumulatedValue(stateID, deviceName) {
		this.log.debug(`[getCumulatedValue] ${stateID }`);
		let valueSource; // For debugging purpose
		let currentCumulated; // Cumulated value

		// Check if previous reading exist in state
		currentCumulated = await this.getStateAsync(`${deviceName}.cumulativeReading`);
		// Check if value exist in cumulativeReading state (Version >= 0.4.8-alpha5)
		if (!currentCumulated || currentCumulated.val === 0) {

			// If values does not exist or is 0, check Current_Reading (pre 0.4.8-alpha 5!)
			currentCumulated = await this.getStateAsync(`${deviceName}.Current_Reading`);
			if (!currentCumulated || currentCumulated.val === 0) {
				currentCumulated = await this.getStateAsync(`${deviceName}.Meter_Readings.Current_Reading`);
				// If values does not exist or is 0, check Current_Reading (pre 0.4.0)
				if (!currentCumulated || currentCumulated.val === 0) {
					valueSource = 'Fresh installation';
					currentCumulated = 0;

				} else {
					valueSource = 'Version < 4';
					currentCumulated = currentCumulated.val;
				}
			} else {
				valueSource = 'Version <= 0.4.8-alpha7';
				currentCumulated = currentCumulated.val;
			}

		} else {
			// Cumulative present and not 0, process normally
			currentCumulated = currentCumulated.val;
			valueSource = 'Version >= 0.4.8-alpha7';
		}
		this.log.debug(`[getCumulatedValue] By using ${valueSource} :${currentCumulated}`);
		return currentCumulated;
	}

	/**
	 * Load current dates (year, week, month, quarter, day)
	 */
	async refreshDates() {
	    // Get current date
		const today = new Date(); // Get current date in Unix time format
		// Store current used dates to memory
		const previousDates = {
			date: this.actualDate.date,
			day: this.actualDate.day,
			week: this.actualDate.week,
			weekYear: this.actualDate.weekYear,
			month: this.actualDate.month,
			quarter: this.actualDate.quarter,
			year: this.actualDate.year
		};

		// Write current dates to memory
		Object.assign(this.actualDate, this.getPeriodSnapshot(today));

		return previousDates;
	}

	/**
	 * Whether the running ISO week belongs to the running calendar year. At the turn of the
	 * year (29–31 December or 1–3 January) it can belong to the neighbouring year; the
	 * currentYear folder then does not show it, so week 01 of January is not overwritten.
	 * @returns {boolean} True if week and calendar year match
	 */
	isWeekInCurrentYear() {
		return this.actualDate.weekYear === undefined || this.actualDate.weekYear === this.actualDate.year;
	}

	/**
	 * Folder of the weekly archive for the running week, in the ISO week-numbering year.
	 * @param {string} deviceName - Output device of the source
	 * @param {string} category - consumed, delivered, costs, earnings or meterReadings
	 * @returns {string} Full state ID prefix without ".weeks.<week>"
	 */
	getWeekArchiveRoot(deviceName, category) {
		const weekYear = this.actualDate.weekYear === undefined ? this.actualDate.year : this.actualDate.weekYear;
		return `${this.namespace}.${deviceName}.${weekYear}.${category}`;
	}

	/**
	 * @param {string} codePart - Message prefix
	 * @param {unknown} error - Error to report
	 * @param {string} [logDetails] - Details for the ioBroker log only, never sent to Sentry
	 */
	errorHandling(codePart, error, logDetails) {
		const errorMessage = error instanceof Error ? error.message : String(error);
		const errorStack = error instanceof Error ? error.stack : undefined;
		const msg = `[${codePart}] error: ${errorMessage}, stack: ${errorStack || 'not available'}${logDetails ? `, ${logDetails}` : ''}`;
		// Always make the error visible in the ioBroker log, Sentry is only an additional channel.
		const connectionLost = isConnectionError(errorMessage);
		if (connectionLost && this.unloading) {
			// Writes that are still running when the adapter stops hit the closed database
			this.log.debug(msg);
			return;
		}
		this.log.error(msg);
		// A lost ioBroker database is no error of the adapter and only fills Sentry
		if (disableSentry || connectionLost) return;
		try {
			if (this.supportsFeature && this.supportsFeature('PLUGINS')) {
				const sentryInstance = this.getPluginInstance('sentry');
				if (sentryInstance) {
					sentryInstance.getSentryObject().captureException(this.getSentryMessage(codePart, errorMessage, errorStack));
					this.log.info('Error sent to Sentry, thank you for collaborating!');
				}
			}
		} catch (sentryError) {
			this.log.debug(`[errorHandling] Could not send error to Sentry: ${sentryError instanceof Error ? sentryError.message : String(sentryError)}`);
		}
	}

	/**
	 * Error text for Sentry: only the function name of the message prefix, and the IDs of the sources
	 * and their output folders are masked, so no names of the user's installation leave it.
	 * @param {string} codePart - Message prefix, such as "[initialize] meter.0.power"
	 * @param {string} errorMessage - Error message
	 * @param {string | undefined} errorStack - Error stack
	 * @returns {string} Text to send
	 */
	getSentryMessage(codePart, errorMessage, errorStack) {
		const functionName = /^\[[^\]]+\]/.exec(codePart);
		const ids = Object.entries(this.activeStates || {}).flatMap(([stateID, activeState]) =>
			[stateID, activeState && activeState.stateDetails ? activeState.stateDetails.deviceName : '']);
		// The prefix can name a source that is not active (yet)
		ids.push(...codePart.replace(/^\[[^\]]+\]/, '').split(/\s+/).filter(part => part.includes('.')));
		// Longest first, so an ID that contains a shorter one is masked completely
		let message = errorMessage;
		for (const id of ids.filter(entry => entry && entry.length > 2).sort((a, b) => b.length - a.length)) {
			message = message.split(id).join('<id>');
		}
		// The stack repeats the message, so only its code lines are sent
		const codeLines = (errorStack || '').split('\n').filter(line => /^\s+at /.test(line)).join('\n');
		return `${functionName ? functionName[0] : '[unknown]'} error: ${message}, stack: ${codeLines || 'not available'}`;
	}

	/**
	 * Persist calculation memory in the SourceAnalytix settings of the source without rebuilding it.
	 * @param {string} stateID - Source state ID
	 * @param {object} updates - Custom settings to write
	 */
	async persistSourceMemory(stateID, updates) {
		// Remember before writing: the resulting objectChange may arrive before the write resolves
		this.rememberSourceCustomUpdate(stateID, updates);
		await this.extendForeignObject(stateID, {common: {custom: {[this.namespace]: updates}}});
	}

	/**
	 * Current device value of a cumulative source in the calculation unit, without offset.
	 * @param {string} stateID - Source state ID
	 * @returns {Promise<number | null>} Device value, or null if unknown or a power source
	 */
	async getDeviceReadingInCalculationUnit(stateID) {
		const activeState = this.activeStates[stateID];
		if (!activeState || this.usesOwnTotal(activeState.stateDetails)) return null;
		const state = await this.getForeignStateAsync(stateID);
		const value = state ? this.parsePriceValue(state.val) : null;
		if (value === null) return null;
		const converted = calculation.convertUnitValue(
			value,
			this.unitPriceDef.unitConfig[activeState.stateDetails.stateUnit],
			this.unitPriceDef.unitConfig[activeState.stateDetails.useUnit],
			activeState.stateDetails.pulsesPerUnit,
			activeState.stateDetails.energyPerUnit,
		);
		return Number.isFinite(converted) ? converted : null;
	}

	/**
	 * Parse a number entered in the settings page (comma or dot).
	 * @param {unknown} value - Value from the message
	 * @returns {number | null} Number, or null if not numeric
	 */
	parseActionNumber(value) {
		if (typeof value !== 'number' && typeof value !== 'string') return null;
		return this.parsePriceValue(value);
	}

	/**
	 * Look up an active source for an instant action.
	 * @param {unknown} source - Source state ID from the message
	 * @returns {{stateID: string} | {error: string, message: string}} Source or error
	 */
	resolveActionSource(source) {
		if (typeof source !== 'string' || !source) return {error: 'missingSource', message: 'No source given'};
		const activeState = this.activeStates[source];
		if (!activeState || !activeState.stateDetails || !activeState.calcValues) {
			return {error: 'sourceNotActive', message: `${source} is not an active SourceAnalytix source`};
		}
		return {stateID: source};
	}

	/**
	 * Action "Align meter reading" (#640): set the total to the value shown by the meter.
	 * The offset follows, and the start values move with the total so the consumption of
	 * the running periods and the closed periods stay unchanged.
	 * @param {string} stateID - Source state ID
	 * @param {unknown} value - Meter reading in the calculation unit
	 * @param {boolean} dryRun - Only return the preview
	 * @returns {Promise<object>} Result for the message callback
	 */
	async alignMeterReading(stateID, value, dryRun) {
		const activeState = this.activeStates[stateID];
		const calcValues = activeState.calcValues;
		const isPower = this.usesOwnTotal(activeState.stateDetails);
		const plan = sourceActions.planAlignMeterReading({
			target: this.parseActionNumber(value),
			cumulative: this.getNumberOrDefault(calcValues.cumulativeValue, 0),
			offset: isPower ? null : calcValues.valueAtDeviceReset,
			rawReading: isPower ? null : await this.getDeviceReadingInCalculationUnit(stateID),
			startValues: calcValues,
		});
		if (!plan.valid) return {error: plan.error, message: `Meter reading ${JSON.stringify(value)} is not valid`};
		const result = {
			ok: true,
			unit: activeState.stateDetails.useUnit,
			previousCumulative: this.getNumberOrDefault(calcValues.cumulativeValue, 0),
			cumulative: plan.cumulative,
			delta: plan.delta,
			valueAtDeviceReset: isPower ? null : plan.offset,
			startValues: plan.startValues,
		};
		if (dryRun) return result;

		const delta = plan.delta || 0;
		Object.assign(calcValues, plan.startValues);
		calcValues.cumulativeValue = plan.cumulative;
		activeState.pendingDeviceReset = null;
		activeState.confirmedDeviceReset = null;
		activeState.realignDeviceOffset = false;
		activeState.pendingMeterSwap = null;
		if (activeState.readingGap && Number.isFinite(activeState.readingGap.lastTotal)) activeState.readingGap.lastTotal += delta;
		const memory = {...plan.startValues};
		if (!isPower) {
			calcValues.valueAtDeviceReset = plan.offset;
			memory.valueAtDeviceReset = plan.offset;
			memory.pendingMeterSwap = null;
		}
		// The jump of the total is no consumption: move the cost tracker with it
		await this.moveCostTracker(stateID, delta, plan.cumulative || 0);
		await this.persistSourceMemory(stateID, memory);
		await this.setStateAsync(`${activeState.stateDetails.deviceName}.cumulativeReading`, {val: plan.cumulative, ack: true});
		this.recordStatisticsValue(stateID, 'cumulativeReading', plan.cumulative);
		this.log.info(`Meter reading of ${stateID} aligned from ${result.previousCumulative} to ${plan.cumulative} ${result.unit}${isPower ? '' : `, valueAtDeviceReset ${plan.offset}`}`);
		if (!isPower) {
			const current = await this.getForeignStateAsync(stateID);
			if (current) await this.calculationHandler(stateID, current);
		}
		return result;
	}

	/**
	 * Move the last reading of the cost tracker with a corrected total, so the jump costs nothing.
	 * @param {string} stateID - Source state ID
	 * @param {number} delta - Change of the total
	 * @param {number} total - New total, used if the tracker has no reading yet
	 */
	async moveCostTracker(stateID, delta, total) {
		if (!this.usesHistoricalCostCalculation(stateID)) return;
		const activeState = this.activeStates[stateID];
		const dynamicCosts = activeState.dynamicCosts || await this.loadDynamicCostMemory(stateID);
		if (!dynamicCosts || !dynamicCosts.totals) return;
		activeState.dynamicCosts = dynamicCosts;
		const lastReading = this.parsePriceValue(dynamicCosts.lastReading);
		dynamicCosts.lastReading = lastReading === null ? total : lastReading + delta;
		await this.persistDynamicCostMemory(stateID, dynamicCosts);
	}

	/**
	 * Action "Meter swapped": the total continues from the end reading of the old meter and
	 * counts on with the new meter from its start reading. If the new meter was already counted,
	 * the running periods that began after the swap move with the total (#1371).
	 * @param {string} stateID - Source state ID
	 * @param {unknown} oldEnd - Total at the removal of the old meter (calculation unit)
	 * @param {unknown} newStart - Reading of the new meter at installation (calculation unit)
	 * @param {unknown} date - Date of the swap
	 * @param {boolean} dryRun - Only return the preview
	 * @returns {Promise<object>} Result for the message callback
	 */
	async applyMeterSwap(stateID, oldEnd, newStart, date, dryRun) {
		const activeState = this.activeStates[stateID];
		if (this.usesOwnTotal(activeState.stateDetails)) {
			return {error: 'powerSource', message: `${stateID} measures power, a meter swap does not apply`};
		}
		const calcValues = activeState.calcValues;
		const previousCumulative = this.getNumberOrDefault(calcValues.cumulativeValue, 0);
		const plan = sourceActions.planMeterSwap({
			oldEnd: this.parseActionNumber(oldEnd),
			newStart: newStart === undefined || newStart === null || newStart === '' ? 0 : this.parseActionNumber(newStart),
			cumulative: previousCumulative,
		});
		if (!plan.valid) return {error: plan.error, message: `Meter swap values are not valid (${plan.error})`, cumulative: previousCumulative};
		const rawReading = await this.getDeviceReadingInCalculationUnit(stateID);
		const newMeterStart = (plan.cumulative || 0) - (plan.offset || 0);
		const deviceState = await this.getForeignStateAsync(stateID);
		const past = sourceActions.planPastMeterSwap({
			oldEnd: plan.cumulative || 0,
			newStart: newMeterStart,
			previousOffset: calcValues.valueAtDeviceReset,
			rawReading,
			readingChanged: deviceState ? deviceState.lc : null,
			date,
			startValues: calcValues,
			now: new Date(),
		});
		if (past && past.error) return {error: past.error, message: 'The new meter was already counted on the entered date, please enter the day it was installed', cumulative: previousCumulative};
		const movedStarts = past ? past.startValues : {};
		const newMeterCounted = Object.keys(movedStarts).length > 0;
		const cumulative = past && newMeterCounted ? past.cumulative : plan.cumulative;
		const result = {
			ok: true,
			unit: activeState.stateDetails.useUnit,
			previousCumulative,
			cumulative,
			addedConsumption: newMeterCounted ? 0 : plan.addedConsumption,
			valueAtDeviceReset: plan.offset,
			startValues: movedStarts,
		};
		if (dryRun) return result;

		// Last value of the old meter as the device reported it
		const lastOldMeterReading = previousCumulative - this.getNumberOrDefault(calcValues.valueAtDeviceReset, 0);
		const pendingMeterSwap = {
			rawAtSwap: lastOldMeterReading,
			newStart: newMeterStart,
			date: typeof date === 'string' || typeof date === 'number' ? date : Date.now(),
		};
		const deviceShowsNewMeter = past !== null || (rawReading !== null && !sourceActions.isOldMeterReading(rawReading, pendingMeterSwap));
		calcValues.valueAtDeviceReset = plan.offset;
		calcValues.cumulativeValue = cumulative;
		Object.assign(calcValues, movedStarts);
		activeState.pendingDeviceReset = null;
		activeState.confirmedDeviceReset = null;
		activeState.realignDeviceOffset = false;
		activeState.pendingMeterSwap = deviceShowsNewMeter ? null : pendingMeterSwap;
		if (past && 'start_day' in movedStarts) {
			// The jump of the total is no consumption of today
			if (activeState.readingGap && Number.isFinite(activeState.readingGap.lastTotal)) activeState.readingGap.lastTotal += past.delta;
			await this.moveCostTracker(stateID, past.delta, past.cumulative);
		}
		await this.persistSourceMemory(stateID, {
			...movedStarts,
			valueAtDeviceReset: plan.offset,
			pendingMeterSwap: activeState.pendingMeterSwap,
		});
		await this.setStateAsync(`${activeState.stateDetails.deviceName}.cumulativeReading`, {val: cumulative, ack: true});
		this.recordStatisticsValue(stateID, 'cumulativeReading', cumulative);
		this.log.info(`Meter swap for ${stateID} applied: old meter ended at ${plan.cumulative} ${result.unit}, new meter starts at ${newMeterStart}, valueAtDeviceReset ${plan.offset}`);
		if (newMeterCounted) this.log.info(`The new meter of ${stateID} was already counted: total is now ${cumulative} ${result.unit}, moved start values ${JSON.stringify(movedStarts)}`);
		if (deviceShowsNewMeter) {
			const current = await this.getForeignStateAsync(stateID);
			if (current) await this.calculationHandler(stateID, current);
		}
		return result;
	}

	/**
	 * Action "Switch datapoint" (#1271): another datapoint continues the source. The settings,
	 * the folder and all collected values move over; the total continues where it was.
	 * @param {string} stateID - Active source state ID
	 * @param {unknown} target - ID of the new datapoint
	 * @param {boolean} dryRun - Only return the preview
	 * @returns {Promise<object>} Result for the message callback
	 */
	async switchSource(stateID, target, dryRun) {
		const activeState = this.activeStates[stateID];
		const details = activeState.stateDetails;
		if (typeof target !== 'string' || !target || target === stateID) return {error: 'invalidTarget', message: 'No other datapoint given'};
		const targetObject = await this.getForeignObjectAsync(target);
		if (!targetObject || targetObject.type !== 'state') return {error: 'sourceNotFound', message: `${target} does not exist`};
		const targetCustom = targetObject.common && targetObject.common.custom && targetObject.common.custom[this.namespace];
		if (this.activeStates[target] || (targetCustom && sourceOverview.isSourceRunning(targetCustom))) {
			return {error: 'alreadySource', message: `${target} is already a SourceAnalytix source`};
		}
		const sourceObject = await this.getForeignObjectAsync(stateID);
		const custom = sourceObject && sourceObject.common && sourceObject.common.custom && sourceObject.common.custom[this.namespace];
		if (!custom) return {error: 'notConfigured', message: `${stateID} has no SourceAnalytix settings`};

		const unitConfig = this.unitPriceDef.unitConfig;
		const selectedUnit = typeof custom.selectedUnit === 'string' && custom.selectedUnit !== 'Detect automatically' ? custom.selectedUnit : null;
		const targetUnit = selectedUnit || calculation.resolveUnit(targetObject.common.unit, unitConfig);
		if (!targetUnit || !calculation.areUnitsCompatible(unitConfig[targetUnit], unitConfig[details.useUnit], details.pulsesPerUnit, details.energyPerUnit)) {
			return {error: 'unitIncompatible', message: `Unit ${targetObject.common.unit} of ${target} does not match ${details.useUnit}`};
		}
		const cumulative = this.getNumberOrDefault(activeState.calcValues.cumulativeValue, 0);
		let offset = this.getNumberOrDefault(activeState.calcValues.valueAtDeviceReset, 0);
		let reading = null;
		if (!this.usesOwnTotal(details)) {
			const state = await this.getForeignStateAsync(target);
			const raw = state ? this.parsePriceValue(state.val) : null;
			reading = raw === null ? null : calculation.convertUnitValue(raw, unitConfig[targetUnit], unitConfig[details.useUnit], details.pulsesPerUnit, details.energyPerUnit);
			if (reading === null || !Number.isFinite(reading)) return {error: 'invalidValue', message: `${target} has no numeric value`};
			// The total continues: new reading + offset = total so far
			offset = cumulative - reading;
		}
		const result = {ok: true, unit: details.useUnit, cumulative, reading, valueAtDeviceReset: offset, outputId: details.deviceName};
		if (dryRun) return result;

		this.stopStatisticsJsonUpdates(stateID);
		delete this.activeStates[stateID];
		delete this.previousCalculationRounded[stateID];
		this.unsubscribeForeignStates(stateID);
		// The folder belongs to the new datapoint before its settings arrive, so it may keep the output ID
		await this.extendObjectAsync(details.deviceName, {native: {sourceState: target}});
		await this.extendForeignObjectAsync(stateID, {common: {custom: {[this.namespace]: null}}});
		const name = details.alias || details.name;
		await this.extendForeignObjectAsync(target, {
			common: {
				custom: {
					[this.namespace]: {
						...custom,
						enabled: true,
						alias: typeof name === 'string' ? name : custom.alias,
						outputId: details.deviceName,
						cumulativeValue: cumulative,
						valueAtDeviceReset: offset,
						pendingMeterSwap: null,
					},
				},
			},
		});
		this.log.info(`Source ${stateID} switched to ${target}: total ${cumulative} ${details.useUnit} continues, valueAtDeviceReset ${offset}`);
		return result;
	}

	/**
	 * Create the state that shows the progress of a running cost recalculation.
	 */
	async ensureCostRecalculationState() {
		await this.extendObjectIfChanged(costRecalculationState, {
			type: 'state',
			common: {
				name: 'Progress of the cost recalculation',
				type: 'string',
				role: 'json',
				read: true,
				write: false,
				def: '',
			},
			native: {},
		});
	}

	/**
	 * Action "Recalculate costs from date" (#947): consumption stays as it is; the costs or
	 * earnings of all periods ending after the date are calculated again from the stored
	 * consumption with the price history (plus the basic fee if the source books it).
	 * Progress is written to info.costRecalculation.
	 * @param {string[]} stateIDs - Active sources
	 * @param {number} from - Start timestamp
	 * @param {boolean} dryRun - Only list the affected periods
	 * @returns {Promise<object>} Result for the message callback
	 */
	async recalculateCosts(stateIDs, from, dryRun) {
		const now = Date.now();
		const jobs = [];
		for (const stateID of stateIDs) {
			const activeState = this.activeStates[stateID];
			if (!activeState.stateDetails.costs) continue;
			const deviceName = activeState.stateDetails.deviceName;
			const root = `${this.namespace}.${deviceName}`;
			const existing = await this.getForeignStatesAsync(`${root}.*`) || {};
			const periods = sourceActions.listRecalcPeriods({from, now, config: this.config, weekdays, months})
				.map(period => ({
					...period,
					quantityId: `${root}.${period.path.replace('{cat}', activeState.stateDetails.headCategory)}`,
					costId: `${root}.${period.path.replace('{cat}', activeState.stateDetails.financialCategory)}`,
				}))
				.filter(period => existing[period.quantityId] && existing[period.costId]
					&& this.parsePriceValue(existing[period.quantityId].val) !== null);
			jobs.push({stateID, periods, existing});
		}
		const total = jobs.reduce((sum, job) => sum + job.periods.length, 0);
		const summary = {};
		for (const job of jobs) {
			for (const period of job.periods) summary[period.kind] = (summary[period.kind] || 0) + 1;
		}
		// Prices from a datapoint change during a period; the recalculation spreads the consumption
		// evenly over time and replaces costs that were accumulated per price interval (#1311)
		const variablePriceSources = jobs
			.filter(job => {
				const pricesConfig = this.unitPriceDef && this.unitPriceDef.pricesConfig || {};
				return this.getSourceTariffs(this.activeStates[job.stateID]).some(({priceDefinition}) => {
					const priceConfig = pricesConfig[priceDefinition];
					return !!priceConfig && priceConfig.priceSource !== undefined && priceConfig.priceSource !== 'static';
				});
			})
			.map(job => job.stateID);
		const result = {ok: true, from, sources: jobs.map(job => job.stateID), total, periods: summary, variablePriceSources};
		if (dryRun || total === 0) return result;

		await this.ensureCostRecalculationState();
		let done = 0;
		const writeProgress = async (running) => {
			await this.setStateAsync(costRecalculationState, {
				val: JSON.stringify({running, done, total, from, sources: result.sources, ts: Date.now()}),
				ack: true,
			});
		};
		await writeProgress(true);
		for (const job of jobs) {
			const activeState = this.activeStates[job.stateID];
			if (!activeState) continue;
			const tariffs = [];
			for (const {priceDefinition, unitPrice} of this.getSourceTariffs(activeState)) {
				const basicHistory = activeState.stateDetails.basicRate ? await this.loadBasicPriceHistory(priceDefinition) : [];
				tariffs.push({
					priceHistory: await this.loadPriceHistory(priceDefinition),
					fallbackPrice: this.parsePriceValue(unitPrice),
					basicCharges: sourceActions.getBasicPriceCharges(basicHistory, now),
				});
			}
			const currentVariable = {};
			for (const period of job.periods) {
				const consumption = this.getNumberOrDefault(job.existing[period.quantityId].val, 0);
				const costs = sourceActions.calculateTariffCosts({consumption, start: period.start, end: period.end}, tariffs);
				done++;
				if (!costs) continue;
				await this.setForeignStateAsync(period.costId, {val: await this.roundCosts(costs.total, job.stateID), ack: true});
				const currentKey = {
					'currentYear.{cat}.01_currentDay': 'priceDay',
					'currentYear.{cat}.02_currentWeek': 'priceWeek',
					'currentYear.{cat}.03_currentMonth': 'priceMonth',
					'currentYear.{cat}.04_currentQuarter': 'priceQuarter',
					'currentYear.{cat}.05_currentYear': 'priceYear',
				}[period.path];
				if (currentKey) currentVariable[currentKey] = costs.variable;
				if (done % 25 === 0) await writeProgress(true);
			}
			// Continue the running periods from the recalculated costs
			if (this.usesHistoricalCostCalculation(job.stateID) && Object.keys(currentVariable).length) {
				const dynamicCosts = activeState.dynamicCosts || await this.loadDynamicCostMemory(job.stateID);
				const totals = {...(dynamicCosts && dynamicCosts.totals ? dynamicCosts.totals : {}), ...currentVariable};
				activeState.dynamicCosts = {
					version: 2,
					lastReading: this.getNumberOrDefault(activeState.calcValues.cumulativeValue, 0),
					lastTs: now,
					totals: {
						priceDay: this.getNumberOrDefault(totals.priceDay, 0),
						priceWeek: this.getNumberOrDefault(totals.priceWeek, 0),
						priceMonth: this.getNumberOrDefault(totals.priceMonth, 0),
						priceQuarter: this.getNumberOrDefault(totals.priceQuarter, 0),
						priceYear: this.getNumberOrDefault(totals.priceYear, 0),
					},
				};
				await this.persistDynamicCostMemory(job.stateID, activeState.dynamicCosts);
			}
			await this.refreshStatisticsJson(job.stateID);
			await this.refreshBillingYear(job.stateID, new Date());
			await this.refreshForecast(job.stateID, new Date());
			this.log.info(`Costs of ${job.stateID} recalculated from ${new Date(from).toISOString()} for ${job.periods.length} periods`);
		}
		await writeProgress(false);
		return result;
	}

	/**
	 * Convert the stored data of a source into the unit of its price definition (#1310): every
	 * state of the output folder in the old unit (total, consumption, meter readings, archives),
	 * the cost tracker and the start values, offset and pending meter swap in the settings.
	 * Costs keep their values.
	 * @param {string} stateID - Source state ID
	 * @param {string} deviceName - Output folder
	 * @param {Record<string, unknown>} customData - SourceAnalytix settings of the source
	 * @param {string} fromUnit - Unit of the stored data
	 * @param {string} toUnit - Unit of the price definition
	 * @param {number} factor - Factor from fromUnit to toUnit
	 * @returns {Promise<Record<string, unknown>>} Converted settings
	 */
	async convertOutputUnit(stateID, deviceName, customData, fromUnit, toUnit, factor) {
		const scale = value => Number((value * factor).toPrecision(12));
		const objects = await this.getForeignObjectsAsync(`${this.namespace}.${deviceName}.*`, 'state') || {};
		let count = 0;
		for (const [id, object] of Object.entries(objects)) {
			if (!object || !object.common || object.common.unit !== fromUnit) continue;
			const state = await this.getForeignStateAsync(id);
			const value = state ? this.parsePriceValue(state.val) : null;
			if (value !== null) await this.setForeignStateAsync(id, {val: scale(value), ack: true});
			await this.extendForeignObjectAsync(id, {common: {unit: toUnit}});
			count++;
		}
		const memoryId = `${this.namespace}.${deviceName}.dynamicCostMemory`;
		const memoryState = await this.getForeignStateAsync(memoryId);
		if (memoryState && typeof memoryState.val === 'string' && memoryState.val) {
			try {
				const memory = JSON.parse(memoryState.val);
				const lastReading = this.parsePriceValue(memory.lastReading);
				if (lastReading !== null) {
					memory.lastReading = scale(lastReading);
					await this.setForeignStateAsync(memoryId, {val: JSON.stringify(memory), ack: true});
				}
			} catch {
				// An unreadable cost tracker is rebuilt from the next reading
			}
		}
		const converted = sourceActions.convertSourceSettings(customData, factor);
		if (Object.keys(converted).length) await this.persistSourceMemory(stateID, converted);
		this.log.warn(`Converted the data of ${stateID} from ${fromUnit} to ${toUnit} (factor ${factor}): ${count} states, start values and offset. Costs are unchanged`);
		return converted;
	}

	/**
	 * Unit the data of an output folder is stored in, from its cumulativeReading object (#1310).
	 * @param {string | null | undefined} deviceName - Output folder
	 * @returns {Promise<string | null>} Stored unit, or null for a new folder
	 */
	async getOutputUnit(deviceName) {
		if (!deviceName) return null;
		try {
			const object = await this.getObjectAsync(`${deviceName}.cumulativeReading`);
			return object && object.common && typeof object.common.unit === 'string' && object.common.unit ? object.common.unit : null;
		} catch {
			return null;
		}
	}

	/**
	 * Remove the SourceAnalytix settings of a source that has no output folder (#1312).
	 * @param {string} sourceId - Source state ID
	 * @param {boolean} dryRun - Only return what would be deleted
	 * @returns {Promise<object>} Result for the message callback
	 */
	async deleteSourceSettingsOnly(sourceId, dryRun) {
		const sourceObject = await this.getForeignObjectAsync(sourceId);
		const custom = sourceObject && sourceObject.common && sourceObject.common.custom && sourceObject.common.custom[this.namespace];
		if (!custom) return {error: 'outputNotFound', message: 'No output folder found for this source'};
		const result = {ok: true, outputId: null, source: sourceId, states: 0, years: [], cumulative: null};
		if (dryRun) return result;
		if (this.activeStates[sourceId]) {
			this.stopStatisticsJsonUpdates(sourceId);
			delete this.activeStates[sourceId];
			this.unsubscribeForeignStates(sourceId);
		}
		await this.extendForeignObjectAsync(sourceId, {common: {custom: {[this.namespace]: null}}});
		this.log.info(`Removed the settings of ${sourceId}, it had no output folder`);
		return result;
	}

	/**
	 * All values of a source folder as CSV (#873). Finds the folder like "Delete data".
	 * @param {unknown} source - Source state ID
	 * @param {unknown} requestedOutputId - Output folder, if no source is given
	 * @returns {Promise<object>} {ok, outputId, csv} or an error
	 */
	async exportSourceData(source, requestedOutputId) {
		const found = await this.deleteSourceData(source, requestedOutputId, true);
		if (!found || !found.ok) return found;
		if (!found.outputId) return {error: 'outputNotFound', message: 'No output folder found for this source'};
		const root = this.getFullOutputRoot(found.outputId);
		const states = await this.getOutputTreeStates(found.outputId);
		const objects = await this.getForeignObjectsAsync(`${root}.*`, 'state');
		return {ok: true, outputId: found.outputId, csv: sourceActions.buildExportCsv(root, states, objects || {})};
	}

	/**
	 * Action "Delete data" (#1265): deactivate the source and remove its output folder.
	 * Works for active sources and for folders left behind by removed or deactivated ones.
	 * @param {unknown} source - Source state ID
	 * @param {unknown} requestedOutputId - Output folder, if no source is given
	 * @param {boolean} dryRun - Only return what would be deleted
	 * @returns {Promise<object>} Result for the message callback
	 */
	async deleteSourceData(source, requestedOutputId, dryRun) {
		let deviceName = null;
		const sourceId = typeof source === 'string' && source ? source : null;
		if (sourceId && this.activeStates[sourceId] && this.activeStates[sourceId].stateDetails) {
			deviceName = this.activeStates[sourceId].stateDetails.deviceName;
		} else if (sourceId) {
			const sourceObject = await this.getForeignObjectAsync(sourceId);
			const custom = sourceObject && sourceObject.common && sourceObject.common.custom && sourceObject.common.custom[this.namespace];
			deviceName = custom && custom.outputId ? outputId.resolveOutputId(custom.outputId, sourceId) : null;
			// The configured technical ID can belong to another source, for example after an import or a
			// script copied the settings. Its folder must never be deleted or exported with this source
			const configuredFolder = deviceName ? await this.getObjectAsync(deviceName) : null;
			const owner = configuredFolder && configuredFolder.native && configuredFolder.native.sourceState;
			if (!deviceName || (owner && owner !== sourceId)) {
				const devices = await this.getDevicesAsync();
				const device = devices.find(entry => entry.native && entry.native.sourceState === sourceId);
				deviceName = device ? device._id.split('.').pop() || null : null;
			}
		} else if (typeof requestedOutputId === 'string' && requestedOutputId) {
			deviceName = requestedOutputId;
		}
		// Only output folders of sources: never info, priceHistory and the other reserved folders (#1305)
		const reserved = !!deviceName && outputId.validateOutputId(deviceName).reason === 'is reserved by SourceAnalytix';
		const deviceObject = deviceName && !reserved && /^[^.*\s]+$/.test(deviceName) ? await this.getObjectAsync(deviceName) : null;
		if (!deviceObject || deviceObject.type !== 'device') {
			// A source enabled without ever being initialised has settings but no folder (#1312)
			if (sourceId && !reserved) return await this.deleteSourceSettingsOnly(sourceId, dryRun);
			return {error: 'outputNotFound', message: deviceName ? `Output folder ${deviceName} does not exist` : 'No output folder found for this source'};
		}

		const root = this.getFullOutputRoot(deviceName);
		const states = await this.getOutputTreeStates(deviceName);
		const sourceState = sourceId || (deviceObject.native && deviceObject.native.sourceState) || null;
		const summary = sourceActions.summarizeOutputTree(root, Object.keys(states));
		const cumulative = states[`${root}.cumulativeReading`] ? states[`${root}.cumulativeReading`].val : null;
		const result = {ok: true, outputId: deviceName, source: sourceState, states: summary.states, years: summary.years, cumulative};
		if (dryRun) return result;

		if (sourceState) {
			if (this.activeStates[sourceState]) {
				this.stopStatisticsJsonUpdates(sourceState);
				delete this.activeStates[sourceState];
				delete this.previousCalculationRounded[sourceState];
				this.unsubscribeForeignStates(sourceState);
			}
			const sourceObject = await this.getForeignObjectAsync(sourceState);
			if (sourceObject && sourceObject.common && sourceObject.common.custom && sourceObject.common.custom[this.namespace]) {
				// Remove the SourceAnalytix settings, so the folder is not created again
				await this.extendForeignObjectAsync(sourceState, {common: {custom: {[this.namespace]: null}}});
			}
		}
		await this.deleteOutputTree(deviceName);
		this.log.info(`Deleted the data of ${sourceState || deviceName}: ${summary.states} states in ${root}`);
		return result;
	}

	/**
	 * Collect all sources (configured datapoints and folders without a datapoint) for the settings page.
	 * @returns {Promise<SaSourceSummary[]>} Source summaries
	 */
	async buildSourceSummaries() {
		const summaries = sourceOverview.createSummaryList();
		const knownOutputs = new Set();
		const customView = await this.getObjectViewAsync('system', 'custom', {});
		const today = this.getPeriodSnapshot(new Date()).date;
		for (const row of customView && Array.isArray(customView.rows) ? customView.rows : []) {
			const custom = row.value && row.value[this.namespace];
			if (!custom) continue;
			const sourceObject = await this.getForeignObjectAsync(row.id);
			const activeState = this.activeStates[row.id];
			const details = activeState && activeState.stateDetails;
			const outputIdValue = details ? details.deviceName : outputId.resolveOutputId(custom.outputId, row.id);
			knownOutputs.add(outputIdValue);
			const sourceState = sourceObject ? await this.getForeignStateAsync(row.id) : null;
			const common = sourceObject && sourceObject.type === 'state' ? sourceObject.common : null;
			const priceDefinition = details ? details.stateType : custom.selectedPrice;
			const priceConfig = priceDefinition ? this.unitPriceDef.pricesConfig[priceDefinition] : undefined;
			const settings = {...custom};
			for (const key of ['valueAtDeviceReset', 'pendingMeterSwap', 'valueAtDeviceInit']) delete settings[key];
			const sourceValues = details ? await this.readSourceValues(details) : {values: {}, lastUpdate: null};
			const periods = details ? await this.loadPeriodMemory(row.id) : null;
			const summary = {
				id: row.id,
				name: (custom.alias && String(custom.alias).trim()) || (common && (typeof common.name === 'object' ? common.name.de || common.name.en : common.name)) || row.id,
				enabled: sourceOverview.isSourceRunning(custom),
				active: !!details,
				sourceExists: !!sourceObject,
				sourceUnit: common && common.unit ? common.unit : null,
				unit: details ? details.stateUnit : calculation.resolveUnit(custom.selectedUnit, this.unitPriceDef.unitConfig) || calculation.resolveUnit(common && common.unit, this.unitPriceDef.unitConfig) || null,
				calcUnit: details ? details.useUnit : priceConfig ? priceConfig.unitType : null,
				kind: details && this.usesOwnTotal(details) ? 'power' : 'meter',
				priceDefinition: priceDefinition || null,
				costType: priceConfig ? priceConfig.costType : null,
				basicRate: custom.basicRate === true,
				resetDetection: custom.deviceResetLogicEnabled ?? true,
				outputId: outputIdValue,
				cumulative: details ? this.getNumberOrDefault(activeState.calcValues.cumulativeValue, 0) : null,
				valueAtDeviceReset: details ? activeState.calcValues.valueAtDeviceReset : custom.valueAtDeviceReset ?? null,
				pendingRealign: !!(activeState && activeState.realignDeviceOffset),
				pendingMeterSwap: !!(activeState && activeState.pendingMeterSwap),
				decreasesWhileResetOff: activeState && activeState.decreasesWhileResetOff || 0,
				// Text that holds a number, such as "12,5", is read like a number and is no problem
				valueType: sourceState ? (this.parsePriceValue(sourceState.val) === null ? typeof sourceState.val : 'number') : null,
				lastValue: sourceState ? sourceState.val : null,
				lastValueTs: sourceState ? sourceState.ts : null,
				lastUpdate: sourceValues.lastUpdate,
				periodDate: details ? (periods && typeof periods.date === 'string' ? periods.date : today) : null,
				values: sourceValues.values,
				settings,
				diagnostics: sourceObject ? sourceOverview.diagnoseSourceConfig({
					custom,
					unit: common && common.unit,
					outputUnit: await this.getOutputUnit(outputIdValue),
					pricesConfig: this.unitPriceDef.pricesConfig,
					unitConfig: this.unitPriceDef.unitConfig,
				}) : [],
			};
			summaries.push(summary);
		}
		// Output folders whose source is gone or not configured anymore
		const usedOutputIds = await this.getUsedOutputIds();
		for (const [localId, sourceState] of Object.entries(usedOutputIds)) {
			if (knownOutputs.has(localId)) continue;
			const sourceObject = sourceState ? await this.getForeignObjectAsync(sourceState) : null;
			summaries.push({
				id: sourceState || localId,
				name: localId,
				orphan: true,
				enabled: false,
				active: false,
				sourceExists: !!sourceObject,
				outputId: localId,
				values: {},
				settings: {},
				diagnostics: [],
			});
		}
		return summaries;
	}

	/**
	 * Current and previous period values of an active source.
	 * @param {{deviceName: string, headCategory: string, financialCategory: string, costs: boolean}} details - stateDetails of the source
	 * @returns {Promise<{values: Record<string, {quantity: number | null, money: number | null}>, lastUpdate: number | null}>} Values
	 */
	async readSourceValues(details) {
		const root = `${this.namespace}.${details.deviceName}`;
		const states = await this.getForeignStatesAsync(`${root}.currentYear.*`) || {};
		const cumulativeState = await this.getForeignStateAsync(`${root}.cumulativeReading`);
		const values = Object.fromEntries([]);
		const read = id => {
			const state = states[id];
			return state ? this.parsePriceValue(state.val) : null;
		};
		for (const period of [...basicStates, ...basicPreviousStates, ...billingStates, forecastState, ...Object.keys(advanceStates)]) {
			values[period] = {
				quantity: read(`${root}.currentYear.${details.headCategory}.${period}`),
				money: details.costs ? read(`${root}.currentYear.${details.financialCategory}.${period}`) : null,
			};
		}
		return {values, lastUpdate: cumulativeState ? cumulativeState.ts : null};
	}

	/**
	 * Price definitions for the settings page.
	 * @returns {Array<{cat: string, costType: string, unitType: string, unitPrice: number, basicPrice: number, priceSource: string}>} Loaded price definitions
	 */
	getPriceDefinitionList() {
		return Object.values(this.unitPriceDef.pricesConfig).map(price => ({
			cat: price.cat,
			costType: price.costType,
			unitType: price.unitType,
			unitPrice: price.uPpU,
			basicPrice: price.uPpM,
			priceSource: price.priceSource,
		}));
	}

	/**
	 * Create or change the SourceAnalytix settings of a datapoint (#1269). The adapter applies them
	 * through onObjectChange without a restart.
	 * @param {unknown} source - Datapoint ID
	 * @param {unknown} settings - Settings to write
	 * @param {boolean} dryRun - Only validate
	 * @returns {Promise<object>} Result for the message callback
	 */
	async saveSource(source, settings, dryRun) {
		if (typeof source !== 'string' || !source) return {error: 'missingSource', message: 'No source given'};
		if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {error: 'missingSettings', message: 'No settings given'};
		const sourceObject = await this.getForeignObjectAsync(source);
		if (!sourceObject || sourceObject.type !== 'state') return {error: 'sourceNotFound', message: `${source} is not a state`};
		const current = sourceObject.common.custom && sourceObject.common.custom[this.namespace] || null;
		// Only known settings: calculation memory is changed by the adapter and its actions only,
		// unknown fields are not written to common.custom (#1305)
		const memoryKeys = ['valueAtDeviceReset', 'pendingMeterSwap', 'valueAtDeviceInit'];
		const unknownKeys = Object.keys(settings).filter(key => !memoryKeys.includes(key) && !sourceOverview.isEditableSourceSetting(key));
		if (unknownKeys.length) return {error: 'invalidSettings', message: `Unknown settings: ${unknownKeys.join(', ')}`, errors: Object.fromEntries(unknownKeys.map(key => [key, 'unknown']))};
		const update = {...settings};
		for (const key of memoryKeys) delete update[key];
		const merged = {...(current || {}), ...update};
		const errors = Object.fromEntries([]);
		if (!merged.selectedPrice || !this.unitPriceDef.pricesConfig[merged.selectedPrice]) errors.selectedPrice = 'priceMissing';
		const findings = sourceOverview.diagnoseSourceConfig({
			custom: merged,
			unit: sourceObject.common.unit,
			outputUnit: await this.getOutputUnit(this.activeStates[source] && this.activeStates[source].stateDetails ? this.activeStates[source].stateDetails.deviceName : outputId.resolveOutputId(current && current.outputId, source)),
			pricesConfig: this.unitPriceDef.pricesConfig,
			unitConfig: this.unitPriceDef.unitConfig,
		});
		for (const finding of findings) {
			if (finding.code.startsWith('unit')) errors.selectedUnit = finding.code;
			if (finding.code === 'priceUnitChanged') errors.selectedPrice = finding.code;
		}
		const additionalProblem = sourceChecks.checkAdditionalPrice(merged, this.unitPriceDef.pricesConfig);
		if (additionalProblem && (update.additionalPrice !== undefined || update.selectedPrice !== undefined)) errors.additionalPrice = additionalProblem;
		// An emptied technical ID would move the data back to the legacy folder name (#1312)
		if (update.outputId === '' && current && current.outputId) errors.outputId = 'invalid';
		if (update.outputId !== undefined && update.outputId !== '') {
			const validation = outputId.validateResolvedOutputId(update.outputId, source);
			if (!validation.valid) {
				errors.outputId = 'invalid';
			} else {
				const requested = outputId.resolveOutputId(update.outputId, source);
				const used = await this.getUsedOutputIds();
				if (used[requested] && used[requested] !== source) errors.outputId = 'used';
			}
		}
		const activeState = this.activeStates[source];
		const cumulative = activeState ? this.getNumberOrDefault(activeState.calcValues.cumulativeValue, 0) : null;
		const startErrors = sourceOverview.checkStartValues(merged, cumulative, new Date());
		for (const [field, error] of Object.entries(startErrors)) {
			// Only block start values that are changed now
			if (update[field] !== undefined) errors[field] = error;
		}
		if (Object.keys(errors).length) return {error: 'invalidSettings', message: 'Settings are not valid', errors};
		if (dryRun) return {ok: true, settings: merged};

		const defaults = current ? {} : {
			enabled: true,
			consumption: true,
			costs: true,
			meter_values: true,
			deviceResetLogicEnabled: true,
		};
		// Enabling through the wizard also resumes a paused source (#1306)
		const resume = update.enabled === true ? {paused: false} : {};
		await this.extendForeignObjectAsync(source, {common: {custom: {[this.namespace]: {...defaults, ...update, ...resume, enabled: update.enabled ?? (current ? current.enabled : true)}}}});
		this.log.info(`${current ? 'Changed' : 'Created'} SourceAnalytix settings of ${source} from the settings page`);
		return {ok: true, created: !current};
	}

	/**
	 * Activate or deactivate a source; the collected data stays.
	 * @param {unknown} source - Datapoint ID
	 * @param {unknown} enabled - New state
	 * @returns {Promise<object>} Result for the message callback
	 */
	async setSourceEnabled(source, enabled) {
		if (typeof source !== 'string' || !source) return {error: 'missingSource', message: 'No source given'};
		const sourceObject = await this.getForeignObjectAsync(source);
		const custom = sourceObject && sourceObject.common && sourceObject.common.custom && sourceObject.common.custom[this.namespace];
		if (!custom) return {error: 'notConfigured', message: `${source} has no SourceAnalytix settings`};
		// Pausing keeps enabled: Admin removes custom settings with enabled false when the
		// datapoint is saved in the Objects tab, with offset, start values and output ID (#1306)
		await this.extendForeignObjectAsync(source, {common: {custom: {[this.namespace]: {enabled: true, paused: enabled !== true}}}});
		this.log.info(`${enabled === true ? 'Activated' : 'Deactivated'} ${source} from the settings page`);
		return {ok: true, enabled: enabled === true};
	}

	/**
	 * Datapoints that can become a source, for the "add source" wizard.
	 * @param {unknown} query - Search text (ID or name)
	 * @returns {Promise<object>} Matching datapoints with unit and value
	 */
	async findSourceCandidates(query) {
		const search = typeof query === 'string' ? query.trim().toLowerCase() : '';
		const view = await this.getObjectViewAsync('system', 'state', {});
		const used = Object.fromEntries([]);
		const customView = await this.getObjectViewAsync('system', 'custom', {});
		for (const row of customView && Array.isArray(customView.rows) ? customView.rows : []) {
			const custom = row.value && row.value[this.namespace];
			if (custom && custom.enabled) used[row.id] = custom.alias || row.id;
		}
		const candidates = [];
		for (const row of view && Array.isArray(view.rows) ? view.rows : []) {
			const object = row.value;
			if (!object || !object.common || row.id.startsWith(`${this.namespace}.`) || row.id.startsWith('system.')) continue;
			const unit = calculation.resolveUnit(object.common.unit, this.unitPriceDef.unitConfig);
			if (!unit) continue;
			const name = typeof object.common.name === 'object' ? object.common.name.de || object.common.name.en || '' : object.common.name || '';
			if (search && !row.id.toLowerCase().includes(search) && !String(name).toLowerCase().includes(search)) continue;
			if (!search && !sourceChecks.isLikelySource(object.common, unit)) continue;
			candidates.push({id: row.id, name, unit, role: object.common.role || '', usedBy: used[row.id] || null});
			if (candidates.length >= 50) break;
		}
		for (const candidate of candidates) {
			const state = await this.getForeignStateAsync(candidate.id);
			Object.assign(candidate, {
				value: state ? state.val : null,
				// Daily counters reset every night and are no good total
				dailyCounter: /(today|heute|daily|day)/i.test(`${candidate.id} ${candidate.name}`),
			});
		}
		return {ok: true, candidates};
	}

	/**
	 * Everything the overview and problems tabs need in one call.
	 * @returns {Promise<object>} Sources, problems, prices and units
	 */
	async getSourcesOverview() {
		const sources = await this.buildSourceSummaries();
		const {problems, passed} = sourceOverview.buildProblems(sources, Date.now());
		for (const source of sources) source.status = sourceOverview.getSourceStatus(source, problems);
		try {
			await this.writeProblemStates(problems);
		} catch (error) {
			this.errorHandling('[getSourcesOverview] problem states', error);
		}
		return {
			ok: true,
			sources,
			problems,
			passed,
			checkedAt: Date.now(),
			priceDefinitions: this.getPriceDefinitionList(),
			units: Object.keys(this.unitPriceDef.unitConfig),
			// Category and power of ten of each unit, so the wizard checks units like the adapter (#1313)
			unitInfo: {...this.unitPriceDef.unitConfig},
			currency: this.currency,
		};
	}

	/**
	 * Run an instant action requested through sendTo (settings page, scripts).
	 * @param {string} command - Message command
	 * @param {Record<string, unknown>} message - Message payload
	 * @returns {Promise<object>} Response for the callback
	 */
	async handleActionMessage(command, message) {
		const dryRun = message.dryRun === true;
		if (command === 'getSources' || command === 'checkProblems') return this.getSourcesOverview();
		if (command === 'saveSource') return this.saveSource(message.source, message.settings, dryRun);
		if (command === 'setSourceEnabled') return this.setSourceEnabled(message.source, message.enabled);
		if (command === 'findCandidates') return this.findSourceCandidates(message.query);
		if (command === 'deleteSourceData') {
			return this.deleteSourceData(message.source, message.outputId, dryRun);
		}
		if (command === 'exportData') return this.exportSourceData(message.source, message.outputId);
		if (command === 'recalcCosts') {
			const from = typeof message.from === 'number' ? message.from : Date.parse(String(message.from));
			if (!Number.isFinite(from) || from > Date.now()) return {error: 'invalidDate', message: `Date ${JSON.stringify(message.from)} is not valid`};
			let stateIDs;
			if (message.priceDefinition) {
				stateIDs = Object.keys(this.activeStates).filter(id => this.activeStates[id].stateDetails
					&& this.usesPriceDefinition(this.activeStates[id].stateDetails, String(message.priceDefinition)));
			} else {
				const resolved = this.resolveActionSource(message.source);
				if ('error' in resolved) return resolved;
				stateIDs = [resolved.stateID];
			}
			return this.recalculateCosts(stateIDs, from, dryRun);
		}
		const resolved = this.resolveActionSource(message.source);
		if ('error' in resolved) return resolved;
		if (command === 'setCumulative') return this.alignMeterReading(resolved.stateID, message.value, dryRun);
		if (command === 'switchSource') return this.switchSource(resolved.stateID, message.target, dryRun);
		return this.applyMeterSwap(resolved.stateID, message.oldEnd, message.newStart, message.date, dryRun);
	}

	/**
	 * Commands that change settings or data are accepted from Admin, scripts and Node-RED only.
	 * Visualisations and web or socket clients, where restricted users may act, can read (#1305).
	 * @param {string} command - Message command
	 * @param {unknown} from - Sender, for example system.adapter.admin.0
	 * @returns {boolean} Whether the sender may run the command
	 */
	isSenderAllowed(command, from) {
		if (['getSources', 'checkProblems', 'findCandidates', 'exportData'].includes(command)) return true;
		if (typeof from !== 'string') return false;
		if (from === `system.adapter.${this.namespace}`) return true;
		return /^system\.adapter\.(admin|javascript|node-red)\.\d+$/.test(from);
	}

	//Function to handle messages from State settings and provide Unit and Price definitions
	async onMessage(obj) {
		if (!obj) return;
		// Every command answers, also when it fails or is unknown (#1305)
		try {
			await this.handleMessage(obj);
		} catch (error) {
			this.errorHandling(`[onMessage] ${obj.command}`, error);
			if (obj.callback) this.sendTo(obj.from, obj.command, {error: 'failed', message: error instanceof Error ? error.message : String(error)}, obj.callback);
		}
	}

	/**
	 * @param {ioBroker.Message} obj - Message from Admin or a script
	 */
	async handleMessage(obj) {
		switch (obj.command) {
			case 'getPriceDefinitions':
				if (obj.callback) {

					const priceDefinitionArray = [];
					for (const priceDefinition in this.unitPriceDef.pricesConfig){
						priceDefinitionArray.push({label: priceDefinition, value: priceDefinition});
					}
					this.sendTo(obj.from, obj.command, priceDefinitionArray, obj.callback);
				}
				break;

			case 'getUnits':
				if (obj.callback) {

					const unitArray = [];

					unitArray.push({label: 'Detect automatically', value: 'Detect automatically'});
					for (const priceDefinition in this.unitPriceDef.unitConfig){
						unitArray.push({label: priceDefinition, value: priceDefinition});
					}
					this.sendTo(obj.from, obj.command, unitArray, obj.callback);
				}
				break;

			case 'getStartValueContext':
				if (obj.callback) {
					const message = obj.message && typeof obj.message === 'object' ? obj.message : {};
					this.sendTo(obj.from, obj.command, await this.getStartValueContext(message.id), obj.callback);
				}
				break;

			case 'getBasicRateSources':
				if (obj.callback) {
					this.sendTo(obj.from, obj.command, this.getBasicRateSources(), obj.callback);
				}
				break;

			case 'getUsedOutputIds':
				if (obj.callback) {
					this.sendTo(obj.from, obj.command, await this.getUsedOutputIds(), obj.callback);
				}
				break;

			case 'recoverPeriods': {
				// Optional source: only this source, otherwise all sources (#1292)
				const source = obj.message && typeof obj.message === 'object' && typeof obj.message.source === 'string' ? obj.message.source : undefined;
				if (source && !this.activeStates[source]) {
					if (obj.callback) this.sendTo(obj.from, obj.command, {error: 'sourceNotActive', message: `${source} is not active`}, obj.callback);
					break;
				}
				this.log.info(`Period rollover${source ? ` of ${source}` : ''} requested by ${obj.from}`);
				const recovered = await this.runPeriodRollovers(`message from ${obj.from}`, source);
				if (obj.callback) this.sendTo(obj.from, obj.command, {recovered}, obj.callback);
				break;
			}

			case 'getSources':
			case 'checkProblems':
			case 'saveSource':
			case 'setSourceEnabled':
			case 'findCandidates':
			case 'setCumulative':
			case 'meterSwap':
			case 'recalcCosts':
			case 'exportData':
			case 'switchSource':
			case 'deleteSourceData': {
				let response;
				try {
					response = this.isSenderAllowed(obj.command, obj.from)
						? await this.handleActionMessage(obj.command, obj.message || {})
						: {error: 'senderNotAllowed', message: `${obj.command} is not accepted from ${obj.from}`};
				} catch (error) {
					this.errorHandling(`[onMessage] ${obj.command}`, error);
					response = {error: 'failed', message: error instanceof Error ? error.message : String(error)};
				}
				if (obj.callback) this.sendTo(obj.from, obj.command, response, obj.callback);
				break;
			}
			default:
				if (obj.callback) this.sendTo(obj.from, obj.command, {error: 'unknownCommand', message: `Unknown command ${obj.command}`}, obj.callback);
		}
	}

	/**
	 * Is called when adapter shuts down - callback has to be called under any circumstances!
	 * @param {() => void} callback - Signals that adapter shutdown is complete
	 */
	onUnload(callback) {
		this.unloading = true;
		try {
			if (this.resetDayJob) {
				this.resetDayJob.stop();
				this.resetDayJob = null;
			}
			if (this.periodCheckInterval) {
				this.clearInterval(this.periodCheckInterval);
				this.periodCheckInterval = null;
			}
			if (this.calcBlockTimer) {
				this.clearTimeout(this.calcBlockTimer);
				this.calcBlockTimer = null;
			}
			for (const timer of Object.values(this.statisticsJsonTimers)) {
				this.clearTimeout(timer);
			}
			if (this.groupSumTimer) {
				this.clearTimeout(this.groupSumTimer);
				this.groupSumTimer = null;
			}
			this.statisticsJsonTimers = {};
			this.log.info(`SourceAnalytix stopped, now you have to calculate by yourself :'( ...`);
			callback();
		} catch {
			callback();
		}
	}

}

if (require.main !== module) {
	// Export the constructor in compact mode
	/**
	 * @param {Partial<utils.AdapterOptions>} [options] - Adapter startup options
	 */
	const startAdapter = (options) => new Sourceanalytix(options);
	startAdapter.Sourceanalytix = Sourceanalytix;
	module.exports = startAdapter;
} else {
	// otherwise start the instance directly
	new Sourceanalytix();

}
