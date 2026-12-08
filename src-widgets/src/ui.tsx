// Building blocks in the look of the settings page (src-admin/src/ui.tsx), with the colours of the vis-2 theme
import React from 'react';
import { I18n } from '@iobroker/gui-components';
import { Box, Chip, ToggleButton, ToggleButtonGroup, Typography, type SxProps, type Theme } from '@mui/material';
import {
    Bolt,
    CheckCircle,
    Error as ErrorIcon,
    HeatPump,
    LocalFireDepartment,
    LocalLaundryService,
    SolarPower,
    Warning,
    WaterDrop,
} from '@mui/icons-material';

import type { SaProblem } from './data';

const PREFIX = 'sourceanalytix_';

export function t(key: string, ...args: (string | number)[]): string {
    return I18n.t(`${PREFIX}${key}`, ...args.map(String));
}

export function lang(): string {
    return I18n.getLanguage() || 'en';
}

function locale(): string {
    const language = lang();
    return language === 'zh-cn' ? 'zh-CN' : language;
}

export function nf(value: number | null | undefined, decimals = 1): string {
    if (value === null || value === undefined || !Number.isFinite(value)) {
        return '–';
    }
    const digits = Math.abs(value) >= 1000 ? 0 : decimals;
    return new Intl.NumberFormat(locale(), { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(value);
}

export function money(value: number | null | undefined, currency: string, signed = false): string {
    if (value === null || value === undefined || !Number.isFinite(value)) {
        return '–';
    }
    const text = new Intl.NumberFormat(locale(), {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        signDisplay: signed ? 'exceptZero' : 'auto',
    }).format(value);
    return `${text} ${currency}`;
}

export function quantity(value: number | null | undefined, unit: string): string {
    return value === null || value === undefined ? '–' : `${nf(value, value < 10 ? 2 : 1)} ${unit}`;
}

export function ago(ts: number | undefined): string {
    if (!ts) {
        return '';
    }
    const minutes = Math.max(0, Math.round((Date.now() - ts) / 60_000));
    if (minutes < 1) {
        return t('updated_now');
    }
    if (minutes < 60) {
        return t('updated_minutes', minutes);
    }
    return t('updated_hours', Math.round(minutes / 60));
}

const icons: Record<string, React.ComponentType<{ sx?: SxProps<Theme> }>> = {
    bolt: Bolt,
    solar_power: SolarPower,
    heat_pump: HeatPump,
    water_drop: WaterDrop,
    local_fire_department: LocalFireDepartment,
    local_laundry_service: LocalLaundryService,
};

export function SourceIcon(props: { icon: string; size?: number; sx?: SxProps<Theme> }): React.JSX.Element {
    const Icon = icons[props.icon] || Bolt;
    return <Icon sx={{ fontSize: props.size || 20, ...(props.sx || {}) }} />;
}

export function Avatar(props: { icon?: string; children?: React.ReactNode; size?: number }): React.JSX.Element {
    const size = props.size || 40;
    return (
        <Box
            sx={{
                width: size,
                height: size,
                borderRadius: '50%',
                flex: `0 0 ${size}px`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: theme => (theme.palette.mode === 'dark' ? 'rgba(108,180,238,.16)' : 'rgba(31,111,168,.10)'),
                color: 'primary.main',
                '& svg': { fontSize: size * 0.55 },
            }}
        >
            {props.icon ? <SourceIcon icon={props.icon} /> : props.children}
        </Box>
    );
}

/**
 * Status never only by colour: always icon and text
 *
 * @param props
 * @param props.problem
 */
export function StatusChip(props: { problem: SaProblem | null }): React.JSX.Element {
    const severity = props.problem ? (props.problem.severity === 'error' ? 'error' : 'warning') : 'success';
    const icon = severity === 'error' ? <ErrorIcon /> : severity === 'warning' ? <Warning /> : <CheckCircle />;
    const label =
        severity === 'error' ? t('status_error') : severity === 'warning' ? t('status_warning') : t('status_ok');
    return (
        <Chip
            size="small"
            variant="outlined"
            color={severity}
            icon={icon}
            label={label}
            sx={{ height: 24, borderRadius: '12px', fontWeight: 500, ml: 'auto', flex: 'none' }}
        />
    );
}

export function Header(props: {
    icon?: string;
    avatar?: React.ReactNode;
    title: string;
    subtitle?: string;
    right?: React.ReactNode;
}): React.JSX.Element {
    return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, width: '100%' }}>
            <Avatar icon={props.icon}>{props.avatar}</Avatar>
            <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography
                    noWrap
                    sx={{ fontSize: 16, fontWeight: 500 }}
                >
                    {props.title}
                </Typography>
                {props.subtitle ? (
                    <Typography
                        noWrap
                        sx={{ fontSize: 13, color: 'text.secondary' }}
                    >
                        {props.subtitle}
                    </Typography>
                ) : null}
            </Box>
            {props.right}
        </Box>
    );
}

export function Label(props: { children: React.ReactNode }): React.JSX.Element {
    return <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{props.children}</Typography>;
}

export function Toggle<T extends string>(props: {
    value: T;
    options: { value: T; label: string }[];
    onChange: (value: T) => void;
}): React.JSX.Element {
    return (
        <ToggleButtonGroup
            size="small"
            exclusive
            value={props.value}
            onChange={(_event, value: T | null) => value && props.onChange(value)}
            sx={{ flex: 'none', '& .MuiToggleButton-root': { py: 0.25, px: 1.25, textTransform: 'none' } }}
        >
            {props.options.map(option => (
                <ToggleButton
                    key={option.value}
                    value={option.value}
                >
                    {option.label}
                </ToggleButton>
            ))}
        </ToggleButtonGroup>
    );
}

export function Meter(props: { percent: number; color?: string }): React.JSX.Element {
    return (
        <Box sx={{ height: 8, borderRadius: 4, bgcolor: 'action.hover', overflow: 'hidden', my: 0.75 }}>
            <Box
                sx={{
                    height: '100%',
                    width: `${Math.max(0, Math.min(100, props.percent))}%`,
                    bgcolor: props.color || 'primary.main',
                }}
            />
        </Box>
    );
}

export function Empty(props: { loaded: boolean; text?: string }): React.JSX.Element {
    return (
        <Typography sx={{ fontSize: 13, color: 'text.secondary', p: 1 }}>
            {props.loaded ? props.text || t('no_sources') : t('loading')}
        </Typography>
    );
}

/**
 * Two columns of label and value
 *
 * @param props
 * @param props.rows
 */
export function Rows(props: { rows: [string, string][] }): React.JSX.Element {
    return (
        <Box
            sx={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: '6px 12px', fontSize: 14, mt: 1.5 }}
        >
            {props.rows.map(([label, value]) => (
                <React.Fragment key={label}>
                    <span>{label}</span>
                    <Box
                        component="span"
                        sx={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                    >
                        {value}
                    </Box>
                </React.Fragment>
            ))}
        </Box>
    );
}
