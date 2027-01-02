import type React from 'react';
import type { RxWidgetInfo } from '@iobroker/types-vis-2';
import { Box } from '@mui/material';
import { Home, NorthEast, SouthEast } from '@mui/icons-material';

import SaWidget, { type SaRxData, type SaWidgetState } from './SaWidget';
import type { SaSource } from './data';
import { Table } from './Table';
import { Empty, Header, SourceIcon, Toggle, money, nf, quantity, t } from './ui';

type Range = 'month' | 'year';

interface MediaRxData extends SaRxData {
    range: Range;
}

interface MediaState extends SaWidgetState {
    range?: Range;
}

function ids(source: SaSource): Record<string, string> {
    const base = `${source.root}.currentYear`;
    return {
        month: `${base}.${source.quantity}.03_currentMonth`,
        monthMoney: `${base}.${source.money}.03_currentMonth`,
        previousMonth: `${base}.${source.quantity}.03_previousMonth`,
        year: `${base}.${source.quantity}.05_currentYear`,
        yearMoney: `${base}.${source.money}.05_currentYear`,
        forecast: `${base}.${source.quantity}.09_forecastYear`,
        previousYear: `${base}.${source.quantity}.05_previousYear`,
    };
}

/** All sources (or one sum group) below each other: month or year, costs and comparison */
export default class Media extends SaWidget<MediaRxData, MediaState> {
    static getWidgetInfo(): RxWidgetInfo {
        return {
            id: 'tplSourceAnalytixMedia',
            visSet: 'sourceanalytix',
            visWidgetLabel: 'widget_media',
            visName: 'Overview',
            visAttrs: [
                {
                    name: 'common',
                    fields: [
                        ...SaWidget.commonFields('group'),
                        {
                            name: 'range',
                            label: 'range',
                            type: 'select',
                            options: [
                                { value: 'month', label: 'range_month' },
                                { value: 'year', label: 'range_year' },
                            ],
                            default: 'month',
                        },
                    ],
                },
            ],
            visDefaultStyle: { width: 560, height: 260, position: 'relative' },
            visPrev: 'widgets/sourceanalytix/img/prev_media.png',
        };
    }

    getWidgetInfo(): RxWidgetInfo {
        return Media.getWidgetInfo();
    }

    get range(): Range {
        return this.state.range || (this.state.rxData.range === 'year' ? 'year' : 'month');
    }

    saStateIds(): string[] {
        return this.groupSources.flatMap(source => Object.values(ids(source)));
    }

    renderSa(): React.JSX.Element {
        const sources = this.groupSources;
        const year = this.range === 'year';
        const header = (
            <Header
                avatar={<Home />}
                title={this.state.rxData.widgetTitle || t('widget_media')}
                subtitle={t(year ? 'media_year' : 'media_month')}
                right={
                    <Toggle
                        value={this.range}
                        options={[
                            { value: 'month', label: t('range_month') },
                            { value: 'year', label: t('range_year') },
                        ]}
                        onChange={range => this.setState({ range })}
                    />
                }
            />
        );
        if (!sources.length) {
            return (
                <Box>
                    {header}
                    <Empty loaded={this.state.loaded} />
                </Box>
            );
        }
        let total = 0;
        const currency = sources[0].currency;
        const rows = sources.map(source => {
            const id = ids(source);
            const amount = this.value(year ? id.year : id.month);
            const cost = this.value(year ? id.yearMoney : id.monthMoney);
            if (source.money === 'costs' && source.currency === currency) {
                total += cost ?? 0;
            }
            let comparison: React.ReactNode = quantity(this.value(id.previousMonth), source.unit);
            let change: React.ReactNode = '';
            if (year) {
                const forecast = this.value(id.forecast);
                const previous = this.value(id.previousYear);
                comparison = quantity(forecast, source.unit);
                if (forecast !== null && previous) {
                    const percent = ((forecast - previous) / previous) * 100;
                    const good = source.quantity === 'delivered' ? percent >= 0 : percent <= 0;
                    change = (
                        <Box
                            component="span"
                            sx={{
                                color: good ? 'success.main' : 'warning.main',
                                display: 'inline-flex',
                                alignItems: 'center',
                            }}
                        >
                            {percent < 0 ? <SouthEast sx={{ fontSize: 16 }} /> : <NorthEast sx={{ fontSize: 16 }} />}
                            {`${percent > 0 ? '+' : ''}${nf(percent, 0)} %`}
                        </Box>
                    );
                }
            }
            return [
                <Box
                    key="name"
                    component="span"
                    sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}
                >
                    <SourceIcon
                        icon={source.icon}
                        size={18}
                        sx={{ color: 'primary.main' }}
                    />
                    {source.name}
                </Box>,
                quantity(amount, source.unit),
                source.money === 'earnings'
                    ? `${t('earnings')} ${money(cost, source.currency)}`
                    : money(cost, source.currency),
                comparison,
                change,
            ];
        });
        return (
            <Box>
                {header}
                <Table
                    head={[
                        t('source'),
                        t(year ? 'consumption_year' : 'consumption_month'),
                        t('costs'),
                        t(year ? 'forecast' : 'previous_month_cap'),
                        year ? t('against_previous_year') : '',
                    ]}
                    rows={rows}
                    foot={[t('sum_costs'), '', money(total, currency), '', '']}
                    hideOnNarrow={[3]}
                />
            </Box>
        );
    }
}
