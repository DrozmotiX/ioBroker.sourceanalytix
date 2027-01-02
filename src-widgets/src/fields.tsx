// Selects of the widget settings in the vis-2 editor: the user picks a source or group by its name,
// never by object ID.
import type React from 'react';
import { useEffect, useState } from 'react';
import type { Connection } from '@iobroker/socket-client';
import { MenuItem, TextField } from '@mui/material';

import { loadGroups, loadSources, type SaGroup, type SaSource } from './data';
import { lang, t } from './ui';

interface SelectProps {
    socket: Connection;
    instance: string;
    value: string;
    onChange: (value: string) => void;
}

export function SourceSelect(props: SelectProps): React.JSX.Element {
    const [sources, setSources] = useState<SaSource[] | null>(null);
    useEffect(() => {
        let active = true;
        void loadSources(props.socket, props.instance, lang()).then(list => active && setSources(list));
        return () => {
            active = false;
        };
    }, [props.socket, props.instance]);
    return (
        <TextField
            select
            fullWidth
            variant="standard"
            value={sources?.some(source => source.id === props.value) ? props.value : ''}
            onChange={event => props.onChange(event.target.value)}
            helperText={sources && !sources.length ? t('no_sources') : undefined}
        >
            {(sources || []).map(source => (
                <MenuItem
                    key={source.id}
                    value={source.id}
                >
                    {source.name}
                </MenuItem>
            ))}
        </TextField>
    );
}

export function GroupSelect(props: SelectProps): React.JSX.Element {
    const [groups, setGroups] = useState<SaGroup[] | null>(null);
    useEffect(() => {
        let active = true;
        void loadGroups(props.socket, props.instance, lang())
            .catch(() => [])
            .then(list => active && setGroups(list));
        return () => {
            active = false;
        };
    }, [props.socket, props.instance]);
    return (
        <TextField
            select
            fullWidth
            variant="standard"
            value={groups?.some(group => group.id === props.value) ? props.value : ''}
            onChange={event => props.onChange(event.target.value)}
        >
            <MenuItem value="">{t('all_sources')}</MenuItem>
            {(groups || []).map(group => (
                <MenuItem
                    key={group.id}
                    value={group.id}
                >
                    {group.name}
                </MenuItem>
            ))}
        </TextField>
    );
}
