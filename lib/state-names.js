'use strict';

const LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];

/**
 * Builds a translation object from values in the order of LANGUAGES.
 * @param {string[]} values - Translations
 * @returns {Record<string, string>} ioBroker translation object
 */
function translations(values) {
	return Object.fromEntries(LANGUAGES.map((lang, index) => [lang, values[index]]));
}

const CATEGORY_NAMES = {
	consumed: translations(['Consumption', 'Verbrauch', 'Потребление', 'Consumo', 'Verbruik', 'Consommation', 'Consumo', 'Consumo', 'Zużycie', 'Споживання', '用量']),
	delivered: translations(['Delivery', 'Lieferung', 'Отдача', 'Injeção', 'Teruglevering', 'Injection', 'Immissione', 'Entrega', 'Oddawanie', 'Віддача', '上网电量']),
	costs: translations(['Costs', 'Kosten', 'Затраты', 'Custos', 'Kosten', 'Coûts', 'Costi', 'Costes', 'Koszty', 'Витрати', '费用']),
	earnings: translations(['Earnings', 'Erträge', 'Доходы', 'Receitas', 'Opbrengsten', 'Revenus', 'Ricavi', 'Ingresos', 'Przychody', 'Доходи', '收益']),
	meterReadings: translations(['Meter reading', 'Zählerstand', 'Показания', 'Leitura', 'Meterstand', 'Relevé', 'Lettura', 'Lectura', 'Stan licznika', 'Показання', '电表读数']),
};

const FOLDER_NAMES = {
	...CATEGORY_NAMES,
	currentYear: translations(['Current year', 'Laufendes Jahr', 'Текущий год', 'Ano atual', 'Huidig jaar', 'Année en cours', 'Anno corrente', 'Año en curso', 'Bieżący rok', 'Поточний рік', '本年']),
	weeks: translations(['Weeks', 'Wochen', 'Недели', 'Semanas', 'Weken', 'Semaines', 'Settimane', 'Semanas', 'Tygodnie', 'Тижні', '周']),
	months: translations(['Months', 'Monate', 'Месяцы', 'Meses', 'Maanden', 'Mois', 'Mesi', 'Meses', 'Miesiące', 'Місяці', '月']),
	quarters: translations(['Quarters', 'Quartale', 'Кварталы', 'Trimestres', 'Kwartalen', 'Trimestres', 'Trimestri', 'Trimestres', 'Kwartały', 'Квартали', '季度']),
	priceDefinitions: translations(['Price definitions', 'Preisdefinitionen', 'Определения цен', 'Definições de preços', 'Prijsdefinities', 'Définitions de prix', 'Definizioni dei prezzi', 'Definiciones de precios', 'Definicje cen', 'Визначення цін', '价格定义']),
	groups: translations(['Groups', 'Gruppen', 'Группы', 'Grupos', 'Groepen', 'Groupes', 'Gruppi', 'Grupos', 'Grupy', 'Групи', '分组']),
};

/** First level of the instance that holds no output of a source */
const SHARED_ROOTS = ['groups', 'priceDefinitions'];

const PERIOD_NAMES = {
	'01_currentDay': translations(['today', 'heute', 'сегодня', 'hoje', 'vandaag', 'aujourd\'hui', 'oggi', 'hoy', 'dzisiaj', 'сьогодні', '今天']),
	'01_previousDay': translations(['yesterday', 'gestern', 'вчера', 'ontem', 'gisteren', 'hier', 'ieri', 'ayer', 'wczoraj', 'учора', '昨天']),
	'02_currentWeek': translations(['this week', 'diese Woche', 'эта неделя', 'esta semana', 'deze week', 'cette semaine', 'questa settimana', 'esta semana', 'ten tydzień', 'цей тиждень', '本周']),
	'02_previousWeek': translations(['last week', 'letzte Woche', 'прошлая неделя', 'semana passada', 'vorige week', 'semaine dernière', 'settimana scorsa', 'semana pasada', 'poprzedni tydzień', 'минулий тиждень', '上周']),
	'03_currentMonth': translations(['this month', 'dieser Monat', 'этот месяц', 'este mês', 'deze maand', 'ce mois-ci', 'questo mese', 'este mes', 'ten miesiąc', 'цей місяць', '本月']),
	'03_previousMonth': translations(['last month', 'Vormonat', 'прошлый месяц', 'mês passado', 'vorige maand', 'mois dernier', 'mese scorso', 'mes pasado', 'poprzedni miesiąc', 'минулий місяць', '上月']),
	'04_currentQuarter': translations(['this quarter', 'dieses Quartal', 'этот квартал', 'este trimestre', 'dit kwartaal', 'ce trimestre', 'questo trimestre', 'este trimestre', 'ten kwartał', 'цей квартал', '本季度']),
	'04_previousQuarter': translations(['last quarter', 'Vorquartal', 'прошлый квартал', 'trimestre passado', 'vorig kwartaal', 'trimestre dernier', 'trimestre scorso', 'trimestre pasado', 'poprzedni kwartał', 'минулий квартал', '上季度']),
	'05_currentYear': translations(['this year', 'dieses Jahr', 'этот год', 'este ano', 'dit jaar', 'cette année', 'quest\'anno', 'este año', 'ten rok', 'цей рік', '今年']),
	'05_previousYear': translations(['last year', 'Vorjahr', 'прошлый год', 'ano passado', 'vorig jaar', 'année dernière', 'anno scorso', 'año pasado', 'poprzedni rok', 'минулий рік', '去年']),
	'06_currentBillingYear': translations(['this billing year', 'dieses Abrechnungsjahr', 'этот расчётный год', 'este ano de faturação', 'dit afrekenjaar', 'cette année de facturation', 'questo anno di fatturazione', 'este año de facturación', 'ten rok rozliczeniowy', 'цей розрахунковий рік', '本结算年度']),
	'09_forecastYear': translations(['forecast for the year', 'Prognose für das Jahr', 'прогноз на год', 'previsão para o ano', 'prognose voor het jaar', 'prévision pour l\'année', 'previsione per l\'anno', 'previsión para el año', 'prognoza na rok', 'прогноз на рік', '全年预测']),
	'06_previousBillingYear': translations(['last billing year', 'voriges Abrechnungsjahr', 'прошлый расчётный год', 'ano de faturação anterior', 'vorig afrekenjaar', 'année de facturation précédente', 'anno di fatturazione precedente', 'año de facturación anterior', 'poprzedni rok rozliczeniowy', 'минулий розрахунковий рік', '上一结算年度']),
};

/**
 * Readable, translated name of a period state, such as "Consumption · today" (#1318).
 * @param {string} category - consumed, delivered, costs, earnings or meterReadings
 * @param {string} period - State name such as 01_currentDay
 * @returns {Record<string, string> | null} Translation object, null for other states
 */
function getPeriodStateName(category, period) {
	const categoryName = Reflect.get(CATEGORY_NAMES, category);
	const periodName = Reflect.get(PERIOD_NAMES, period);
	if (!categoryName || !periodName) return null;
	return Object.fromEntries(LANGUAGES.map(lang => [lang, `${categoryName[lang]} · ${periodName[lang]}`]));
}

/**
 * Role of a consumption or delivery state (#1318). Energy gets the energy roles, everything
 * else stays a plain value.
 * @param {string} category - consumed, delivered, costs, earnings or meterReadings
 * @param {string | undefined} unitCategory - Unit category of the state, such as Watt_hour
 * @returns {string} ioBroker state role
 */
function getStateRole(category, unitCategory) {
	if (unitCategory !== 'Watt_hour') return 'value';
	if (category === 'consumed') return 'value.energy.consumed';
	if (category === 'delivered') return 'value.energy.produced';
	return 'value';
}

/**
 * Folders an object needs above itself (#1375). The output folder of a source is a device
 * object that is created with its settings, so it is never part of the result.
 * @param {string} id - Object ID relative to the instance
 * @returns {string[]} Folder IDs, outermost first
 */
function getParentFolderIds(id) {
	const parts = id.split('.');
	const parents = [];
	for (let length = SHARED_ROOTS.includes(parts[0]) ? 1 : 2; length < parts.length; length++) {
		parents.push(parts.slice(0, length).join('.'));
	}
	return parents;
}

/**
 * Compare the folders of the object tree with the states in it (#1375).
 * @param {Array<{id: string, type?: string}>} objects - All objects of the instance, relative IDs
 * @returns {{missing: string[], empty: string[]}} Folders to create (outermost first) and folders without any object to delete (innermost first)
 */
function compareFolders(objects) {
	const existing = new Set(objects.map(object => object.id));
	const needed = new Set();
	for (const object of objects) {
		if (object.type === 'folder') continue;
		for (const parent of getParentFolderIds(object.id)) needed.add(parent);
	}
	return {
		missing: [...needed].filter(id => !existing.has(id)).sort(),
		empty: objects
			.filter(object => object.type === 'folder' && !needed.has(object.id)
				&& (object.id.includes('.') || SHARED_ROOTS.includes(object.id)))
			.map(object => object.id).sort().reverse(),
	};
}

/**
 * @param {string} id - Folder ID relative to the instance
 * @returns {{type: 'folder', common: {name: string | Record<string, string>}, native: object}} Folder object
 */
function getFolderObject(id) {
	const name = id.slice(id.lastIndexOf('.') + 1);
	return {type: 'folder', common: {name: Object.hasOwn(FOLDER_NAMES, name) ? Reflect.get(FOLDER_NAMES, name) : name}, native: {}};
}

module.exports = {
	compareFolders,
	getFolderObject,
	getParentFolderIds,
	getPeriodStateName,
	getStateRole,
};
