// Reads the sources of a SourceAnalytix instance from its objects, so the widgets need no command
// of the adapter and work for every user who may read the objects.
import type { Connection } from '@iobroker/socket-client';

export type QuantityCategory = 'consumed' | 'delivered';
export type MoneyCategory = 'costs' | 'earnings';

export interface SaSource {
    /** Folder under the instance, the "Technical ID" of the settings page */
    id: string;
    /** Full ID of the folder, such as sourceanalytix.0.strom */
    root: string;
    name: string;
    /** Datapoint that SourceAnalytix reads */
    sourceState: string;
    /** ID part of the sum group, empty without group */
    group: string;
    quantity: QuantityCategory;
    money: MoneyCategory;
    unit: string;
    currency: string;
    icon: string;
}

export interface SaGroup {
    id: string;
    name: string;
}

export interface SaProblem {
    source: string;
    severity: string;
    text?: string;
}

export const PERIODS = ['day', 'week', 'month', 'quarter', 'year'] as const;
export type Period = (typeof PERIODS)[number];

const PERIOD_STATES: Record<Period, [string, string]> = {
    day: ['01_currentDay', '01_previousDay'],
    week: ['02_currentWeek', '02_previousWeek'],
    month: ['03_currentMonth', '03_previousMonth'],
    quarter: ['04_currentQuarter', '04_previousQuarter'],
    year: ['05_currentYear', '05_previousYear'],
};

export const MONTHS = [
    '01_January',
    '02_February',
    '03_March',
    '04_April',
    '05_May',
    '06_June',
    '07_July',
    '08_August',
    '09_September',
    '10_October',
    '11_November',
    '12_December',
];

/**
 * Same rule as lib/group-sums.js
 *
 * @param name
 */
export function groupId(name: unknown): string {
    return typeof name === 'string' ? name.trim().replace(/[^a-zA-Z0-9_-]/g, '_') : '';
}

function text(name: ioBroker.StringOrTranslated | undefined, lang: string, fallback: string): string {
    if (!name) {
        return fallback;
    }
    if (typeof name === 'string') {
        return name;
    }
    return (name as Record<string, string>)[lang] || name.en || fallback;
}

/**
 * Same icons as the cards of the settings page (src-admin/src/api.ts)
 *
 * @param unit
 * @param money
 * @param name
 */
export function sourceIcon(unit: string, money: MoneyCategory, name: string): string {
    const lower = name.toLowerCase();
    if (money === 'earnings') {
        return 'solar_power';
    }
    if (unit === 'm³' && /gas/.test(lower)) {
        return 'local_fire_department';
    }
    if (unit === 'm³' || unit === 'l') {
        return 'water_drop';
    }
    if (/wärmepumpe|heat/.test(lower)) {
        return 'heat_pump';
    }
    if (/wasch|trockner|wash|dry/.test(lower)) {
        return 'local_laundry_service';
    }
    return 'bolt';
}

const cache = new Map<string, Promise<SaSource[]>>();

async function readSources(socket: Connection, instance: string, lang: string): Promise<SaSource[]> {
    const devices = await socket.getObjectViewSystem('device', `${instance}.`, `${instance}.香`);
    const result: SaSource[] = [];
    for (const [root, obj] of Object.entries(devices || {})) {
        const sourceState = (obj?.native as { sourceState?: string } | undefined)?.sourceState;
        if (!sourceState || root.split('.').length !== 3) {
            continue;
        }
        const id = root.split('.')[2];
        const delivered = await socket.getObject(`${root}.currentYear.delivered.05_currentYear`).catch(() => null);
        const quantity: QuantityCategory = delivered ? 'delivered' : 'consumed';
        const money: MoneyCategory = delivered ? 'earnings' : 'costs';
        const [quantityObj, moneyObj, sourceObj] = await Promise.all([
            delivered || socket.getObject(`${root}.currentYear.consumed.05_currentYear`).catch(() => null),
            socket.getObject(`${root}.currentYear.${money}.05_currentYear`).catch(() => null),
            socket.getObject(sourceState).catch(() => null),
        ]);
        const custom = (sourceObj?.common as { custom?: Record<string, Record<string, unknown>> } | undefined)
            ?.custom?.[instance];
        const name = text(obj.common?.name, lang, id);
        const unit = ((quantityObj?.common as ioBroker.StateCommon | undefined)?.unit || '').toString();
        result.push({
            id,
            root,
            name,
            sourceState,
            group: groupId(custom?.sumGroup),
            quantity,
            money,
            unit,
            currency: ((moneyObj?.common as ioBroker.StateCommon | undefined)?.unit || '€').toString(),
            icon: sourceIcon(unit, money, name),
        });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Sources of an instance, read once per page and kept for a minute
 *
 * @param socket
 * @param instance
 * @param lang
 */
export function loadSources(socket: Connection, instance: string, lang: string): Promise<SaSource[]> {
    const key = `${instance}|${lang}`;
    let promise = cache.get(key);
    if (!promise) {
        promise = readSources(socket, instance, lang).catch(error => {
            cache.delete(key);
            console.error(`SourceAnalytix widgets: cannot read sources of ${instance}: ${error}`);
            return [];
        });
        cache.set(key, promise);
        setTimeout(() => cache.delete(key), 60_000);
    }
    return promise;
}

export async function loadGroups(socket: Connection, instance: string, lang: string): Promise<SaGroup[]> {
    const channels = await socket.getObjectViewSystem('channel', `${instance}.groups.`, `${instance}.groups.香`);
    return Object.entries(channels || {})
        .filter(([id]) => id.split('.').length === 4)
        .map(([id, obj]) => ({ id: id.split('.')[3], name: text(obj.common?.name, lang, id.split('.')[3]) }));
}

export function periodState(period: Period, previous = false): string {
    return PERIOD_STATES[period][previous ? 1 : 0];
}

/**
 * State IDs of the current and previous period of a source
 *
 * @param source
 * @param period
 */
export function periodIds(source: SaSource, period: Period): Record<string, string> {
    const [current, previous] = PERIOD_STATES[period];
    const base = `${source.root}.currentYear`;
    return {
        quantity: `${base}.${source.quantity}.${current}`,
        quantityPrevious: `${base}.${source.quantity}.${previous}`,
        money: `${base}.${source.money}.${current}`,
        moneyPrevious: `${base}.${source.money}.${previous}`,
    };
}

/**
 * Worst status of a source from info.problems
 *
 * @param problems
 * @param source
 */
export function sourceStatus(problems: SaProblem[], source: SaSource | undefined): SaProblem | null {
    if (!source) {
        return null;
    }
    const own = problems.filter(problem => problem.source === source.sourceState);
    return own.find(problem => problem.severity === 'error') || own[0] || null;
}

export function parseProblems(value: unknown): SaProblem[] {
    if (typeof value !== 'string') {
        return [];
    }
    try {
        const parsed: unknown = JSON.parse(value);
        return Array.isArray(parsed) ? (parsed as SaProblem[]) : [];
    } catch {
        return [];
    }
}

/**
 * First month of the billing year (1 = January), from the instance settings
 *
 * @param socket
 * @param instance
 */
export async function loadBillingStart(socket: Connection, instance: string): Promise<number> {
    try {
        const obj = await socket.getObject(`system.adapter.${instance}`);
        const month = Number((obj?.native as { billingStartMonth?: unknown } | undefined)?.billingStartMonth);
        return month >= 1 && month <= 12 ? Math.floor(month) : 1;
    } catch {
        return 1;
    }
}

/**
 * IDs of the advance payment and forecast states of a source
 *
 * @param source
 */
export function advanceIds(source: SaSource): Record<string, string> {
    const base = `${source.root}.currentYear`;
    return {
        paid: `${base}.costs.07_advancePaid`,
        balance: `${base}.costs.08_advanceBalance`,
        forecastMoney: `${base}.${source.money}.09_forecastYear`,
        forecastQuantity: `${base}.${source.quantity}.09_forecastYear`,
    };
}
