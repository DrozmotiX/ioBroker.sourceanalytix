// Bar chart without a chart library: current period against the previous one
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Box, useTheme } from '@mui/material';

export interface BarRow {
    label: string;
    current: number | null;
    previous: number | null;
    /** Period still running, drawn lighter */
    running?: boolean;
}

export function Bars(props: {
    rows: BarRow[];
    format: (value: number) => string;
    axis: (value: number) => string;
    height?: number;
}): React.JSX.Element {
    const theme = useTheme();
    const ref = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const element = ref.current;
        if (!element) {
            return undefined;
        }
        const observer = new ResizeObserver(() => setWidth(element.clientWidth));
        observer.observe(element);
        setWidth(element.clientWidth);
        return () => observer.disconnect();
    }, []);
    const height = props.height || 180;
    const values = props.rows.flatMap(row => [row.current ?? 0, row.previous ?? 0]);
    const max = Math.max(...values, 0) * 1.1 || 1;
    const narrow = width < 420;
    const left = narrow ? 4 : 48;
    const bottom = 20;
    const column = (width - left) / Math.max(1, props.rows.length);
    const bar = Math.max(3, column * 0.32);
    const y = (value: number): number => 4 + (height - 4 - bottom) * (1 - value / max);
    const muted = theme.palette.text.secondary;
    return (
        <Box
            ref={ref}
            sx={{ width: '100%', height }}
        >
            {width ? (
                <svg
                    width={width}
                    height={height}
                    role="img"
                >
                    {narrow
                        ? null
                        : [0, 0.5, 1].map(part => {
                              const value = (max / 1.1) * part;
                              return (
                                  <g key={part}>
                                      <line
                                          x1={left}
                                          x2={width}
                                          y1={y(value)}
                                          y2={y(value)}
                                          stroke={theme.palette.divider}
                                      />
                                      <text
                                          x={left - 6}
                                          y={y(value) + 4}
                                          textAnchor="end"
                                          fontSize={11}
                                          fill={muted}
                                      >
                                          {props.axis(value)}
                                      </text>
                                  </g>
                              );
                          })}
                    {props.rows.map((row, index) => {
                        const x = left + index * column + column / 2;
                        return (
                            <g key={row.label}>
                                {row.previous !== null ? (
                                    <rect
                                        x={x - bar - 1}
                                        y={y(row.previous)}
                                        width={bar}
                                        height={Math.max(0, height - bottom - y(row.previous))}
                                        rx={2}
                                        fill={muted}
                                        opacity={0.35}
                                    >
                                        <title>{props.format(row.previous)}</title>
                                    </rect>
                                ) : null}
                                {row.current !== null ? (
                                    <rect
                                        x={x + 1}
                                        y={y(row.current)}
                                        width={bar}
                                        height={Math.max(0, height - bottom - y(row.current))}
                                        rx={2}
                                        fill={theme.palette.primary.main}
                                        opacity={row.running ? 0.55 : 1}
                                    >
                                        <title>{props.format(row.current)}</title>
                                    </rect>
                                ) : null}
                                <text
                                    x={x}
                                    y={height - 5}
                                    textAnchor="middle"
                                    fontSize={11}
                                    fill={muted}
                                >
                                    {narrow ? row.label.slice(0, 1) : row.label}
                                </text>
                            </g>
                        );
                    })}
                </svg>
            ) : null}
        </Box>
    );
}

export function Legend(props: { items: { label: string; previous?: boolean }[]; note?: string }): React.JSX.Element {
    return (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.75, fontSize: 12, color: 'text.secondary', mt: 0.75 }}>
            {props.items.map(item => (
                <span key={item.label}>
                    <Box
                        component="i"
                        sx={{
                            display: 'inline-block',
                            width: 10,
                            height: 10,
                            borderRadius: '2px',
                            mr: 0.5,
                            verticalAlign: -1,
                            bgcolor: item.previous ? 'text.secondary' : 'primary.main',
                            opacity: item.previous ? 0.35 : 1,
                        }}
                    />
                    {item.label}
                </span>
            ))}
            {props.note ? <span>{props.note}</span> : null}
        </Box>
    );
}
