'use strict';

const assert = require('node:assert/strict');
const jsonConfig = require('../../admin/jsonConfig.json');
const {parsePriceValue} = require('../../lib/dynamic-pricing');

const priceFields = ['uPpU', 'alternatePrice', 'uPpM'];
const languages = ['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn'];

describe('price fields accept decimal comma and leading zeros', () => {
	const items = jsonConfig.items._prices.items.pricesDefinition.items;

	it('uses text fields, because the admin number field drops "0," while typing', () => {
		for (const attr of priceFields) {
			const item = items.find(entry => entry.attr === attr);
			assert.equal(item.type, 'text', attr);
		}
	});

	it('accepts numbers with comma or dot and rejects other text', () => {
		for (const attr of priceFields) {
			const item = items.find(entry => entry.attr === attr);
			const validate = new Function('data', item.validator);
			for (const value of ['0,31', '0.31', '0', '0,', '0.', '-0,05', '12', '', 0.31, 0, undefined]) {
				assert.equal(validate({[attr]: value}), true, `${attr} ${value}`);
			}
			for (const value of ['abc', '0,3,1', '1.2.3']) {
				assert.equal(validate({[attr]: value}), false, `${attr} ${value}`);
			}
		}
	});

	it('has no clear button, which would cover the whole field in the narrow table (#1379)', () => {
		for (const attr of priceFields) {
			assert.equal(items.find(entry => entry.attr === attr).noClearButton, true, attr);
		}
	});

	it('translates the error text in all languages', () => {
		const item = items.find(entry => entry.attr === 'uPpU');
		for (const lang of languages) {
			const translations = require(`../../admin/i18n/${lang}.json`);
			assert.ok(translations[item.validatorErrorText], lang);
		}
	});

	it('reads prices stored as text the same as numbers', () => {
		assert.equal(parsePriceValue('0,31'), 0.31);
		assert.equal(parsePriceValue(' 0.31 '), 0.31);
		assert.equal(parsePriceValue('12'), 12);
		assert.equal(parsePriceValue(0.31), 0.31);
		assert.equal(parsePriceValue(''), null);
		assert.equal(parsePriceValue('abc'), null);
	});
});
