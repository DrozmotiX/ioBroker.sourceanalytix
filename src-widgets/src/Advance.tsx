import type React from 'react';
import type { RxWidgetInfo } from '@iobroker/types-vis-2';
import { Box, Typography } from '@mui/material';
import { AccountBalanceWallet, Payments, Savings } from '@mui/icons-material';

import SaWidget, { type SaRxData, type SaWidgetState } from './SaWidget';
import { advanceIds, loadBillingStart } from './data';
import { Empty, Header, Label, Meter, Rows, money, quantity, t } from './ui';

interface AdvanceRxData extends SaRxData {
    showForecast: boolean;
}

interface AdvanceState extends SaWidgetState {
    billingStart: number;
}

/** Advance payments of one source against its costs, with the forecast of the year */
export default class Advance extends SaWidget<AdvanceRxData, AdvanceState> {
    static getWidgetInfo(): RxWidgetInfo {
        return {
            id: 'tplSourceAnalytixAdvance',
            visSet: 'sourceanalytix',
            visWidgetLabel: 'widget_advance',
            visName: 'Advance payment',
            visAttrs: [
                {
                    name: 'common',
                    fields: [
                        ...SaWidget.commonFields('source'),
                        { name: 'showForecast', label: 'show_forecast', type: 'checkbox', default: true },
                    ],
                },
            ],
            visDefaultStyle: { width: 340, height: 360, position: 'relative' },
            visPrev: 'widgets/sourceanalytix/img/prev_advance.png',
        };
    }

    getWidgetInfo(): RxWidgetInfo {
        return Advance.getWidgetInfo();
    }

    async componentDidMount(): Promise<void> {
        await super.componentDidMount();
        this.setState({ billingStart: await loadBillingStart(this.socket, this.instance) });
    }

    saStateIds(): string[] {
        return this.source ? Object.values(advanceIds(this.source)) : [];
    }

    renderSa(): React.JSX.Element {
        const source = this.source;
        if (!source) {
            return <Empty loaded={this.state.loaded} />;
        }
        const data = this.state.rxData;
        const ids = advanceIds(source);
        const paid = this.value(ids.paid);
        const balance = this.value(ids.balance);
        const costs = paid !== null && balance !== null ? paid - balance : null;
        const start = this.state.billingStart || 1;
        const subtitle = start > 1 ? t('billing_since', `01.${String(start).padStart(2, '0')}.`) : t('calendar_year');
        const refund = (balance ?? 0) >= 0;
        return (
            <Box>
                <Header
                    avatar={<AccountBalanceWallet />}
                    title={data.widgetTitle || source.name}
                    subtitle={subtitle}
                />
                {paid === null ? (
                    <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 1.5 }}>{t('no_advance')}</Typography>
                ) : (
                    <>
                        <Rows
                            rows={[
                                [t('advance_paid'), money(paid, source.currency)],
                                [t('costs_so_far'), money(costs, source.currency)],
                            ]}
                        />
                        <Meter percent={paid && costs !== null ? (costs / paid) * 100 : 0} />
                        <Label>
                            {paid && costs !== null ? t('costs_share', Math.round((costs / paid) * 100)) : ''}
                        </Label>
                        <Box
                            sx={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 1.25,
                                mt: 1.5,
                                px: 1.5,
                                py: 1.25,
                                borderRadius: 1,
                                color: refund ? 'success.main' : 'error.main',
                                bgcolor: refund ? 'rgba(46,125,50,.10)' : 'rgba(211,47,47,.10)',
                            }}
                        >
                            {refund ? <Savings /> : <Payments />}
                            <Box
                                component="span"
                                sx={{ fontSize: 14, lineHeight: 1.3 }}
                            >
                                {t(refund ? 'expected_refund' : 'expected_payment')}
                            </Box>
                            <Box
                                component="span"
                                sx={{ ml: 'auto', fontSize: 20, whiteSpace: 'nowrap' }}
                            >
                                {money(balance, source.currency, true)}
                            </Box>
                        </Box>
                    </>
                )}
                {data.showForecast !== false ? (
                    <Rows
                        rows={[
                            [t('forecast_money'), money(this.value(ids.forecastMoney), source.currency)],
                            [t('forecast_quantity'), quantity(this.value(ids.forecastQuantity), source.unit)],
                        ]}
                    />
                ) : null}
            </Box>
        );
    }
}
