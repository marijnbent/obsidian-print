import { App, Notice, RenderContext, requireApiVersion } from 'obsidian';

type BasePropertyId = string;

interface BaseValueLike {
    renderTo?: (container: HTMLElement, context: RenderContext | null) => void;
    toString: () => string;
}

interface BaseEntryLike {
    file?: {
        basename?: string;
        path?: string;
    };
    getValue?: (propertyId: BasePropertyId) => BaseValueLike | null;
}

interface BaseEntryGroupLike {
    key?: BaseValueLike | null;
    entries?: BaseEntryLike[];
    hasKey?: () => boolean;
}

type ReadableBaseEntryGroup = BaseEntryGroupLike & { entries: BaseEntryLike[] };

interface BaseQueryResultLike {
    data?: BaseEntryLike[];
    groupedData?: BaseEntryGroupLike[];
    properties?: BasePropertyId[];
    getSummaryValue?: (controller: object, entries: BaseEntryLike[], propertyId: BasePropertyId, summaryKey: string) => BaseValueLike | null;
}

interface BaseViewConfigLike {
    groupBy?: unknown;
    getSummaryKey?: (propertyId: BasePropertyId) => string | null;
    getOrder?: () => BasePropertyId[];
    getDisplayName?: (propertyId: BasePropertyId) => string;
}

interface BaseDataViewLike {
    queryController?: object;
    config?: BaseViewConfigLike;
    data?: BaseQueryResultLike;
}

interface BaseEntryGroup {
    key: BaseValueLike | null;
    entries: BaseEntryLike[];
    hasKey: boolean;
}

interface BaseTableResult {
    status: 'complete' | 'incomplete' | 'empty' | 'missing' | 'unreadable';
    table: HTMLTableElement | null;
}

interface GenerateBasePrintContentOptions {
    isBase?: boolean;
    leadingElements?: HTMLElement[];
    title?: string;
}

export const INCOMPLETE_BASE_MESSAGE = 'Some content of a base could not be read and may be missing from the print.';

const MAX_BASE_VIEW_SEARCH_DEPTH = 5;
const MAX_BASE_VIEW_SEARCH_PROPERTIES = 80;
const SKIPPED_BASE_VIEW_SEARCH_KEYS = new Set([
    'app',
    'containerEl',
    'contentEl',
    'ownerDocument',
    'parentElement',
    'parentNode'
]);

export function generateBasePrintContent(
    app: App,
    view: unknown,
    options: GenerateBasePrintContentOptions = {}
): HTMLElement | null {
    const { status, table } = generateBaseTable(app, view);
    if (['incomplete', 'unreadable'].includes(status) || (status === 'missing' && options.isBase)) {
        new Notice(INCOMPLETE_BASE_MESSAGE);
    }
    if (!table) {
        return null;
    }

    const content = createDiv();

    options.leadingElements?.forEach((element) => {
        content.appendChild(element);
    });

    if (options.title) {
        content.createEl('h1', { text: options.title });
    }

    const wrapper = createDiv();
    wrapper.className = 'obsidian-print-note obsidian-print-view obsidian-print-base-view';
    wrapper.appendChild(table);
    content.appendChild(wrapper);

    return content;
}

export function generateBaseTable(app: App, view: unknown): BaseTableResult {
    const baseView = findBaseDataView(view);
    if (!baseView) {
        return { status: 'missing', table: null };
    }

    const groups = getBaseEntryGroups(baseView);
    if (!groups) {
        return { status: 'unreadable', table: null };
    }
    if (groups.every((group) => group.entries.length === 0)) {
        return { status: 'empty', table: null };
    }

    const properties = getBaseProperties(baseView);
    if (properties.length === 0) {
        return { status: 'unreadable', table: null };
    }

    const renderContext = requireApiVersion('1.10.0') ? app.renderContext : null;
    const { table, unreadableCells } = createBaseTable(renderContext, baseView, properties, groups);
    return { status: unreadableCells > 0 ? 'incomplete' : 'complete', table };
}

function findBaseDataView(value: unknown, seen = new WeakSet<object>(), depth = 0): BaseDataViewLike | null {
    if (!isSearchableObject(value) || seen.has(value) || depth > MAX_BASE_VIEW_SEARCH_DEPTH) {
        return null;
    }

    seen.add(value);

    if (isBaseDataView(value)) {
        return value;
    }

    const propertyNames = getSearchablePropertyNames(value);
    for (const propertyName of propertyNames) {
        if (SKIPPED_BASE_VIEW_SEARCH_KEYS.has(propertyName)) {
            continue;
        }

        const nestedValue = getObjectProperty(value, propertyName);
        const match = findBaseDataView(nestedValue, seen, depth + 1);
        if (match) {
            return match;
        }
    }

    return null;
}

function isBaseDataView(value: object): value is BaseDataViewLike {
    const data = getObjectProperty(value, 'data');
    const config = getObjectProperty(value, 'config');
    if (!isRecord(data) || !isRecord(config)) {
        return false;
    }

    const entries = getObjectProperty(data, 'data');
    const groupedData = getObjectProperty(data, 'groupedData');
    const properties = getObjectProperty(data, 'properties');

    const configuredOrder = safeCall(
        getFunctionProperty(config, 'getOrder'),
        config
    );

    return typeof getObjectProperty(config, 'getOrder') === 'function'
        && typeof getObjectProperty(config, 'getDisplayName') === 'function'
        && (Array.isArray(entries) || Array.isArray(groupedData))
        && (Array.isArray(properties) || Array.isArray(configuredOrder));
}

function getBaseProperties(baseView: BaseDataViewLike): BasePropertyId[] {
    const configuredOrder = safeCall(baseView.config?.getOrder, baseView.config);
    if (Array.isArray(configuredOrder) && configuredOrder.length > 0) {
        return configuredOrder;
    }

    const queryProperties = getObjectProperty(baseView.data, 'properties');
    if (Array.isArray(queryProperties)) {
        return queryProperties.filter((value): value is string => typeof value === 'string');
    }

    return [];
}

function getBaseEntryGroups(baseView: BaseDataViewLike): BaseEntryGroup[] | null {
    const groupedData = getObjectProperty(baseView.data, 'groupedData');
    if (Array.isArray(groupedData) && groupedData.length > 0 && groupedData.every(isReadableBaseGroup)) {
        return groupedData.map((group) => ({
            key: group.key ?? null,
            entries: group.entries,
            hasKey: hasBaseGroupKey(group)
        }));
    }

    const entries = getObjectProperty(baseView.data, 'data');
    if (!Array.isArray(entries) || !entries.every(isBaseEntryLike)) {
        return null;
    }

    return [{ key: null, entries, hasKey: false }];
}

function isReadableBaseGroup(value: unknown): value is ReadableBaseEntryGroup {
    return isBaseEntryGroupLike(value) && value.entries.every(isBaseEntryLike);
}

function createBaseTable(
    context: RenderContext | null,
    baseView: BaseDataViewLike,
    properties: BasePropertyId[],
    groups: BaseEntryGroup[]
): { table: HTMLTableElement; unreadableCells: number } {
    let unreadableCells = 0;
    const table = createEl('table');
    table.className = 'obsidian-print-base-table';

    const thead = table.createTHead();
    const headerRow = thead.insertRow();
    properties.forEach((propertyId) => {
        const headerCell = createEl('th');
        headerCell.textContent = getBasePropertyDisplayName(baseView, propertyId);
        headerRow.appendChild(headerCell);
    });

    const tbody = table.createTBody();
    const isGrouped = Boolean(baseView.config?.groupBy) || groups.some((group) => group.hasKey);
    const summaryKeys = properties.map((propertyId) => safeCall(baseView.config?.getSummaryKey, baseView.config, propertyId));
    const addSummaryRow = (entries: BaseEntryLike[]) => {
        const controller = baseView.queryController;
        if (!controller || !baseView.data?.getSummaryValue || !summaryKeys.some((key) => key)) {
            return;
        }

        const row = tbody.insertRow();
        row.className = 'obsidian-print-base-summary-row';
        properties.forEach((propertyId, index) => {
            const cell = row.insertCell();
            const summaryKey = summaryKeys[index];
            if (!summaryKey) {
                return;
            }

            const value = safeCall(baseView.data?.getSummaryValue, baseView.data, controller, entries, propertyId, summaryKey);
            cell.createDiv().textContent = summaryKey;
            renderBaseValue(cell.createDiv(), value, context);
        });
    };
    groups.forEach((group) => {
        if (group.hasKey) {
            const groupRow = tbody.insertRow();
            groupRow.className = 'obsidian-print-base-group-row';
            const groupCell = createEl('th');
            groupCell.colSpan = properties.length;
            renderBaseValue(groupCell, group.key, context);
            groupRow.appendChild(groupCell);
        }

        if (isGrouped) {
            addSummaryRow(group.entries);
        }

        group.entries.forEach((entry) => {
            const row = tbody.insertRow();
            properties.forEach((propertyId) => {
                const cell = row.insertCell();
                unreadableCells += renderBaseEntryValue(cell, entry, propertyId, context) ? 0 : 1;
            });
        });
        if (!isGrouped) {
            addSummaryRow(group.entries);
        }
    });

    return { table, unreadableCells };
}

function renderBaseEntryValue(cell: HTMLTableCellElement, entry: BaseEntryLike, propertyId: BasePropertyId, context: RenderContext | null): boolean {
    let value: BaseValueLike | null | undefined;
    let isReadable = typeof entry.getValue === 'function';
    try {
        value = entry.getValue?.(propertyId);
    } catch {
        isReadable = false;
    }

    if (value) {
        return renderBaseValue(cell, value, context);
    }

    return renderFallbackFileValue(cell, entry, propertyId) || isReadable;
}

function renderBaseValue(cell: HTMLElement, value: BaseValueLike | null | undefined, context: RenderContext | null): boolean {
    if (!value) {
        return true;
    }

    if (typeof value.renderTo === 'function') {
        try {
            value.renderTo(cell, context);
            return true;
        } catch {
            cell.textContent = '';
        }
    }

    try {
        cell.textContent = value.toString();
        return true;
    } catch {
        return false;
    }
}

function renderFallbackFileValue(cell: HTMLTableCellElement, entry: BaseEntryLike, propertyId: BasePropertyId): boolean {
    if (propertyId === 'file.name' && entry.file?.basename) {
        cell.textContent = entry.file.basename;
        return true;
    }

    if (propertyId === 'file.path' && entry.file?.path) {
        cell.textContent = entry.file.path;
        return true;
    }

    return false;
}

function getBasePropertyDisplayName(baseView: BaseDataViewLike, propertyId: BasePropertyId): string {
    const displayName = safeCall(baseView.config?.getDisplayName, baseView.config, propertyId);
    if (typeof displayName === 'string' && displayName.trim().length > 0) {
        return displayName;
    }

    return propertyId.replace(/^(?:note|file|formula)\./, '');
}

function hasBaseGroupKey(group: BaseEntryGroupLike): boolean {
    const hasKey = safeCall(group.hasKey, group);
    if (typeof hasKey === 'boolean') {
        return hasKey;
    }

    return Boolean(group.key && getValueText(group.key).trim().length > 0);
}

function getValueText(value: BaseValueLike | null | undefined): string {
    if (!value) {
        return '';
    }

    try {
        return value.toString();
    } catch {
        return '';
    }
}

function getSearchablePropertyNames(value: object): string[] {
    return Object.getOwnPropertyNames(value).slice(0, MAX_BASE_VIEW_SEARCH_PROPERTIES);
}

function isSearchableObject(value: unknown): value is object {
    return typeof value === 'object'
        && value !== null
        && !(value instanceof Node);
}

function getObjectProperty(value: unknown, propertyName: string): unknown {
    if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
        return undefined;
    }

    try {
        return (value as Record<string, unknown>)[propertyName];
    } catch {
        return undefined;
    }
}

function getFunctionProperty(value: unknown, propertyName: string): (() => unknown) | undefined {
    const property = getObjectProperty(value, propertyName);
    return typeof property === 'function' ? property as () => unknown : undefined;
}

function safeCall<TArgs extends unknown[], TResult>(
    callback: ((...args: TArgs) => TResult) | undefined,
    thisArg: unknown,
    ...args: TArgs
): TResult | undefined {
    if (typeof callback !== 'function') {
        return undefined;
    }

    try {
        return callback.apply(thisArg, args);
    } catch {
        return undefined;
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function isBaseEntryLike(value: unknown): value is BaseEntryLike {
    if (!isRecord(value)) {
        return false;
    }

    const getValue = getObjectProperty(value, 'getValue');
    return getValue === undefined || typeof getValue === 'function';
}

function isBaseEntryGroupLike(value: unknown): value is ReadableBaseEntryGroup {
    if (!isRecord(value)) {
        return false;
    }

    const key = getObjectProperty(value, 'key');
    const entries = getObjectProperty(value, 'entries');
    const hasKey = getObjectProperty(value, 'hasKey');

    return (key === undefined || key === null || isBaseValueLike(key))
        && Array.isArray(entries)
        && (hasKey === undefined || typeof hasKey === 'function');
}

function isBaseValueLike(value: unknown): value is BaseValueLike {
    return isRecord(value) && typeof getObjectProperty(value, 'toString') === 'function';
}
