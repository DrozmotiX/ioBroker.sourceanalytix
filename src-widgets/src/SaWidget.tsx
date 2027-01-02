import type React from 'react';
import type { Connection } from '@iobroker/socket-client';
import type {
    RxRenderWidgetProps,
    RxWidgetInfoAttributesField,
    RxWidgetInfoCustomComponentProperties,
    VisRxWidgetProps,
    VisRxWidgetState,
    WidgetData,
} from '@iobroker/types-vis-2';
import type VisRxWidget from '@iobroker/types-vis-2/visRxWidget';
import { Box } from '@mui/material';

import { loadSources, parseProblems, type SaProblem, type SaSource } from './data';
import { GroupSelect, SourceSelect } from './fields';

export interface SaRxData {
    instance: string;
    source: string;
    group: string;
    noCard: boolean;
    widgetTitle: string;
    [key: string]: unknown;
}

export interface SaWidgetState extends Partial<VisRxWidgetState> {
    sources: SaSource[];
    /** Values of the subscribed states */
    sa: Record<string, number | null>;
    /** Time stamps of the subscribed states */
    saTs: Record<string, number>;
    problems: SaProblem[];
    loaded: boolean;
}

const Base = window.visRxWidget as typeof VisRxWidget;

/**
 * Base of the SourceAnalytix widgets: finds the sources of the chosen instance and keeps the states that a
 * widget needs subscribed. The widgets only read, they never write.
 */
export default abstract class SaWidget<
    RxData extends SaRxData = SaRxData,
    State extends SaWidgetState = SaWidgetState,
> extends Base<RxData, State> {
    private saSubscribed: string[] = [];
    private saTimer?: ReturnType<typeof setTimeout>;
    private saPending: Record<string, ioBroker.State | null | undefined> = {};
    private saUpdateId = 0;

    constructor(props: VisRxWidgetProps) {
        super(props);
        this.state = { ...this.state, sources: [], sa: {}, saTs: {}, problems: [], loaded: false };
    }

    static getI18nPrefix(): string {
        return 'sourceanalytix_';
    }

    /**
     * Fields every widget starts with: instance and, if needed, the source or the group
     *
     * @param what
     */
    static commonFields(what: 'source' | 'group' | 'none'): RxWidgetInfoAttributesField[] {
        const fields: RxWidgetInfoAttributesField[] = [
            {
                name: 'instance',
                label: 'instance',
                type: 'instance',
                adapter: 'sourceanalytix',
                default: 'sourceanalytix.0',
            },
        ];
        if (what === 'source') {
            fields.push({
                name: 'source',
                label: 'source',
                type: 'custom',
                noBinding: true,
                component: (
                    _field: RxWidgetInfoAttributesField,
                    data: WidgetData,
                    onDataChange: (newData: WidgetData) => void,
                    props: RxWidgetInfoCustomComponentProperties,
                ) => (
                    <SourceSelect
                        socket={props.context.socket}
                        instance={(data.instance as string) || 'sourceanalytix.0'}
                        value={(data.source as string) || ''}
                        onChange={source => onDataChange({ source })}
                    />
                ),
            });
        }
        if (what === 'group') {
            fields.push({
                name: 'group',
                label: 'group',
                type: 'custom',
                noBinding: true,
                component: (
                    _field: RxWidgetInfoAttributesField,
                    data: WidgetData,
                    onDataChange: (newData: WidgetData) => void,
                    props: RxWidgetInfoCustomComponentProperties,
                ) => (
                    <GroupSelect
                        socket={props.context.socket}
                        instance={(data.instance as string) || 'sourceanalytix.0'}
                        value={(data.group as string) || ''}
                        onChange={group => onDataChange({ group })}
                    />
                ),
            });
        }
        fields.push(
            { name: 'widgetTitle', label: 'title', type: 'text' },
            { name: 'noCard', label: 'without_card', type: 'checkbox' },
        );
        return fields;
    }

    get instance(): string {
        return this.state.rxData.instance || 'sourceanalytix.0';
    }

    get socket(): Connection {
        return this.props.context.socket;
    }

    get lang(): string {
        return this.props.context.lang || 'en';
    }

    /** The chosen source, or the first one */
    get source(): SaSource | undefined {
        const id = this.state.rxData.source;
        return this.state.sources.find(source => source.id === id) || this.state.sources[0];
    }

    /** Sources of the chosen group, all sources without group */
    get groupSources(): SaSource[] {
        const group = this.state.rxData.group;
        return group ? this.state.sources.filter(source => source.group === group) : this.state.sources;
    }

    /** State IDs the widget shows, after the sources are known */
    abstract saStateIds(): string[];

    value(id: string): number | null {
        const value = this.state.sa[id];
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }

    async componentDidMount(): Promise<void> {
        super.componentDidMount();
        await this.saUpdate();
    }

    async onRxDataChanged(): Promise<void> {
        await this.saUpdate();
    }

    componentWillUnmount(): void {
        this.saUnsubscribe();
        this.saTimer && clearTimeout(this.saTimer);
        super.componentWillUnmount();
    }

    /**
     * setState for the own part of the state, which TypeScript cannot match with the generic state of vis-2
     *
     * @param part
     * @param callback
     */
    saSet(part: Partial<SaWidgetState> & Record<string, unknown>, callback?: () => void): void {
        this.setState(part as never, callback);
    }

    /** Called when the widget needs other states, for example after switching between month and year */
    async saResubscribe(): Promise<void> {
        await this.saUpdate(true);
    }

    private saUnsubscribe(): void {
        if (this.saSubscribed.length) {
            this.socket.unsubscribeState(this.saSubscribed, this.onSaState);
            this.saSubscribed = [];
        }
    }

    private async saUpdate(keepSources = false): Promise<void> {
        const updateId = ++this.saUpdateId;
        const sources = keepSources ? this.state.sources : await loadSources(this.socket, this.instance, this.lang);
        if (updateId !== this.saUpdateId) {
            return;
        }
        await new Promise<void>(resolve => this.saSet({ sources }, resolve));
        const ids = [...new Set([...this.saStateIds(), `${this.instance}.info.problems`])];
        this.saUnsubscribe();
        let states: Record<string, ioBroker.State> = {};
        try {
            states = (await this.socket.getForeignStates(ids)) || {};
        } catch (error) {
            console.error(`SourceAnalytix widgets: cannot read states: ${String(error)}`);
        }
        if (updateId !== this.saUpdateId) {
            return;
        }
        const sa: Record<string, number | null> = {};
        const saTs: Record<string, number> = {};
        for (const id of ids) {
            const state = states[id];
            sa[id] = typeof state?.val === 'number' ? state.val : null;
            if (state?.ts) {
                saTs[id] = state.ts;
            }
        }
        const problems = parseProblems(states[`${this.instance}.info.problems`]?.val);
        this.saSet({ sa, saTs, problems, loaded: true });
        this.saSubscribed = ids;
        await this.socket.subscribeState(ids, this.onSaState);
    }

    private onSaState = (id: string, state: ioBroker.State | null | undefined): void => {
        this.saPending[id] = state;
        if (!this.saTimer) {
            this.saTimer = setTimeout(() => {
                this.saTimer = undefined;
                const pending = this.saPending;
                this.saPending = {};
                const sa: Record<string, number | null> = { ...this.state.sa };
                const saTs: Record<string, number> = { ...this.state.saTs };
                let problems = this.state.problems;
                for (const [stateId, value] of Object.entries(pending)) {
                    if (stateId === `${this.instance}.info.problems`) {
                        problems = parseProblems(value?.val);
                        continue;
                    }
                    sa[stateId] = typeof value?.val === 'number' ? value.val : null;
                    if (value?.ts) {
                        saTs[stateId] = value.ts;
                    }
                }
                this.saSet({ sa, saTs, problems });
            }, 200);
        }
    };

    /** Content of the widget, inside the card of vis-2 unless "without card" is set */
    abstract renderSa(): React.JSX.Element;

    renderWidgetBody(props: RxRenderWidgetProps): React.JSX.Element | React.JSX.Element[] | null {
        super.renderWidgetBody(props);
        const content = (
            <Box
                sx={{
                    width: '100%',
                    height: '100%',
                    overflow: 'auto',
                    fontVariantNumeric: 'tabular-nums',
                    boxSizing: 'border-box',
                }}
            >
                {this.renderSa()}
            </Box>
        );
        if (this.state.rxData.noCard || (props.widget as { usedInWidget?: boolean }).usedInWidget) {
            return content;
        }
        return this.wrapContent(content, null, { alignItems: 'stretch' });
    }
}
