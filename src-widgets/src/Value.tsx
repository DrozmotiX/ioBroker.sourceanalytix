import type React from 'react';
import type { RxWidgetInfo } from '@iobroker/types-vis-2';
import { Box, Typography } from '@mui/material';
import { SouthEast, NorthEast } from '@mui/icons-material';

import SaWidget, { type SaRxData } from './SaWidget';
import { PERIODS, periodIds, type Period } from './data';
import { Empty, Header, money, nf, quantity, t } from './ui';

interface ValueRxData extends SaRxData {
    period: Period;
    showCosts: boolean;
    showPrevious: boolean;
}

/** One value, large, with the comparison to the previous period */
export default class Value extends SaWidget<ValueRxData> {
    static getWidgetInfo(): RxWidgetInfo {
        return {
            id: 'tplSourceAnalytixValue',
            visSet: 'sourceanalytix',
            visWidgetLabel: 'widget_value',
            visName: 'Value',
            visAttrs: [
                {
                    name: 'common',
                    fields: [
                        ...SaWidget.commonFields('source'),
                        {
                            name: 'period',
                            label: 'period',
                            type: 'select',
                            options: PERIODS.map(period => ({ value: period, label: `period_${period}` })),
                            default: 'day',
                        },
                        { name: 'showCosts', label: 'show_costs', type: 'checkbox', default: true },
                        { name: 'showPrevious', label: 'show_previous', type: 'checkbox', default: true },
                    ],
                },
            ],
            visDefaultStyle: { width: 260, height: 200, position: 'relative' },
            visPrev: 'widgets/sourceanalytix/img/prev_value.png',
        };
    }

    getWidgetInfo(): RxWidgetInfo {
        return Value.getWidgetInfo();
    }

    get period(): Period {
        return PERIODS.includes(this.state.rxData.period) ? this.state.rxData.period : 'day';
    }

    saStateIds(): string[] {
        return this.source ? Object.values(periodIds(this.source, this.period)) : [];
    }

    renderSa(): React.JSX.Element {
        const source = this.source;
        if (!source) {
            return <Empty loaded={this.state.loaded} />;
        }
        const data = this.state.rxData;
        const ids = periodIds(source, this.period);
        const current = this.value(ids.quantity);
        const previous = this.value(ids.quantityPrevious);
        const delivered = source.quantity === 'delivered';
        const diff = current !== null && previous !== null ? current - previous : null;
        // Less consumption is good, more delivery is good
        const good = diff !== null && (delivered ? diff >= 0 : diff <= 0);
        return (
            <Box>
                <Header
                    icon={source.icon}
                    title={data.widgetTitle || `${source.name} · ${t(`period_${this.period}`)}`}
                    subtitle={t(delivered ? 'delivered' : 'consumed')}
                />
                <Typography sx={{ fontSize: 40, lineHeight: 1.1, mt: 1.25, whiteSpace: 'nowrap' }}>
                    {nf(current, current !== null && current < 10 ? 2 : 1)}
                    <Box
                        component="span"
                        sx={{ fontSize: 18, color: 'text.secondary', ml: 1 }}
                    >
                        {source.unit}
                    </Box>
                </Typography>
                {data.showCosts !== false ? (
                    <Typography sx={{ fontSize: 15 }}>{money(this.value(ids.money), source.currency)}</Typography>
                ) : null}
                {data.showPrevious !== false && diff !== null ? (
                    <Box
                        sx={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 0.5,
                            fontSize: 13,
                            color: good ? 'success.main' : 'warning.main',
                        }}
                    >
                        {diff <= 0 ? <SouthEast sx={{ fontSize: 18 }} /> : <NorthEast sx={{ fontSize: 18 }} />}
                        {t(
                            diff <= 0 ? 'less_than' : 'more_than',
                            quantity(Math.abs(diff), source.unit),
                            t(`previous_${this.period}`),
                        )}
                    </Box>
                ) : null}
                {data.showPrevious !== false ? (
                    <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1.5 }}>
                        {`${t(`previous_${this.period}_cap`)}: ${quantity(previous, source.unit)}`}
                        {data.showCosts !== false ? ` · ${money(this.value(ids.moneyPrevious), source.currency)}` : ''}
                    </Typography>
                ) : null}
            </Box>
        );
    }
}
