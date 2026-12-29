import React, {createContext, useCallback, useContext, useLayoutEffect, useMemo, useReducer, useRef, useState} from 'react';
import {Platform, Pressable, ScrollView, type StyleProp, Text, TextInput, type TextInputProps, type TextStyle, View, type ViewStyle} from 'react-native';

import {MarkdownStyledTextContext} from '../MarkdownStyledTextInput';
import {darkPalette, lightPalette} from '../MarkdownStyledTextInput/style';
import styles from './style';
import {buildMarkdownEditorModel, type MarkdownEditorLine, type MarkdownSpanOptions, type MarkdownStyledRun, type MarkdownStyleKey} from '../utils/markdownSpans';
import {addTableColumn, addTableRow, fillTableCells, findTables, LINE_BREAK_RE, type MarkdownTable, type MarkdownTableAlignment, type MarkdownTableCell, type MarkdownTableEdit, removeTableColumn, removeTableRow, setTableAlignment, setTableCell, splitTableTsv, toTableCellMarkdown} from '../utils/tableModel';
import {textChange} from '../utils/textChange';
import {toSelectionEvent} from '../utils/useRefocus';

import type MarkdownIt from 'markdown-it';
import type {MarkdownInputInstance, MarkdownSelection, MarkdownSelectionChangeEvent, MarkdownStyledTextStyles, MarkdownTableEditorProps} from '../types';

interface ActiveCell {
    column: number;
    /** The selections Android may report when the parent replaces the text, before it applies the selection that came with it. */
    echoes: readonly MarkdownSelection[];
    /** The last event of the input that had a caret. */
    event: MarkdownSelectionChangeEvent | null;
    /** Whether the parent knows `selection`. That waits for the render: a typed text and its caret arrive together, before the value shows where the cell is. */
    isReported: boolean;
    /** Whether the cell shows the live input (false once it lost focus: the cell stays selected for the actions). */
    live: boolean;
    row: number;
    /** The selection the input reported last, in offsets of the whole value; null until it reports one. */
    reported: MarkdownSelection | null;
    /** The same selection in the input's own text. */
    selection: MarkdownSelection | null;
    /** The input's own text: markdown trims cells, so deriving it from the source would eat a typed trailing space. */
    text: string;
    /** The text typed last with its caret, until the parent commits it: a parent that does so later first sets the input back. */
    typed: {selection: MarkdownSelection | null; text: string} | null;
}

/** A markdown text parsed once for all its grids. */
export interface MarkdownTablePart {
    /** The editor model's lines of `value`, by their start offset. */
    lines: ReadonlyMap<number, MarkdownEditorLine>;
    tables: readonly MarkdownTable[];
    value: string;
}

/** The editor's input props a live cell takes. */
export type MarkdownTableCellInputProps = Pick<TextInputProps, 'autoCapitalize' | 'autoCorrect' | 'inputAccessoryViewID' | 'keyboardAppearance' | 'keyboardType' | 'maxFontSizeMultiplier' | 'returnKeyType' | 'selectionColor' | 'spellCheck'>;

/** What `MarkdownIslandInput` shares with its grids: the texts they edit, and what their live cell input needs from it. */
export interface MarkdownTableIslandContextValue {
    cellInputProps: MarkdownTableCellInputProps;
    markdownit: MarkdownIt | undefined;
    onKeyPress: TextInputProps['onKeyPress'];
    parts: readonly MarkdownTablePart[];
    /** Called when a live cell input mounts and when it unmounts. */
    trackInput: (input: MarkdownInputInstance, mounted: boolean) => void;
    underline: boolean | undefined;
}

export const MarkdownTableIslandContext = createContext<MarkdownTableIslandContextValue | null>(null);

const NEXT_ALIGNMENT: Record<string, MarkdownTableAlignment> = {center: 'right', left: 'center', null: 'left', right: null};
const ALIGNMENT_LABELS: Record<string, string> = {center: 'center', left: 'left', null: 'none', right: 'right'};

const cellAt = (table: MarkdownTable, row: number, column: number): MarkdownTableCell | undefined => table.rows[row]?.cells[column];

/** Source offset of a caret in the cell input: leading whitespace and the escapes of typed pipes map onto the cell's markdown. */
const sourceOffset = (table: MarkdownTable, row: number, column: number, text: string, caret: number): number => {
    const cell = cellAt(table, row, column);

    if (!cell) {
        return table.rows[row]?.end ?? table.end;
    }

    const typed = text.slice(0, caret).trimStart();
    let length = typed.length;

    for (let index = 0; index < typed.length; index += 1) {
        if (typed[index] === '|' && typed[index - 1] !== '\\') {
            length += 1;
        }
    }

    return cell.start + Math.min(length, cell.markdown.length);
};

const isSameSelection = (one: MarkdownSelection | null | undefined, other: MarkdownSelection | null): boolean => one?.start === other?.start && one?.end === other?.end;

const sourceSelection = (table: MarkdownTable, {column, row}: ActiveCell, text: string, {end, start}: MarkdownSelection): MarkdownSelection => ({end: sourceOffset(table, row, column, text, end), start: sourceOffset(table, row, column, text, start)});

/** Caret in the cell input for a source offset in the cell: the inverse of `sourceOffset`. */
const textOffset = (cell: MarkdownTableCell, text: string, offset: number): number => {
    let caret = text.length - text.trimStart().length;

    for (let length = 0; caret < text.length && length < offset - cell.start; caret += 1) {
        length += text[caret] === '|' && text[caret - 1] !== '\\' ? 2 : 1;
    }

    return caret;
};

/** The space the user typed at the end of a cell or of the format there. The source has it no more once a change moved or removed only markers: at the end of a cell it is padding. */
const keptSpace = (text: string, source: string): string => {
    const withoutMarkers = (markdown: string): string => markdown.replace(/[*_~+`]+/g, '');
    const typed = withoutMarkers(text);

    return toTableCellMarkdown(typed) === withoutMarkers(source).trim() ? typed.slice(typed.trimEnd().length) : '';
};

/** Where Android moves the selection of a cell input whose text is replaced: to the same part of the text (see `SpannableStringBuilder.replace`), a caret also to the same distance to the end. */
const movedSelections = ({selection, text}: ActiveCell, next: string): MarkdownSelection[] => {
    if (Platform.OS !== 'android' || !selection || text.length === 0) {
        return [];
    }

    const {end, start} = selection;
    const move = (offset: number): number => Math.trunc((offset * next.length) / text.length);
    const fromEnd = next.length - text.length + end;

    return [{end: move(end), start: move(start)}, ...(start === end ? [{end: fromEnd, start: fromEnd}] : [])];
};

/** The styled runs of a cell, cut from its row's line in the core's editor model. */
const cellRuns = (line: MarkdownEditorLine | undefined, cell: MarkdownTableCell | undefined): MarkdownStyledRun[] => {
    if (!line || !cell || cell.markdown === '') {
        return [];
    }

    const from = cell.start - line.start;
    const to = cell.end - line.start;
    const runs: MarkdownStyledRun[] = [];
    let offset = 0;

    for (const run of line.parsed.runs) {
        const start = Math.max(offset, from);
        const end = Math.min(offset + run.text.length, to);

        if (end > start) {
            runs.push({styleKey: run.styleKey, text: run.text.slice(start - offset, end - offset)});
        }

        offset += run.text.length;
    }

    return runs;
};

type GridAction = 'add-row' | 'add-column' | 'remove-row' | 'remove-column' | 'align' | 'edit-as-markdown';

/** What the grid's inputs and buttons do. The functions read the latest props, so a rendered grid stays valid while only the value around its table changes. */
interface GridHandlers {
    blur: (cell: ActiveCell, event: Parameters<NonNullable<TextInputProps['onBlur']>>[0]) => void;
    changeText: (cell: ActiveCell, text: string) => void;
    focus: (cell: ActiveCell, event: Parameters<NonNullable<TextInputProps['onFocus']>>[0]) => void;
    keyPress: (cell: ActiveCell, event: Parameters<NonNullable<TextInputProps['onKeyPress']>>[0]) => void;
    moveDown: (row: number, column: number) => void;
    run: (action: GridAction, row: number, column: number) => void;
    select: (row: number, column: number) => void;
    selectionChange: (cell: ActiveCell, event: MarkdownSelectionChangeEvent) => void;
}

interface GridViewProps {
    active: ActiveCell | null;
    cellInputProps: MarkdownTableCellInputProps | undefined;
    dark: boolean;
    editable: boolean;
    handlers: GridHandlers;
    inputRef: (input: MarkdownInputInstance | null) => void;
    lines: ReadonlyMap<number, MarkdownEditorLine>;
    /** The controlled selection of the live input. */
    liveSelection: MarkdownSelection | undefined;
    overrides: MarkdownStyledTextStyles | undefined;
    /** The editor model's keys of the table's lines: they change when the styling of a row changes. */
    rowKeys: string;
    showEditAsMarkdown: boolean;
    /** The table's source text. */
    source: string;
    style: StyleProp<ViewStyle>;
    table: MarkdownTable;
    textStyle: StyleProp<TextStyle>;
}

const nextAlignment = (alignment: MarkdownTableAlignment): MarkdownTableAlignment => NEXT_ALIGNMENT[String(alignment)] ?? null;

/** The rendered grid only depends on its table's text and the styling of its rows; `table` and `lines` themselves change with every edit of the value. */
const sameGrid = (previous: GridViewProps, next: GridViewProps): boolean => previous.source === next.source && previous.rowKeys === next.rowKeys && previous.active === next.active && previous.liveSelection?.start === next.liveSelection?.start && previous.liveSelection?.end === next.liveSelection?.end && previous.dark === next.dark && previous.editable === next.editable && previous.showEditAsMarkdown === next.showEditAsMarkdown && previous.overrides === next.overrides && previous.textStyle === next.textStyle && previous.style === next.style && previous.handlers === next.handlers && previous.inputRef === next.inputRef && previous.cellInputProps === next.cellInputProps;

const GridView = React.memo(function GridView({active, cellInputProps, dark, editable, handlers, inputRef, lines, liveSelection, overrides, showEditAsMarkdown, style, table, textStyle}: GridViewProps): React.JSX.Element {
    const palette = dark ? darkPalette : lightPalette;
    const columnCount = table.alignments.length;
    const selectedRow = active?.row ?? table.rows.length - 1;
    const selectedColumn = active?.column ?? columnCount - 1;
    const resolve = (styleKey: string): StyleProp<TextStyle> => styleKey.split('|').flatMap(key => (key === '' || key === 'table' ? [] : [palette[key as MarkdownStyleKey], overrides?.[key as MarkdownStyleKey] ?? null]));

    // Computed once per render: each width reads every row.
    const columnWidths = table.alignments.map((_alignment, column) => {
        let longest = active?.column === column ? active.text.length : 0;

        for (const row of table.rows) {
            longest = Math.max(longest, row.cells[column]?.markdown.length ?? 0);
        }

        return Math.min(Math.max(longest * 8 + 24, 72), 280);
    });

    const renderCell = (row: number, column: number): React.JSX.Element => {
        const label = `row ${row + 1}, column ${column + 1}`;
        const role = row === 0 ? 'columnheader' : 'cell';
        const alignment = table.alignments[column] ?? null;
        const cellStyle = [styles.cell, dark ? styles.cellDark : null, {width: columnWidths[column]}, active?.row === row && active.column === column ? (dark ? styles.cellSelectedDark : styles.cellSelected) : null];
        const baseText: StyleProp<TextStyle> = [palette.base, row === 0 ? palette['table-header'] : null, textStyle, {textAlign: alignment ?? 'auto'}];

        if (editable && active?.live && active.row === row && active.column === column) {
            const cell = active;

            return (
                <View key={column} role={role} style={cellStyle}>
                    <TextInput {...cellInputProps} accessibilityLabel={label} autoFocus multiline onBlur={event => handlers.blur(cell, event)} onChangeText={text => handlers.changeText(cell, text)} onFocus={event => handlers.focus(cell, event)} onKeyPress={event => handlers.keyPress(cell, event)} onSelectionChange={event => handlers.selectionChange(cell, event)} onSubmitEditing={() => handlers.moveDown(cell.row, cell.column)} ref={inputRef} scrollEnabled={false} selection={liveSelection} style={[baseText, styles.cellInput]} submitBehavior="submit" value={cell.text} />
                </View>
            );
        }

        return (
            <Pressable accessibilityLabel={label} accessibilityState={{disabled: !editable}} accessibilityValue={{text: cellAt(table, row, column)?.markdown ?? ''}} disabled={!editable} key={column} onPress={() => handlers.select(row, column)} role={role} style={cellStyle}>
                <Text maxFontSizeMultiplier={cellInputProps?.maxFontSizeMultiplier} style={baseText}>
                    {cellRuns(lines.get(table.rows[row]!.start), cellAt(table, row, column)).map((run, index) =>
                        run.styleKey ? (
                            <Text key={index} style={resolve(run.styleKey)}>
                                {run.text}
                            </Text>
                        ) : (
                            run.text
                        ),
                    )}
                </Text>
            </Pressable>
        );
    };

    const actions: {action: GridAction; disabled: boolean; label: string; name: string}[] = [
        {action: 'add-row', disabled: false, label: 'Add row', name: '+ Row'},
        {action: 'add-column', disabled: false, label: 'Add column', name: '+ Column'},
        {action: 'remove-row', disabled: active === null || table.rows.length < 2 || selectedRow === 0, label: 'Remove row', name: '− Row'},
        {action: 'remove-column', disabled: active === null || columnCount < 2, label: 'Remove column', name: '− Column'},
        {action: 'align', disabled: false, label: 'Change column alignment', name: `Align: ${ALIGNMENT_LABELS[String(table.alignments[selectedColumn] ?? null)]}`},
    ];

    if (showEditAsMarkdown) {
        actions.push({action: 'edit-as-markdown', disabled: false, label: 'Edit table as markdown', name: 'Edit as markdown'});
    }

    return (
        <View style={style}>
            <ScrollView horizontal keyboardShouldPersistTaps="handled">
                <View accessibilityLabel="Table" role="grid" style={[styles.grid, dark ? styles.gridDark : null]}>
                    {table.rows.map((row, rowIndex) => (
                        <View key={rowIndex} role="row" style={[styles.row, dark ? styles.rowDark : null, rowIndex === 0 ? (dark ? styles.headerDark : styles.header) : null]}>
                            {table.alignments.map((_alignment, column) => renderCell(rowIndex, column))}
                        </View>
                    ))}
                </View>
            </ScrollView>
            {editable ? (
                <View style={styles.actions}>
                    {actions.map(action => (
                        <Pressable accessibilityLabel={action.label} accessibilityRole="button" accessibilityState={{disabled: action.disabled}} disabled={action.disabled} key={action.label} onPress={() => handlers.run(action.action, selectedRow, selectedColumn)} style={styles.actionTarget}>
                            <View style={[styles.action, dark ? styles.actionDark : null, action.disabled ? styles.actionDisabled : null]}>
                                <Text style={[styles.actionText, dark ? styles.actionTextDark : null]}>{action.name}</Text>
                            </View>
                        </Pressable>
                    ))}
                </View>
            ) : null}
        </View>
    );
}, sameGrid);

/**
 * Edits one GFM table of a markdown value as a grid. One cell at a time has a
 * live `TextInput`; the other cells show their markdown styled like the rich
 * input. Every edit writes only the rows it changes (`setTableCell` and the
 * other table functions), so the rest of the value stays byte-identical.
 *
 * Enter moves down and adds a row below the last one, Tab moves right (on the
 * web Shift+Tab moves left), and a paste with a tab in it fills the cells to
 * the right and below; without a tab its line breaks become spaces. Rows and
 * columns are removed only while a cell is selected, and an edit that would
 * break the table is not written. `onExit` reports Tab past the last cell and
 * Shift+Tab before the first one. `selection`, in offsets of the whole value,
 * is applied to the live cell when it lies inside it.
 */
const MarkdownTableEditor = function MarkdownTableEditor(props: MarkdownTableEditorProps): React.JSX.Element | null {
    const {colorScheme, editable = true, formatStyles, markdownit, onEditAsMarkdown, selection, style, tableIndex, textStyle, underline, value} = props;
    const context = useContext(MarkdownStyledTextContext);
    const island = useContext(MarkdownTableIslandContext);
    const dark = (colorScheme ?? context.colorScheme) === 'dark';
    const overrides = formatStyles ?? context.formatStyles;
    const parser = markdownit ?? context.markdownit;
    const recognizeUnderline = underline ?? context.underline;
    const options = useMemo<MarkdownSpanOptions>(() => ({markdownit: parser, underline: recognizeUnderline}), [parser, recognizeUnderline]);
    // Inside `MarkdownIslandInput` the text is parsed once for all grids.
    const shared = island?.markdownit === parser && island?.underline === recognizeUnderline ? island?.parts.find(part => part.value === value) : undefined;
    const table = useMemo(() => (shared ? shared.tables : findTables(value, options))[tableIndex], [options, shared, tableIndex, value]);
    const lines = useMemo<ReadonlyMap<number, MarkdownEditorLine>>(() => shared?.lines ?? new Map(buildMarkdownEditorModel(value, options).lines.map(line => [line.start, line])), [options, shared, value]);
    const trackInput = island?.trackInput;
    const onKeyPress = island?.onKeyPress;
    const liveInput = useRef<MarkdownInputInstance | null>(null);
    // React 18 ignores a returned cleanup: the null call releases the input in every version.
    const inputRef = useCallback(
        (input: MarkdownInputInstance | null): void => {
            if (liveInput.current) {
                trackInput?.(liveInput.current, false);
            }

            liveInput.current = input;

            if (input) {
                trackInput?.(input, true);
            }
        },
        [trackInput],
    );
    const [active, setActive] = useState<ActiveCell | null>(null);
    const latest = useRef({onKeyPress, options, props, table});
    /** What was sent since the last render: the next event of the input can arrive before it. */
    const sentValue = useRef<string | null>(null);
    const sentText = useRef<{column: number; row: number; text: string} | null>(null);
    /** A caret of the live cell that is not reported yet: the render does that, or the blur if it comes first. */
    const sentCaret = useRef<{event: MarkdownSelectionChangeEvent; selection: MarkdownSelection; text: string} | null>(null);
    /** Whether a button removed the row or column of the live cell since the last render: what its input still sends belongs to no cell. */
    const isCellRemoved = useRef(false);
    /** Ends what `sentValue` says also when the parent ignores it and does not render. */
    const [, render] = useReducer((count: number) => count + 1, 0);

    useLayoutEffect(() => {
        latest.current = {onKeyPress, options, props, table};
        sentValue.current = null;
        sentText.current = null;
        sentCaret.current = null;
        isCellRemoved.current = false;
    });

    const handlers = useMemo<GridHandlers>(() => {
        // Called from events only, after the layout effect stored the props of the last render.
        const current = (): {options: MarkdownSpanOptions; props: MarkdownTableEditorProps; table: MarkdownTable} => {
            const {options: currentOptions, props: currentProps, table: currentTable} = latest.current;
            const sent = sentValue.current;

            return sent === null ? {options: currentOptions, props: currentProps, table: currentTable!} : {options: currentOptions, props: {...currentProps, value: sent}, table: findTables(sent, currentOptions)[currentProps.tableIndex] ?? currentTable!};
        };
        /** Returns false for an edit after which markdown-it would not see the intended table; it is not written. */
        const commit = (edit: MarkdownTableEdit): boolean => {
            const {props: currentProps} = current();

            if (edit.status !== 'failed' && edit.value !== currentProps.value) {
                sentValue.current = edit.value;
                render();
                currentProps.onChangeText(edit.value);
            }

            return edit.status !== 'failed';
        };
        /** The text of a cell's input after its last event. */
        const textOf = (cell: ActiveCell): string => (sentText.current?.row === cell.row && sentText.current.column === cell.column ? sentText.current.text : cell.text);
        /** Applies what the input of a cell sent, unless that cell was left in the meantime. */
        const updateCell = (cell: ActiveCell, change: (currentCell: ActiveCell) => Partial<ActiveCell>): void => setActive(currentCell => (currentCell && currentCell.row === cell.row && currentCell.column === cell.column ? {...currentCell, ...change(currentCell)} : currentCell));
        const select = (row: number, column: number): void => setActive({column, echoes: [], event: null, isReported: true, live: true, reported: null, row, selection: null, text: cellAt(current().table, row, column)?.markdown ?? '', typed: null});

        const moveDown = (row: number, column: number): void => {
            if (isCellRemoved.current) {
                return;
            }

            const {options: currentOptions, props: currentProps, table: currentTable} = current();

            if (row + 1 < currentTable.rows.length || commit(addTableRow(currentProps.value, currentTable, currentTable.rows.length, currentOptions))) {
                select(row + 1, column);
            }
        };

        const moveRight = (row: number, column: number): void => {
            const {props: currentProps, table: currentTable} = current();

            if (column + 1 < currentTable.alignments.length) {
                select(row, column + 1);
            } else if (row + 1 < currentTable.rows.length) {
                select(row + 1, 0);
            } else {
                currentProps.onExit?.('after');
            }
        };

        const moveLeft = (row: number, column: number): void => {
            const {props: currentProps, table: currentTable} = current();

            if (column > 0) {
                select(row, column - 1);
            } else if (row > 0) {
                select(row - 1, currentTable.alignments.length - 1);
            } else {
                currentProps.onExit?.('before');
            }
        };

        return {
            blur: (cell, event) => {
                const {props: currentProps, table: currentTable} = current();
                const caret = sentCaret.current;

                // The input that gets the focus reports its caret next, so the one of this cell cannot wait for the render.
                if (caret) {
                    currentProps.onSelectionChange?.(toSelectionEvent(caret.event, sourceSelection(currentTable, cell, caret.text, caret.selection)));
                }

                updateCell(cell, () => ({isReported: true, live: false, typed: null}));
                currentProps.onBlur?.(event);
            },
            changeText: (cell, text) => {
                if (isCellRemoved.current) {
                    return;
                }

                const {options: currentOptions, props: currentProps, table: currentTable} = current();
                // Only what the change inserted counts: the cell's own text may hold a tab.
                const before = textOf(cell);
                const {inserted, removed, start} = textChange(before, text);

                if (inserted === '\t') {
                    // What this input still sends before the next cell is mounted is no pasted range.
                    sentText.current = {column: cell.column, row: cell.row, text};
                    moveRight(cell.row, cell.column);
                } else if (inserted === '\n' || inserted === '\r' || inserted === '\r\n') {
                    // Enter, also over a selection (the web types it as a line break): moves down, the cell keeps its text.
                    moveDown(cell.row, cell.column);
                } else if (inserted.includes('\t')) {
                    // A spreadsheet range pasted at the caret; the text around it stays in the cells at its ends.
                    const values = splitTableTsv(inserted);
                    const first = values[0]!;
                    const last = values[values.length - 1]!;

                    first[0] = before.slice(0, start) + first[0]!;
                    last[last.length - 1] = last[last.length - 1]! + before.slice(start + removed);
                    commit(fillTableCells(currentProps.value, currentTable, cell.row, cell.column, values, currentOptions));
                } else {
                    // Without a tab a paste belongs to this cell, which holds no line breaks. A spreadsheet cell copied on its own may come in quotes.
                    const values = inserted.startsWith('"') ? splitTableTsv(inserted) : [];
                    const pasted = values.length === 1 ? values[0]![0]! : inserted;
                    const line = before.slice(0, start) + pasted.replace(LINE_BREAK_RE, ' ') + before.slice(start + removed);

                    sentText.current = {column: cell.column, row: cell.row, text: line};
                    updateCell(cell, () => ({text: line, typed: {selection: null, text: line}}));
                    commit(setTableCell(currentProps.value, currentTable, cell.row, cell.column, line, currentOptions));
                }
            },
            focus: (cell, event) => {
                // A new input has its caret at the end, and not every platform reports that.
                const end = {end: cell.text.length, start: cell.text.length};
                const copy = toSelectionEvent(event, end);

                updateCell(cell, ({selection: known}) => (known ? {} : {event: copy, isReported: false, selection: end}));
                current().props.onFocus?.(event);
            },
            keyPress: (cell, event) => {
                latest.current.onKeyPress?.(event);

                // Browsers move the focus on Tab; native platforms type a tab character, handled as a change.
                if (Platform.OS !== 'web' || event.nativeEvent.key !== 'Tab') {
                    return;
                }

                event.preventDefault();

                if ('shiftKey' in event.nativeEvent && event.nativeEvent.shiftKey === true) {
                    moveLeft(cell.row, cell.column);
                } else {
                    moveRight(cell.row, cell.column);
                }
            },
            moveDown,
            run: (action, row, column) => {
                const {options: currentOptions, props: currentProps, table: currentTable} = current();
                const source = currentProps.value;
                const columns = currentTable.alignments.length;
                const rows = currentTable.rows.length;
                // A second tap can arrive before the buttons know that the first one removed the selected row or column. As without a selected cell, they then go to the last one.
                const lastColumn = Math.min(column, columns - 1);

                if (action === 'add-row') {
                    commit(addTableRow(source, currentTable, Math.min(row + 1, rows), currentOptions));
                } else if (action === 'add-column') {
                    commit(addTableColumn(source, currentTable, lastColumn + 1, null, currentOptions));
                } else if (action === 'remove-row') {
                    isCellRemoved.current = (row < rows && commit(removeTableRow(source, currentTable, row, currentOptions))) || isCellRemoved.current;
                } else if (action === 'remove-column') {
                    isCellRemoved.current = (column < columns && columns > 1 && commit(removeTableColumn(source, currentTable, column, currentOptions))) || isCellRemoved.current;
                } else if (action === 'align') {
                    commit(setTableAlignment(source, currentTable, lastColumn, nextAlignment(currentTable.alignments[lastColumn] ?? null), currentOptions));
                } else {
                    currentProps.onEditAsMarkdown?.(cellAt(currentTable, row, column)?.start ?? currentTable.rows[row]?.start ?? currentTable.start);
                }
            },
            select,
            selectionChange: (cell, event) => {
                const {end, start} = event.nativeEvent.selection;
                const copy = toSelectionEvent(event, {end, start});
                const {selection: wanted} = current().props;

                // The selection of the old text, after a command that set another one: that one follows.
                if (cell.echoes.some(echo => isSameSelection(echo, copy.nativeEvent.selection)) && wanted && !isSameSelection(wanted, cell.reported)) {
                    updateCell(cell, () => ({echoes: []}));

                    return;
                }

                sentCaret.current = {event: copy, selection: {end, start}, text: textOf(cell)};
                updateCell(cell, ({typed}) => ({echoes: [], event: copy, isReported: false, selection: {end, start}, typed: typed && {...typed, selection: typed.selection ?? {end, start}}}));
            },
        };
    }, []);

    // Keep the input's text while it writes the cell's markdown; reset it when the source changed otherwise.
    if (active && (!table || active.row >= table.rows.length || active.column >= table.alignments.length)) {
        setActive(null);
    } else if (active && table && toTableCellMarkdown(active.text) !== (cellAt(table, active.row, active.column)?.markdown ?? '')) {
        const source = cellAt(table, active.row, active.column)?.markdown ?? '';
        const typed = active.typed && toTableCellMarkdown(active.typed.text) === source ? active.typed : null;
        const text = typed?.text ?? source + keptSpace(active.text, source);
        const echoes = typed ? [] : movedSelections(active, text);

        // A parent that commits the typed text later: the input gets it back with its caret.
        setActive({...active, echoes, ...(typed?.selection ? {isReported: false, selection: typed.selection} : null), text});
    } else if (active?.live && !editable) {
        // Locking the grid closes its live cell; still live when it is unlocked, the cell would mount an input that takes the focus.
        setActive({...active, live: false});
    }

    useLayoutEffect(() => {
        if (!active?.selection || !active.event || !table) {
            return;
        }

        const {column, event, row, selection: own, text, typed} = active;
        const reported = sourceSelection(table, active, text, own);

        if (active.isReported) {
            // The caret moved with its cell when the parent changed the text around it. A command may put it at the old offset later.
            if (active.reported && isSameSelection(props.selection, reported) && !isSameSelection(active.reported, reported)) {
                // eslint-disable-next-line react-hooks/set-state-in-effect -- keeps up with the selection of the parent
                setActive({...active, reported});
            }

            return;
        }

        const isCommitted = typed !== null && toTableCellMarkdown(typed.text) === cellAt(table, row, column)?.markdown;

        // Marks the event as reported; the parent renders for it anyway.
        setActive({...active, isReported: true, reported, typed: isCommitted ? null : typed});
        props.onSelectionChange?.(toSelectionEvent(event, reported));
    }, [active, props, table]);

    if (!table) {
        return null;
    }

    /** The controlled selection of the live input: its own selection while `selection` is the one it reported, else `selection` mapped into the cell text (a command set it). */
    const cellSelection = (cell: ActiveCell): MarkdownSelection | undefined => {
        const source = cellAt(table, cell.row, cell.column);
        const own = cell.selection ?? undefined;

        // The space at the end of the cell's own text is padding in the source.
        const padding = cell.text.length - cell.text.trimEnd().length;

        if (!selection || !source || selection.start < source.start || selection.end > source.end + padding || isSameSelection(selection, cell.reported)) {
            return own;
        }

        // A caret behind the padding is reported at the end of the source.
        const toText = (offset: number): number => (offset === source.end && own?.end === cell.text.length ? own.end : textOffset(source, cell.text, offset));

        return {end: toText(selection.end), start: toText(selection.start)};
    };

    return <GridView active={active} cellInputProps={island?.cellInputProps} dark={dark} editable={editable} handlers={handlers} inputRef={inputRef} lines={lines} liveSelection={active?.live ? cellSelection(active) : undefined} overrides={overrides} rowKeys={table.rows.map(row => lines.get(row.start)?.key ?? '').join(' ')} showEditAsMarkdown={onEditAsMarkdown !== undefined} source={value.slice(table.start, table.end)} style={style} table={table} textStyle={textStyle} />;
};

export default MarkdownTableEditor;
