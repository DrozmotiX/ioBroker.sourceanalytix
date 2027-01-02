import type React from 'react';
import type { RxWidgetInfo } from '@iobroker/types-vis-2';
import { Box } from '@mui/material';
import { BarChart } from '@mui/icons-material';

import SaWidget, { type SaRxData, type SaWidgetState } from './SaWidget';
import { MONTHS, type SaSource } from './data';
import { Bars, Legend } from './Bars';
import { Empty, Header, Toggle, nf, t } from './ui';

type Kind = 'quantity' | 'money';

interface CompareRxData extends SaRxData {
    kind: Kind;
}

interface CompareState extends SaWidgetState {
    kind?: Kind;
}

function monthIds(source: SaSource, kind: Kind, year: string): string[] {
    const category = kind === 'money' ? source.money : source.quantity;
    return MONTHS.map(month => `${source.root}.${year}.${category}.months.${month}`);
}

/** Months of this year against the same months of the previous year */
export default class Compare extends SaWidget<CompareRxData, CompareState> {
    static getWidgetInfo(): RxWidgetInfo {
        return {
            id: 'tplSourceAnalytixCompare',
            visSet: 'sourceanalytix',
            visWidgetLabel: 'widget_compare',
            visName: 'Month comparison',
            visAttrs: [
                {
                    name: 'common',
                    fields: [
                        ...SaWidget.commonFields('source'),
                        {
                            name: 'kind',
                            label: 'show',
                            type: 'select',
                            options: [
                                { value: 'quantity', label: 'quantity' },
                                { value: 'money', label: 'money' },
                            ],
                            default: 'quantity',
                        },
                        { name: '_help', type: 'help', text: 'help_months' },
                    ],
                },
            ],
            visDefaultStyle: { width: 560, height: 300, position: 'relative' },
            visPrev: 'widgets/sourceanalytix/img/prev_compare.png',
        };
    }

    getWidgetInfo(): RxWidgetInfo {
        return Compare.getWidgetInfo();
    }

    get kind(): Kind {
        return this.state.kind || (this.state.rxData.kind === 'money' ? 'money' : 'quantity');
    }

    saStateIds(): string[] {
        const source = this.source;
        if (!source) {
            return [];
        }
        const previousYear = String(new Date().getFullYear() - 1);
        return (['quantity', 'money'] as Kind[]).flatMap(kind => [
            ...monthIds(source, kind, 'currentYear'),
            ...monthIds(source, kind, previousYear),
        ]);
    }

    renderSa(): React.JSX.Element {
        const source = this.source;
        if (!source) {
            return <Empty loaded={this.state.loaded} />;
        }
        const now = new Date();
        const year = now.getFullYear();
        const kind = this.kind;
        const current = monthIds(source, kind, 'currentYear');
        const previous = monthIds(source, kind, String(year - 1));
        const formatter = new Intl.DateTimeFormat(this.lang === 'zh-cn' ? 'zh-CN' : this.lang, { month: 'short' });
        const rows = MONTHS.map((_month, index) => ({
            label: formatter.format(new Date(year, index, 1)).replace('.', ''),
            // Months after the running one still hold last year's value until the rollover
            current: index <= now.getMonth() ? this.value(current[index]) : null,
            previous: this.value(previous[index]),
            running: index === now.getMonth(),
        }));
        const unit = kind === 'money' ? source.currency : source.unit;
        return (
            <Box>
                <Header
                    avatar={<BarChart />}
                    title={this.state.rxData.widgetTitle || source.name}
                    subtitle={t('compare_subtitle', year, year - 1)}
                    right={
                        <Toggle
                            value={kind}
                            options={[
                                { value: 'quantity', label: source.unit || t('quantity') },
                                { value: 'money', label: source.currency },
                            ]}
                            onChange={value => this.setState({ kind: value })}
                        />
                    }
                />
                <Box sx={{ mt: 1 }}>
                    <Bars
                        rows={rows}
                        format={value => `${nf(value, value < 10 ? 1 : 0)} ${unit}`}
                        axis={value => nf(value, value < 10 ? 1 : 0)}
                    />
                </Box>
                <Legend
                    items={[{ label: String(year) }, { label: String(year - 1), previous: true }]}
                    note={t('month_running')}
                />
            </Box>
        );
    }
}
