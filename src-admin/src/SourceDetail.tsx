import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    Collapse,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    FormControlLabel,
    MenuItem,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableRow,
    TextField,
    Typography,
} from '@mui/material';
import {
    ArrowBack,
    Bolt,
    CalendarMonth,
    Delete,
    History,
    Pause,
    PlayArrow,
    SwapHoriz,
    Tune,
    Euro,
    Download,
} from '@mui/icons-material';

import {
    ago,
    errorText,
    localDate,
    isVolumeUnit,
    money,
    nf,
    parseNum,
    send,
    sourceIcon,
    statusText,
    startFields,
    startValueErrors,
    t,
    type ActionResult,
    type Api,
    type Overview,
    type PriceDefinition,
    type Problem,
    type Source,
} from './api';
import { ActionDialog, type DialogType } from './Dialogs';
import { Card, SectionTitle, SourceAvatar, StatusChip, tabular } from './ui';

interface SourceDetailProps {
    api: Api;
    alive: boolean;
    source: Source;
    overview: Overview;
    onBack: () => void;
    onChanged: (snack?: string) => void;
}

const periods: [string, boolean][] = [
    ['01_currentDay', false],
    ['01_previousDay', true],
    ['02_currentWeek', false],
    ['02_previousWeek', true],
    ['03_currentMonth', false],
    ['03_previousMonth', true],
    ['04_currentQuarter', false],
    ['04_previousQuarter', true],
    ['05_currentYear', false],
    ['05_previousYear', true],
    ['06_currentBillingYear', false],
    ['06_previousBillingYear', true],
    ['09_forecastYear', false],
    ['07_advancePaid', false],
    ['08_advanceBalance', false],
];

// Billing year and advance payment rows only exist when they are configured
const optionalPeriods = [
    '06_currentBillingYear',
    '06_previousBillingYear',
    '09_forecastYear',
    '07_advancePaid',
    '08_advanceBalance',
];

// Settings that are entered as text and stored as numbers
const numericSettings = [
    'threshold',
    'decimalsQuantity',
    'decimalsCosts',
    'maxPowerGap',
    'pulsesPerUnit',
    'energyPerUnit',
    'advancePayment',
    ...startFields,
];

const settingFlags = [
    'deviceResetLogicEnabled',
    'basicRate',
    'consumption',
    'costs',
    'meter_values',
    'ignoreNegativeValues',
] as const;

function MetaItem(props: { label: string; value: React.ReactNode }): React.JSX.Element {
    return (
        <Box>
            <Typography
                variant="caption"
                color="text.secondary"
            >
                {props.label}
            </Typography>
            <Typography sx={{ fontSize: 14, ...tabular }}>{props.value}</Typography>
        </Box>
    );
}

function ActionRow(props: {
    icon: React.ReactNode;
    title: string;
    text: string;
    button: string;
    disabled?: boolean;
    danger?: boolean;
    planned?: boolean;
    onClick?: () => void;
}): React.JSX.Element {
    return (
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', py: 1.5 }}>
            <Box sx={{ color: props.danger ? 'error.main' : 'text.secondary', display: 'flex' }}>{props.icon}</Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography
                    component="div"
                    sx={{ fontSize: 14, fontWeight: 500 }}
                >
                    {props.title}
                    {props.planned ? (
                        <Chip
                            size="small"
                            label={t('sa_planned')}
                            sx={{ ml: 1, height: 20 }}
                        />
                    ) : null}
                </Typography>
                <Typography
                    variant="body2"
                    color="text.secondary"
                >
                    {props.text}
                </Typography>
            </Box>
            <Button
                variant="outlined"
                size="small"
                color={props.danger ? 'error' : 'primary'}
                startIcon={<Bolt />}
                disabled={props.disabled}
                onClick={props.onClick}
                sx={{ flex: '0 0 auto' }}
            >
                {props.button}
            </Button>
        </Box>
    );
}

export default function SourceDetail(props: SourceDetailProps): React.JSX.Element {
    const { source, api, alive, overview } = props;
    const unit = source.calcUnit || source.unit || '';
    const earnings = source.costType === 'earnings';
    const [dialog, setDialog] = useState<DialogType | null>(null);
    const [expert, setExpert] = useState(false);
    const [settings, setSettings] = useState<Record<string, any>>(() => ({ ...source.settings }));
    // The adapter writes the settings itself (start values at midnight, offsets). Take them over when
    // nothing is edited; keep the input and say so otherwise, instead of rebuilding the page (#1312)
    const [outdated, setOutdated] = useState(false);
    const loadedSettings = useRef(JSON.stringify(source.settings));
    const [errors, setErrors] = useState<Record<string, any>>({});
    const [busy, setBusy] = useState(false);
    const changed = useMemo(
        () => Object.keys(settings).some(key => settings[key] !== source.settings[key]),
        [settings, source.settings],
    );
    useEffect(() => {
        const next = JSON.stringify(source.settings);
        if (next === loadedSettings.current) {
            return;
        }
        const before = JSON.parse(loadedSettings.current) as Record<string, any>;
        loadedSettings.current = next;
        const edited = Object.keys(settings).some(key => settings[key] !== before[key]);
        if (edited) {
            setOutdated(true);
        } else {
            setSettings({ ...source.settings });
        }
    }, [source.settings]);
    const ownProblems: Problem[] = overview.problems.filter(problem => problem.source === source.id);
    const prices = overview.priceDefinitions;
    // A second price for the same consumption needs the same unit and type (#1359)
    const additionalPricesFor = (name: string): PriceDefinition[] => {
        const selected = prices.find(price => price.cat === name);
        return selected
            ? prices.filter(
                  price =>
                      price.cat !== name &&
                      price.unitType === selected.unitType &&
                      price.costType === selected.costType,
              )
            : [];
    };
    const additionalPrices = additionalPricesFor(settings.selectedPrice);
    const set = (key: string, value: unknown): void => setSettings({ ...settings, [key]: value });
    // An additional price that does not fit the new one is dropped, the adapter would reject it (#1359)
    const selectPrice = (name: string): void =>
        setSettings({
            ...settings,
            selectedPrice: name,
            ...(settings.additionalPrice &&
            !additionalPricesFor(name).some(price => price.cat === settings.additionalPrice)
                ? { additionalPrice: '' }
                : {}),
        });
    const isChanged = (key: string): boolean => settings[key] !== source.settings[key];
    const sourceUnit = source.sourceUnit || source.unit || '';
    const pulseSource = ['piece', 'piece/min'].includes(sourceUnit) && unit !== 'piece';
    const powerSource = source.kind === 'power' && !settings.incrementValues;
    // Gas and heating oil with a price in kWh (#6, #935)
    const unitInfo = overview.unitInfo || {};
    const gasSource = isVolumeUnit(unitInfo, sourceUnit) && unitInfo[unit]?.category === 'Watt_hour';
    // Start values are checked like in the wizard, only changed fields block saving
    const startErrors = useMemo(() => {
        const values: Record<string, string> = {};
        for (const field of startFields) {
            values[field] = settings[field] === undefined || settings[field] === null ? '' : String(settings[field]);
        }
        const all = startValueErrors(values, typeof source.cumulative === 'number' ? source.cumulative : null, unit);
        return Object.fromEntries(Object.entries(all).filter(([field]) => isChanged(field)));
    }, [settings, source.cumulative, unit]);
    const numberError = (key: string): boolean =>
        isChanged(key) && settings[key] !== '' && settings[key] !== null && settings[key] !== undefined
            ? Number.isNaN(parseNum(settings[key]))
            : false;

    // Number fields and the technical ID are checked before saving instead of being dropped (#1312)
    const fieldError = (key: string): string => {
        if (!isChanged(key)) {
            return '';
        }
        const value = settings[key];
        if (key === 'outputId') {
            return String(value ?? '').trim() ? '' : t('sa_errOutputIdEmpty');
        }
        if (value === '' || value === null || value === undefined) {
            // Empty means the default; only the threshold needs a value
            return key === 'threshold' ? t('sa_errRequired') : '';
        }
        const parsed = parseNum(value);
        if (parsed === null || Number.isNaN(parsed)) {
            return t('sa_errNumber');
        }
        if (
            (key === 'decimalsQuantity' || key === 'decimalsCosts') &&
            (!Number.isInteger(parsed) || parsed < -1 || parsed > 15)
        ) {
            return t('sa_errDecimals');
        }
        if (
            (key === 'threshold' ||
                key === 'maxPowerGap' ||
                key === 'pulsesPerUnit' ||
                key === 'energyPerUnit' ||
                key === 'advancePayment') &&
            parsed < 0
        ) {
            return t('sa_errNegative');
        }
        return '';
    };
    const checkedFields = [
        'threshold',
        'decimalsQuantity',
        'decimalsCosts',
        'maxPowerGap',
        'pulsesPerUnit',
        'energyPerUnit',
        'advancePayment',
        'outputId',
    ];
    const invalidFields = checkedFields.filter(key => !!fieldError(key));

    // Changes that delete or replace data ask first (#1311)
    const [confirmLosses, setConfirmLosses] = useState<string[] | null>(null);
    const dataLosses = (): string[] => {
        const losses: string[] = [];
        for (const flag of ['consumption', 'costs', 'meter_values']) {
            if (source.settings[flag] !== false && settings[flag] === false) {
                losses.push(t(`sa_loss_${flag}`));
            }
        }
        if (settings.selectedPrice !== source.settings.selectedPrice) {
            const before = prices.find(price => price.cat === source.settings.selectedPrice);
            const after = prices.find(price => price.cat === settings.selectedPrice);
            if (before && after && before.costType !== after.costType) {
                losses.push(t(`sa_loss_costType_${before.costType}`));
            }
        }
        return losses;
    };
    const apply = async (): Promise<void> => {
        setConfirmLosses(null);
        const update: Record<string, any> = {};
        for (const key of Object.keys(settings)) {
            if (settings[key] !== source.settings[key]) {
                const value = settings[key];
                if (numericSettings.includes(key) && typeof value === 'string') {
                    // Numbers are stored as numbers, an empty field removes the value
                    const parsed = parseNum(value);
                    update[key] = parsed === null ? '' : parsed;
                } else {
                    update[key] = value;
                }
            }
        }
        setBusy(true);
        const result = await send(api, 'saveSource', { source: source.id, settings: update });
        setBusy(false);
        if (result.error) {
            setErrors(result.errors || { _: result.message });
            return;
        }
        setErrors({});
        setOutdated(false);
        props.onChanged(t('sa_settingsApplied'));
    };

    const requestApply = (): void => {
        const losses = dataLosses();
        if (losses.length) {
            setConfirmLosses(losses);
        } else {
            void apply();
        }
    };

    // Errors of the adapter are shown, not reported as success (#1312)
    const toggleEnabled = async (): Promise<void> => {
        const result = await send(api, 'setSourceEnabled', { source: source.id, enabled: !source.enabled });
        props.onChanged(
            result.error
                ? errorText(result)
                : source.enabled
                  ? t('sa_deactivated', source.name)
                  : t('sa_activated', source.name),
        );
    };

    // All values of the source as CSV file, for example to keep old years outside ioBroker (#873)
    const exportData = async (): Promise<void> => {
        const result = await send<ActionResult & { csv?: string; outputId?: string }>(api, 'exportData', {
            source: source.id,
        });
        if (!result.csv) {
            props.onChanged(errorText(result));
            return;
        }
        const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `sourceanalytix-${result.outputId || 'source'}-${localDate()}.csv`;
        link.click();
        URL.revokeObjectURL(url);
    };

    const recoverPeriods = async (): Promise<void> => {
        const result = await send(api, 'recoverPeriods', { source: source.id });
        props.onChanged(result.error ? errorText(result) : t('sa_recovered', source.name));
    };

    return (
        <Box>
            <Button
                startIcon={<ArrowBack />}
                onClick={props.onBack}
                sx={{ mb: 1 }}
            >
                {t('sa_backToOverview')}
            </Button>
            <Card sx={{ mb: 2 }}>
                <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
                    <SourceAvatar
                        icon={sourceIcon(source)}
                        size={48}
                    />
                    <Box sx={{ flex: 1, minWidth: 200 }}>
                        <Typography sx={{ fontSize: 22, fontWeight: 400 }}>{source.name}</Typography>
                        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 0.5 }}>
                            <StatusChip status={source.status} />
                            <Typography
                                variant="body2"
                                color="text.secondary"
                            >
                                {statusText(source, overview.problems)}
                            </Typography>
                        </Box>
                    </Box>
                </Box>
                <Box
                    sx={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                        gap: 2,
                        mt: 2,
                    }}
                >
                    <MetaItem
                        label={t('sa_datapoint')}
                        value={source.id}
                    />
                    <MetaItem
                        label={t('sa_kind')}
                        value={
                            source.kind === 'power'
                                ? t('sa_kindPowerUnit', source.unit || 'W', unit)
                                : t('sa_kindMeterUnit', unit)
                        }
                    />
                    <MetaItem
                        label={t('sa_total')}
                        value={`${nf(source.cumulative, 3)} ${unit}`}
                    />
                    <MetaItem
                        label={t('sa_price')}
                        value={
                            [source.priceDefinition, source.settings.additionalPrice].filter(Boolean).join(' + ') || '–'
                        }
                    />
                    <MetaItem
                        label={t('sa_lastUpdate')}
                        value={ago(source.lastUpdate)}
                    />
                </Box>
                <Button
                    size="small"
                    sx={{ mt: 1 }}
                    onClick={() => setExpert(!expert)}
                >
                    {t('sa_forExperts')}
                </Button>
                <Collapse in={expert}>
                    <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ fontFamily: 'monospace' }}
                    >
                        {t('sa_objectId')}: {source.id}
                        <br />
                        {t('sa_outputId')}: {`${api.adapterName}.${api.instance}.${source.outputId}`}
                        <br />
                        valueAtDeviceReset: {String(source.valueAtDeviceReset ?? '–')}
                    </Typography>
                </Collapse>
            </Card>

            {ownProblems.map(problem => (
                <Alert
                    key={problem.id}
                    severity={problem.severity === 'error' ? 'error' : 'warning'}
                    sx={{ mb: 2 }}
                >
                    {t(`sa_problem_${problem.code}`)} – {t(`sa_suggest_${problem.code}`)}
                </Alert>
            ))}

            <Box
                sx={{
                    display: 'grid',
                    gap: 2,
                    gridTemplateColumns: { xs: '1fr', md: '1.6fr minmax(300px, 1fr)' },
                    alignItems: 'start',
                }}
            >
                <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
                    <Card>
                        <SectionTitle>{t('sa_values')}</SectionTitle>
                        <Box sx={{ overflowX: 'auto' }}>
                            <Table size="small">
                                <TableHead>
                                    <TableRow>
                                        <TableCell>{t('sa_period')}</TableCell>
                                        <TableCell align="right">
                                            {earnings ? t('sa_delivery') : t('sa_consumption')}
                                        </TableCell>
                                        <TableCell align="right">
                                            {earnings ? t('sa_earnings') : t('sa_costs')}
                                        </TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {periods
                                        .filter(
                                            ([period]) =>
                                                !optionalPeriods.includes(period) ||
                                                (source.values[period]?.quantity ?? source.values[period]?.money) !=
                                                    null,
                                        )
                                        .map(([period, previous]) => (
                                            <TableRow key={period}>
                                                <TableCell
                                                    sx={{
                                                        pl: previous ? 4 : undefined,
                                                        color: previous ? 'text.secondary' : undefined,
                                                    }}
                                                >
                                                    {t(`sa_p_${period}`)}
                                                </TableCell>
                                                <TableCell
                                                    align="right"
                                                    sx={tabular}
                                                >
                                                    {`${nf(source.values[period]?.quantity, 3)} ${unit}`}
                                                </TableCell>
                                                <TableCell
                                                    align="right"
                                                    sx={tabular}
                                                >
                                                    {money(source.values[period]?.money, overview.currency)}
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                </TableBody>
                            </Table>
                        </Box>
                    </Card>

                    <Card>
                        <SectionTitle>{t('sa_settings')}</SectionTitle>
                        <Box
                            sx={{
                                display: 'grid',
                                gap: 2,
                                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                            }}
                        >
                            <TextField
                                label={t('sa_name')}
                                value={settings.alias || ''}
                                onChange={e => set('alias', e.target.value)}
                            />
                            <TextField
                                select
                                label={t('sa_unit')}
                                value={settings.selectedUnit || 'Detect automatically'}
                                error={!!errors.selectedUnit}
                                helperText={errors.selectedUnit ? t(`sa_err_${errors.selectedUnit}`) : ''}
                                onChange={e => set('selectedUnit', e.target.value)}
                            >
                                {overview.units.concat(['Detect automatically']).map(entry => (
                                    <MenuItem
                                        key={entry}
                                        value={entry}
                                    >
                                        {entry === 'Detect automatically' ? t('sa_detectUnit') : entry}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                select
                                label={t('sa_priceDefinition')}
                                value={settings.selectedPrice || ''}
                                error={!!errors.selectedPrice}
                                helperText={errors.selectedPrice ? t(`sa_err_${errors.selectedPrice}`) : ''}
                                onChange={e => selectPrice(e.target.value)}
                            >
                                {prices.map(price => (
                                    <MenuItem
                                        key={price.cat}
                                        value={price.cat}
                                    >
                                        {`${price.cat} (${price.unitType})`}
                                    </MenuItem>
                                ))}
                            </TextField>
                            {additionalPrices.length || settings.additionalPrice ? (
                                <TextField
                                    select
                                    label={t('sa_additionalPrice')}
                                    value={settings.additionalPrice || ''}
                                    error={!!errors.additionalPrice}
                                    helperText={
                                        errors.additionalPrice
                                            ? t(`sa_err_${errors.additionalPrice}`)
                                            : t('sa_additionalPriceHelp')
                                    }
                                    onChange={e => set('additionalPrice', e.target.value)}
                                >
                                    <MenuItem value="">{t('sa_additionalPriceNone')}</MenuItem>
                                    {additionalPrices.map(price => (
                                        <MenuItem
                                            key={price.cat}
                                            value={price.cat}
                                        >
                                            {`${price.cat} (${price.unitType})`}
                                        </MenuItem>
                                    ))}
                                    {settings.additionalPrice &&
                                    !additionalPrices.some(price => price.cat === settings.additionalPrice) ? (
                                        <MenuItem value={settings.additionalPrice}>{settings.additionalPrice}</MenuItem>
                                    ) : null}
                                </TextField>
                            ) : null}
                            <TextField
                                label={t('sa_sumGroup')}
                                value={settings.sumGroup || ''}
                                helperText={t('sa_sumGroupHelp')}
                                onChange={e => set('sumGroup', e.target.value)}
                            />
                            {!earnings && settings.costs !== false ? (
                                <TextField
                                    label={t('sa_advancePayment', overview.currency || '€')}
                                    value={settings.advancePayment ?? ''}
                                    error={numberError('advancePayment')}
                                    helperText={
                                        numberError('advancePayment') ? t('sa_errNumber') : t('sa_advancePaymentHelp')
                                    }
                                    onChange={e => set('advancePayment', e.target.value)}
                                    slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                                />
                            ) : null}
                        </Box>
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, mt: 1 }}>
                            {settingFlags.map(flag => (
                                <FormControlLabel
                                    key={flag}
                                    control={
                                        <Checkbox
                                            checked={
                                                flag === 'deviceResetLogicEnabled'
                                                    ? settings[flag] !== false
                                                    : !!settings[flag]
                                            }
                                            onChange={e => set(flag, e.target.checked)}
                                        />
                                    }
                                    label={t(`sa_flag_${flag}`)}
                                />
                            ))}
                            {powerSource ? (
                                <FormControlLabel
                                    control={
                                        <Checkbox
                                            checked={!!settings.averagePowerValues}
                                            onChange={e => set('averagePowerValues', e.target.checked)}
                                        />
                                    }
                                    label={t('sa_flag_averagePowerValues')}
                                />
                            ) : null}
                        </Box>
                        {powerSource || pulseSource || gasSource ? (
                            <Box
                                sx={{
                                    display: 'grid',
                                    gap: 2,
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                                    mt: 1,
                                }}
                            >
                                {powerSource ? (
                                    <TextField
                                        label={t('sa_maxPowerGap')}
                                        value={settings.maxPowerGap ?? ''}
                                        error={numberError('maxPowerGap')}
                                        helperText={
                                            numberError('maxPowerGap') ? t('sa_errNumber') : t('sa_maxPowerGapHelp')
                                        }
                                        onChange={e => set('maxPowerGap', e.target.value)}
                                        slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                                    />
                                ) : null}
                                {pulseSource ? (
                                    <TextField
                                        label={t('sa_pulsesPerUnit', unit)}
                                        value={settings.pulsesPerUnit ?? ''}
                                        error={numberError('pulsesPerUnit')}
                                        helperText={
                                            numberError('pulsesPerUnit') ? t('sa_errNumber') : t('sa_pulsesPerUnitHelp')
                                        }
                                        onChange={e => set('pulsesPerUnit', e.target.value)}
                                        slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                                    />
                                ) : null}
                                {gasSource ? (
                                    <TextField
                                        label={t('sa_energyPerUnit', sourceUnit)}
                                        value={settings.energyPerUnit ?? ''}
                                        error={numberError('energyPerUnit')}
                                        helperText={
                                            numberError('energyPerUnit') ? t('sa_errNumber') : t('sa_energyPerUnitHelp')
                                        }
                                        onChange={e => set('energyPerUnit', e.target.value)}
                                        slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                                    />
                                ) : null}
                            </Box>
                        ) : null}
                        <SectionTitle>{t('sa_startValues')}</SectionTitle>
                        <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{ mb: 1 }}
                        >
                            {t('sa_startValuesDetail', unit)}
                        </Typography>
                        <Box
                            sx={{
                                display: 'grid',
                                gap: 2,
                                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                            }}
                        >
                            {startFields.map(field => (
                                <TextField
                                    key={field}
                                    label={t(`sa_period_${field}`)}
                                    value={settings[field] ?? ''}
                                    error={!!startErrors[field] || !!errors[field]}
                                    helperText={startErrors[field] || (errors[field] ? t('sa_settingsInvalid') : '')}
                                    onChange={e => set(field, e.target.value)}
                                    slotProps={{ htmlInput: { inputMode: 'decimal' }, input: { endAdornment: unit } }}
                                />
                            ))}
                        </Box>
                        <Button
                            size="small"
                            onClick={() => setExpert(!expert)}
                        >
                            {t('sa_forExperts')}
                        </Button>
                        <Collapse in={expert}>
                            <Box
                                sx={{
                                    display: 'grid',
                                    gap: 2,
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                                    mt: 1,
                                }}
                            >
                                <TextField
                                    label={t('sa_threshold', unit)}
                                    value={settings.threshold ?? 1}
                                    error={!!fieldError('threshold')}
                                    helperText={fieldError('threshold')}
                                    onChange={e => set('threshold', e.target.value)}
                                />
                                <TextField
                                    label={t('sa_decimalsQuantity')}
                                    value={settings.decimalsQuantity ?? ''}
                                    error={!!fieldError('decimalsQuantity')}
                                    helperText={fieldError('decimalsQuantity')}
                                    onChange={e => set('decimalsQuantity', e.target.value)}
                                />
                                <TextField
                                    label={t('sa_decimalsCosts')}
                                    value={settings.decimalsCosts ?? ''}
                                    error={!!fieldError('decimalsCosts')}
                                    helperText={fieldError('decimalsCosts')}
                                    onChange={e => set('decimalsCosts', e.target.value)}
                                />
                                <TextField
                                    label={t('sa_outputId')}
                                    value={settings.outputId ?? source.outputId}
                                    error={!!errors.outputId || !!fieldError('outputId')}
                                    helperText={
                                        errors.outputId === 'used'
                                            ? t('sa_errOutputIdUsed')
                                            : errors.outputId
                                              ? t('sa_errOutputId')
                                              : fieldError('outputId')
                                                ? fieldError('outputId')
                                                : isChanged('outputId')
                                                  ? t('sa_outputIdChangeHint')
                                                  : ''
                                    }
                                    onChange={e => set('outputId', e.target.value.trim())}
                                />
                            </Box>
                            {source.kind !== 'power' || settings.incrementValues ? (
                                <FormControlLabel
                                    control={
                                        <Checkbox
                                            checked={!!settings.incrementValues}
                                            onChange={e => set('incrementValues', e.target.checked)}
                                        />
                                    }
                                    label={t('sa_flag_incrementValues')}
                                />
                            ) : null}
                        </Collapse>
                        {outdated ? (
                            <Alert
                                severity="warning"
                                sx={{ mt: 2 }}
                                action={
                                    <Button
                                        color="inherit"
                                        size="small"
                                        onClick={() => {
                                            setSettings({ ...source.settings });
                                            setOutdated(false);
                                        }}
                                    >
                                        {t('sa_discardInput')}
                                    </Button>
                                }
                            >
                                {t('sa_settingsChangedMeanwhile')}
                            </Alert>
                        ) : null}
                        {Object.keys(errors).length ? (
                            <Alert
                                severity="error"
                                sx={{ mt: 2 }}
                            >
                                {errors._ || t('sa_settingsInvalid')}
                            </Alert>
                        ) : null}
                        <Divider sx={{ my: 2 }} />
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                            <Typography
                                variant="body2"
                                color="text.secondary"
                                sx={{ flex: 1 }}
                            >
                                {t('sa_appliesInstantly')}
                            </Typography>
                            <Button
                                variant="contained"
                                startIcon={<Bolt />}
                                disabled={
                                    !alive ||
                                    !changed ||
                                    busy ||
                                    Object.keys(startErrors).length > 0 ||
                                    invalidFields.length > 0
                                }
                                onClick={requestApply}
                            >
                                {t('sa_apply')}
                            </Button>
                        </Box>
                    </Card>
                </Box>

                <Card>
                    <SectionTitle>{t('sa_actions')}</SectionTitle>
                    <ActionRow
                        icon={<Tune />}
                        title={t('sa_actionAlign')}
                        text={t('sa_actionAlignText')}
                        button={t('sa_actionAlignButton')}
                        disabled={!alive || !source.active}
                        onClick={() => setDialog('align')}
                    />
                    <Divider />
                    <ActionRow
                        icon={<SwapHoriz />}
                        title={t('sa_actionSwap')}
                        text={t('sa_actionSwapText')}
                        button={t('sa_actionSwapButton')}
                        disabled={!alive || !source.active || source.kind === 'power'}
                        onClick={() => setDialog('swap')}
                    />
                    <Divider />
                    <ActionRow
                        icon={<Euro />}
                        title={t('sa_actionRecalc')}
                        text={t('sa_actionRecalcText')}
                        button={t('sa_actionRecalcButton')}
                        disabled={!alive || !source.active || !source.settings.costs}
                        onClick={() => setDialog('recalc')}
                    />
                    <Divider />
                    <ActionRow
                        icon={<CalendarMonth />}
                        title={t('sa_actionRecover')}
                        text={t('sa_actionRecoverText')}
                        button={t('sa_actionRecoverButton')}
                        disabled={!alive || !source.active}
                        onClick={() => void recoverPeriods()}
                    />
                    <Divider />
                    <ActionRow
                        icon={<Download />}
                        title={t('sa_actionExport')}
                        text={t('sa_actionExportText')}
                        button={t('sa_actionExportButton')}
                        disabled={!alive}
                        onClick={() => void exportData()}
                    />
                    <Divider />
                    <ActionRow
                        icon={source.enabled ? <Pause /> : <PlayArrow />}
                        title={source.enabled ? t('sa_actionDeactivate') : t('sa_actionActivate')}
                        text={source.enabled ? t('sa_actionDeactivateText') : t('sa_actionActivateText')}
                        button={source.enabled ? t('sa_actionDeactivateButton') : t('sa_actionActivateButton')}
                        disabled={!alive || source.orphan}
                        onClick={() => void toggleEnabled()}
                    />
                    <Divider />
                    <ActionRow
                        icon={<Delete />}
                        danger
                        title={t('sa_actionDelete')}
                        text={t('sa_actionDeleteText')}
                        button={t('sa_actionDeleteButton')}
                        disabled={!alive}
                        onClick={() => setDialog('delete')}
                    />
                    <Divider />
                    <ActionRow
                        icon={<History />}
                        title={t('sa_actionSwitch')}
                        text={t('sa_actionSwitchText')}
                        button={t('sa_actionSwitchButton')}
                        disabled={!alive || !source.active}
                        onClick={() => setDialog('switch')}
                    />
                </Card>
            </Box>
            <Dialog
                open={!!confirmLosses}
                onClose={() => setConfirmLosses(null)}
            >
                <DialogTitle>{t('sa_confirmLossTitle')}</DialogTitle>
                <DialogContent>
                    <Typography sx={{ mb: 1 }}>{t('sa_confirmLossText')}</Typography>
                    <ul style={{ margin: 0, paddingLeft: 20 }}>
                        {(confirmLosses || []).map(loss => (
                            <li key={loss}>
                                <Typography variant="body2">{loss}</Typography>
                            </li>
                        ))}
                    </ul>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setConfirmLosses(null)}>{t('sa_cancel')}</Button>
                    <Button
                        variant="contained"
                        color="error"
                        onClick={() => void apply()}
                    >
                        {t('sa_confirmLossButton')}
                    </Button>
                </DialogActions>
            </Dialog>
            {dialog ? (
                <ActionDialog
                    type={dialog}
                    api={api}
                    alive={alive}
                    source={source}
                    units={overview.units}
                    onClose={text => {
                        setDialog(null);
                        if (text) {
                            props.onChanged(text);
                            if (dialog === 'delete' || dialog === 'switch') {
                                props.onBack();
                            }
                        }
                    }}
                />
            ) : null}
        </Box>
    );
}
