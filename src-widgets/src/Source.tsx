import type React from 'react';
import type { RxWidgetInfo } from '@iobroker/types-vis-2';
import { Box, Typography } from '@mui/material';

import SaWidget, { type SaRxData } from './SaWidget';
import { periodIds, sourceStatus, type Period } from './data';
import { Empty, Header, Label, StatusChip, ago, money, quantity, t } from './ui';

interface SourceRxData extends SaRxData {
    showCosts: boolean;
    showTotal: boolean;
}

const COLUMNS: Period[] = ['day', 'month', 'year'];

/** Card of one source, like the overview of the settings page */
export default class Source extends SaWidget<SourceRxData> {
    static getWidgetInfo(): RxWidgetInfo {
        return {
            id: 'tplSourceAnalytixSource',
            visSet: 'sourceanalytix',
            visSetLabel: 'set_label',
            visSetColor: '#1f6fa8',
            visWidgetLabel: 'widget_source',
            visName: 'Source',
            visAttrs: [
                {
                    name: 'common',
                    fields: [
                        ...SaWidget.commonFields('source'),
                        { name: 'showTotal', label: 'show_total', type: 'checkbox', default: true },
                        { name: 'showCosts', label: 'show_costs', type: 'checkbox', default: true },
                    ],
                },
            ],
            visDefaultStyle: { width: 320, height: 230, position: 'relative' },
            visPrev: 'widgets/sourceanalytix/img/prev_source.png',
        };
    }

    getWidgetInfo(): RxWidgetInfo {
        return Source.getWidgetInfo();
    }

    saStateIds(): string[] {
        const source = this.source;
        if (!source) {
            return [];
        }
        return [
            `${source.root}.cumulativeReading`,
            ...COLUMNS.flatMap(period => {
                const ids = periodIds(source, period);
                return [ids.quantity, ids.money];
            }),
        ];
    }

    renderSa(): React.JSX.Element {
        const source = this.source;
        if (!source) {
            return <Empty loaded={this.state.loaded} />;
        }
        const data = this.state.rxData;
        const reading = `${source.root}.cumulativeReading`;
        const problem = sourceStatus(this.state.problems, source);
        return (
            <Box>
                <Header
                    icon={source.icon}
                    title={data.widgetTitle || source.name}
                    subtitle={`${t(source.quantity)} · ${source.unit}`}
                    right={<StatusChip problem={problem} />}
                />
                {data.showTotal !== false ? (
                    <Box sx={{ mt: 1.5 }}>
                        <Label>{t('total')}</Label>
                        <Typography sx={{ fontSize: 22, whiteSpace: 'nowrap' }}>
                            {quantity(this.value(reading), source.unit)}
                        </Typography>
                    </Box>
                ) : null}
                <Box
                    sx={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, minmax(0,1fr))',
                        gap: 1,
                        borderTop: 1,
                        borderColor: 'divider',
                        mt: 1.5,
                        pt: 1.5,
                    }}
                >
                    {COLUMNS.map(period => {
                        const ids = periodIds(source, period);
                        return (
                            <Box key={period}>
                                <Label>{t(`period_${period}`)}</Label>
                                <Typography sx={{ fontSize: 14, fontWeight: 500, whiteSpace: 'nowrap' }}>
                                    {quantity(this.value(ids.quantity), source.unit)}
                                </Typography>
                                {data.showCosts !== false ? (
                                    <Typography sx={{ fontSize: 13, color: 'text.secondary', whiteSpace: 'nowrap' }}>
                                        {money(this.value(ids.money), source.currency)}
                                    </Typography>
                                ) : null}
                            </Box>
                        );
                    })}
                </Box>
                <Typography sx={{ fontSize: 12, color: problem ? 'warning.main' : 'text.secondary', mt: 1.5 }}>
                    {problem?.text || ago(this.state.saTs[reading])}
                </Typography>
            </Box>
        );
    }
}
