import type React from 'react';
import { Box } from '@mui/material';

/**
 * Compact table; the first column is text, the others are numbers aligned right
 *
 * @param props
 * @param props.head
 * @param props.rows
 * @param props.foot
 * @param props.hideOnNarrow
 */
export function Table(props: {
    head: string[];
    rows: React.ReactNode[][];
    foot?: React.ReactNode[];
    hideOnNarrow?: number[];
}): React.JSX.Element {
    const hidden = (index: number): object =>
        props.hideOnNarrow?.includes(index) ? { '@container (max-width: 360px)': { display: 'none' } } : {};
    const cell = (index: number, header = false): object => ({
        py: 0.875,
        px: 0.5,
        borderBottom: 1,
        borderColor: 'divider',
        textAlign: index ? 'right' : 'left',
        whiteSpace: index ? 'nowrap' : undefined,
        fontWeight: header ? 400 : undefined,
        fontSize: header ? 12 : 14,
        color: header ? 'text.secondary' : undefined,
        ...hidden(index),
    });
    return (
        <Box sx={{ containerType: 'inline-size', width: '100%' }}>
            <Box
                component="table"
                sx={{ width: '100%', borderCollapse: 'collapse', mt: 1 }}
            >
                <thead>
                    <tr>
                        {props.head.map((label, index) => (
                            <Box
                                component="th"
                                key={index}
                                sx={cell(index, true)}
                            >
                                {label}
                            </Box>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {props.rows.map((row, rowIndex) => (
                        <tr key={rowIndex}>
                            {row.map((value, index) => (
                                <Box
                                    component="td"
                                    key={index}
                                    sx={cell(index)}
                                >
                                    {value}
                                </Box>
                            ))}
                        </tr>
                    ))}
                    {props.foot ? (
                        <tr>
                            {props.foot.map((value, index) => (
                                <Box
                                    component="td"
                                    key={index}
                                    sx={{ ...cell(index), borderBottom: 0, fontWeight: 500 }}
                                >
                                    {value}
                                </Box>
                            ))}
                        </tr>
                    ) : null}
                </tbody>
            </Box>
        </Box>
    );
}
