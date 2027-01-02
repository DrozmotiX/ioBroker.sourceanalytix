import type React from 'react';
import type { RxWidgetInfo } from '@iobroker/types-vis-2';
import { Box, Typography } from '@mui/material';
import { ElectricalServices } from '@mui/icons-material';

import SaWidget, { type SaRxData, type SaWidgetState } from './SaWidget';
import { periodIds, type Period } from './data';
import { Empty, Header, Meter, Toggle, money, nf, quantity, t } from './ui';

type Range = 'day' | 'month';

interface ConsumersRxData extends SaRxData {
    range: Range;
}

interface ConsumersState extends SaWidgetState {
    range?: Range;
}

/** The sources of a sum group as tiles, each with its share of the group */
export default class Consumers extends SaWidget<ConsumersRxData, ConsumersState> {
    static getWidgetInfo(): RxWidgetInfo {
        return {
            id: 'tplSourceAnalytixConsumers',
            visSet: 'sourceanalytix',
            visWidgetLabel: 'widget_consumers',
            visName: 'Consumers',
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
                                { value: 'day', label: 'period_day' },
                                { value: 'month', label: 'period_month' },
                            ],
                            default: 'day',
                        },
                    ],
                },
            ],
            visDefaultStyle: { width: 560, height: 300, position: 'relative' },
            visPrev: 'widgets/sourceanalytix/img/prev_consumers.png',
        };
    }

    getWidgetInfo(): RxWidgetInfo {
        return Consumers.getWidgetInfo();
    }

    get range(): Range {
        return this.state.range || (this.state.rxData.range === 'month' ? 'month' : 'day');
    }

    saStateIds(): string[] {
        return this.groupSources.flatMap(source =>
            (['day', 'month'] as Period[]).flatMap(period => {
                const ids = periodIds(source, period);
                return [ids.quantity, ids.money];
            }),
        );
    }

    renderSa(): React.JSX.Element {
        const all = this.groupSources;
        const unit = all[0]?.unit || '';
        // Shares only make sense in one unit
        const sources = all.filter(source => source.unit === unit);
        const group = this.state.rxData.group;
        const header = (
            <Header
                avatar={<ElectricalServices />}
                title={this.state.rxData.widgetTitle || (group ? t('group_named', group) : t('all_sources'))}
                subtitle={t(this.range === 'day' ? 'share_day' : 'share_month')}
                right={
                    <Toggle
                        value={this.range}
                        options={[
                            { value: 'day', label: t('period_day') },
                            { value: 'month', label: t('period_month') },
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
        const values = sources.map(source => {
            const ids = periodIds(source, this.range);
            return { source, amount: this.value(ids.quantity), cost: this.value(ids.money) };
        });
        const sum = values.reduce((total, entry) => total + (entry.amount ?? 0), 0);
        const costSum = values.reduce((total, entry) => total + (entry.cost ?? 0), 0);
        const currency = sources[0].currency;
        const tile = { bgcolor: 'action.hover', borderRadius: 1, px: 1.5, py: 1.25 };
        return (
            <Box>
                {header}
                <Box
                    sx={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                        gap: 1.25,
                        mt: 1.5,
                    }}
                >
                    {values.map(({ source, amount, cost }) => {
                        const share = sum ? ((amount ?? 0) / sum) * 100 : 0;
                        return (
                            <Box
                                key={source.id}
                                sx={tile}
                            >
                                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 0.75, fontSize: 14 }}>
                                    <Typography
                                        noWrap
                                        sx={{ fontSize: 14, fontWeight: 500 }}
                                    >
                                        {source.name}
                                    </Typography>
                                    <Typography sx={{ fontSize: 12, color: 'text.secondary', flex: 'none' }}>
                                        {`${nf(share, 0)} %`}
                                    </Typography>
                                </Box>
                                <Typography sx={{ fontSize: 18, mt: 0.5, whiteSpace: 'nowrap' }}>
                                    {quantity(amount, source.unit)}
                                </Typography>
                                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                                    {money(cost, source.currency)}
                                </Typography>
                                <Meter percent={share} />
                            </Box>
                        );
                    })}
                    <Box sx={tile}>
                        <Typography sx={{ fontSize: 14, fontWeight: 500 }}>{t('sum_group')}</Typography>
                        <Typography sx={{ fontSize: 18, mt: 0.5, whiteSpace: 'nowrap' }}>
                            {quantity(sum, unit)}
                        </Typography>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                            {money(costSum, currency)}
                        </Typography>
                    </Box>
                </Box>
            </Box>
        );
    }
}
