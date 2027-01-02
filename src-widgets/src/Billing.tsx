import type React from 'react';
import type { RxWidgetInfo } from '@iobroker/types-vis-2';
import { Box } from '@mui/material';
import { Payments, ReceiptLong, Savings } from '@mui/icons-material';

import SaWidget, { type SaRxData, type SaWidgetState } from './SaWidget';
import { advanceIds, loadBillingStart } from './data';
import { Table } from './Table';
import { Empty, Header, money, t } from './ui';

interface BillingState extends SaWidgetState {
    billingStart: number;
}

/** Advance payments of all sources together: refund or additional payment in total */
export default class Billing extends SaWidget<SaRxData, BillingState> {
    static getWidgetInfo(): RxWidgetInfo {
        return {
            id: 'tplSourceAnalytixBilling',
            visSet: 'sourceanalytix',
            visWidgetLabel: 'widget_billing',
            visName: 'Total bill',
            visAttrs: [{ name: 'common', fields: SaWidget.commonFields('group') }],
            visDefaultStyle: { width: 340, height: 340, position: 'relative' },
            visPrev: 'widgets/sourceanalytix/img/prev_billing.png',
        };
    }

    getWidgetInfo(): RxWidgetInfo {
        return Billing.getWidgetInfo();
    }

    async componentDidMount(): Promise<void> {
        await super.componentDidMount();
        this.setState({ billingStart: await loadBillingStart(this.socket, this.instance) });
    }

    saStateIds(): string[] {
        return this.groupSources.flatMap(source => {
            const ids = advanceIds(source);
            return [ids.paid, ids.balance];
        });
    }

    renderSa(): React.JSX.Element {
        const start = this.state.billingStart || 1;
        const header = (
            <Header
                avatar={<ReceiptLong />}
                title={this.state.rxData.widgetTitle || t('widget_billing')}
                subtitle={start > 1 ? t('billing_since', `01.${String(start).padStart(2, '0')}.`) : t('calendar_year')}
            />
        );
        const sources = this.groupSources.filter(source => (this.value(advanceIds(source).paid) ?? 0) > 0);
        if (!sources.length) {
            return (
                <Box>
                    {header}
                    <Empty
                        loaded={this.state.loaded}
                        text={t('no_advance')}
                    />
                </Box>
            );
        }
        const currency = sources[0].currency;
        let paidTotal = 0;
        let balanceTotal = 0;
        const balanceCell = (value: number | null): React.ReactNode => (
            <Box
                component="span"
                sx={{ color: (value ?? 0) >= 0 ? 'success.main' : 'error.main' }}
            >
                {money(value, currency, true)}
            </Box>
        );
        const rows = sources.map(source => {
            const ids = advanceIds(source);
            const paid = this.value(ids.paid);
            const balance = this.value(ids.balance);
            paidTotal += paid ?? 0;
            balanceTotal += balance ?? 0;
            return [source.name, money(paid, currency), balanceCell(balance)];
        });
        const refund = balanceTotal >= 0;
        return (
            <Box>
                {header}
                <Table
                    head={[t('source'), t('advance_paid_short'), t('balance')]}
                    rows={rows}
                    foot={[t('sum'), money(paidTotal, currency), balanceCell(balanceTotal)]}
                />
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
                        {t(refund ? 'expected_refund_total' : 'expected_payment_total')}
                    </Box>
                    <Box
                        component="span"
                        sx={{ ml: 'auto', fontSize: 20, whiteSpace: 'nowrap' }}
                    >
                        {money(balanceTotal, currency, true)}
                    </Box>
                </Box>
            </Box>
        );
    }
}
