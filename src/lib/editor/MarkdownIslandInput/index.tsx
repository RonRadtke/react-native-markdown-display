import React, {useCallback, useContext, useEffect, useMemo, useRef, useState} from 'react';
import {type NativeSyntheticEvent, ScrollView, type StyleProp, StyleSheet, TextInput, type TextInputSelectionChangeEventData, type TextStyle, View} from 'react-native';

import MarkdownStyledTextInput, {MarkdownStyledTextContext} from '../MarkdownStyledTextInput';
import MarkdownTableEditor, {MarkdownTableIslandContext, type MarkdownTableIslandContextValue, textChange} from '../MarkdownTableEditor';
import styles from './style';
import {buildMarkdownEditorModel, type MarkdownSpanOptions} from '../utils/markdownSpans';
import {findTables, type MarkdownTable} from '../utils/tableModel';

import type {MarkdownSelection, MarkdownStyledTextInputProps, MarkdownTableExitDirection} from '../types';

interface ProseSegment {
    /** Index (from the end) of the island after the segment, -1 when it is the last segment. */
    afterFromEnd: number;
    /** Index (from the start) of the island before the segment, -1 for the first segment. */
    before: number;
    end: number;
    inner: string;
    innerStart: number;
    key: string;
    kind: 'prose';
    /** Line breaks after the previous table, kept byte for byte and not shown. */
    lead: string;
    start: number;
    /** Line breaks before the next table, kept byte for byte and not shown. */
    trail: string;
}

interface IslandSegment {
    /** The table's id (see `carryIds`); the grid is keyed by it. */
    id: number;
    /** The table's index in `findTables(value)`. */
    index: number;
    key: string;
    kind: 'island';
    table: MarkdownTable;
}

type Segment = ProseSegment | IslandSegment;

interface FocusedProse {
    afterFromEnd: number;
    before: number;
    key: string;
    /** The separators the input had when it got focus; kept while it is focused, so a typed line break at its edge stays in the input. */
    lead: string;
    trail: string;
}

/** Ids of the tables of `value`, in order; a grid keeps its id while its table survives edits. */
interface TableIds {
    ids: number[];
    /** The next new id. */
    next: number;
    tables: readonly MarkdownTable[];
    value: string;
}

const FIRST_KEY = 'prose:start';
/** Key of a grid's live cell input among the inputs the forwarded ref can point to. */
const CELL_KEY = 'cell';
const LEAD_RE = /^(?:\r\n|\r|\n)(?:[ \t]*(?:\r\n|\r|\n))*/;
const TRAIL_RE = /(?:\r\n|\r|\n)(?:[ \t]*(?:\r\n|\r|\n))*$/;
const BREAK_RE = /^(?:\r\n|\r|\n)/;

const countBreaks = (text: string): number => (text.match(/\r\n|\r|\n/g) ?? []).length;

const assignRef = (ref: React.ForwardedRef<TextInput>, instance: TextInput | null): void => {
    if (typeof ref === 'function') {
        ref(instance);
    } else if (ref) {
        ref.current = instance;
    }
};

/**
 * Carries the table ids of the previous value over to the tables of the next value. The text before the changed range
 * is unchanged, so a table that starts there keeps the id of the table with the same start; the text after it is only
 * moved, so a table that ends there keeps the id of the table with the same end. A table of inserted text only is new.
 */
const carryIds = (previous: TableIds, value: string, tables: readonly MarkdownTable[]): TableIds => {
    const {inserted, removed, start} = textChange(previous.value, value);
    const shift = inserted.length - removed;
    const taken = new Set<number>();
    let next = previous.next;
    const ids = tables.map(table => {
        const match = previous.tables.findIndex((old, index) => !taken.has(index) && (table.start < start ? old.start === table.start : table.end > start + inserted.length && old.end + shift === table.end));

        if (match < 0) {
            next += 1;

            return next - 1;
        }

        taken.add(match);

        return previous.ids[match]!;
    });

    return {ids, next, tables, value};
};

/** Cuts what a change inserted to `room` characters more than it removed, as TextInput's `maxLength` does. */
const limitChange = (previous: string, next: string, room: number): string => {
    const {inserted, removed, start} = textChange(previous, next);

    return next.slice(0, start) + inserted.slice(0, Math.max(0, room + removed)) + previous.slice(start + removed);
};

/** A prose segment between two islands (or the value's ends); the blank lines next to a table are separators, not shown. */
const proseSegment = (value: string, start: number, end: number, before: number, afterFromEnd: number, key: string, focused: FocusedProse | null): ProseSegment => {
    const text = value.slice(start, end);
    const keep = focused?.key === key && text.startsWith(focused.lead) && text.length >= focused.lead.length + focused.trail.length && text.endsWith(focused.trail);
    let lead = keep ? focused.lead : '';

    if (!keep && before >= 0) {
        lead = (text.trim() === '' && afterFromEnd >= 0 ? BREAK_RE.exec(text) : LEAD_RE.exec(text))?.[0] ?? '';
    }

    const trail = keep ? focused.trail : afterFromEnd >= 0 ? (TRAIL_RE.exec(text.slice(lead.length))?.[0] ?? '') : '';
    const innerStart = start + lead.length;

    return {afterFromEnd, before, end, inner: value.slice(innerStart, end - trail.length), innerStart, key, kind: 'prose', lead, start, trail};
};

/**
 * A `MarkdownInputComponent` that edits tables as grids. The value is split at
 * its tables into prose and table islands: prose is edited in
 * `MarkdownStyledTextInput` slices, tables in `MarkdownTableEditor` grids.
 * Every edit is spliced back into the whole value and selections are reported
 * in offsets of the whole value, so commands and shortcuts work unchanged.
 *
 * A table becomes an island only while the caret is outside it and it is not
 * part of the focused prose input, so a table typed by hand stays source until
 * the input loses focus. "Edit as markdown" turns an island back into source.
 * Without islands it renders exactly one `MarkdownStyledTextInput`.
 *
 * `maxLength` limits the whole value. The forwarded ref points to the focused
 * input (a prose input or a cell), and to the first prose input otherwise.
 */
const MarkdownIslandInput = React.forwardRef<TextInput, MarkdownStyledTextInputProps>(function MarkdownIslandInput(props, ref) {
    const {autoFocus, colorScheme, editable, formatStyles, markdownit, maxLength, onBlur, onChangeText, onContentSizeChange, onFocus, onSelectionChange, placeholder, selection, style, underline, value, ...inputProps} = props;
    const context = useContext(MarkdownStyledTextContext);
    const parser = markdownit ?? context.markdownit;
    const recognizeUnderline = underline ?? context.underline;
    const options = useMemo<MarkdownSpanOptions>(() => ({markdownit: parser, underline: recognizeUnderline}), [parser, recognizeUnderline]);
    const tables = useMemo(() => findTables(value, options), [options, value]);
    const [tableIds, setTableIds] = useState<TableIds>(() => ({ids: tables.map((_table, index) => index), next: tables.length, tables, value}));
    const [focused, setFocused] = useState<FocusedProse | null>(null);
    // The island whose cell the user works in stays an island although the selection lies inside it (table ids).
    const [activeTable, setActiveTable] = useState<number | null>(null);
    const [forcedSource, setForcedSource] = useState<number | null>(null);
    const [pendingCaret, setPendingCaret] = useState<number | null>(null);
    const inputs = useRef(new Map<string, TextInput>());
    const focusedKey = useRef<string | null>(null);
    const pointed = useRef<TextInput | null>(null);
    let identity = tableIds;

    if (tableIds.tables !== tables) {
        identity = carryIds(tableIds, value, tables);
        setTableIds(identity);
    }

    /** Points the forwarded ref to the focused input while it is mounted, else to the first prose input. */
    const repoint = useCallback((): void => {
        const target = (focusedKey.current === null ? undefined : inputs.current.get(focusedKey.current)) ?? inputs.current.get(FIRST_KEY) ?? null;

        if (pointed.current !== target) {
            pointed.current = target;
            assignRef(ref, target);
        }
    }, [ref]);

    const registerInput = useCallback(
        (key: string, instance: TextInput | null): void => {
            if (instance) {
                inputs.current.set(key, instance);
            } else {
                inputs.current.delete(key);
            }

            repoint();
        },
        [repoint],
    );

    // A grid's live cell input mounts when a cell is tapped or reached with Tab or Enter, and takes the focus.
    const trackInput = useCallback(
        (input: TextInput): (() => void) => {
            inputs.current.set(CELL_KEY, input);
            focusedKey.current = CELL_KEY;
            repoint();

            return () => {
                if (inputs.current.get(CELL_KEY) === input) {
                    inputs.current.delete(CELL_KEY);
                }

                repoint();
            };
        },
        [repoint],
    );

    const islands = tables.flatMap((table, index) => {
        const id = identity.ids[index]!;
        const fromEnd = tables.length - 1 - index;
        const insideFocused = focused !== null && index > focused.before && fromEnd > focused.afterFromEnd;
        const caretInside = selection.end > table.start && selection.start < table.end;

        return forcedSource === id || insideFocused || (caretInside && activeTable !== id) ? [] : [{id, index, table}];
    });
    const segments: Segment[] = [];
    let cursor = 0;
    let before = -1;
    let beforeKey = FIRST_KEY;

    for (const {id, index, table} of islands) {
        segments.push(proseSegment(value, cursor, table.start, before, tables.length - 1 - index, beforeKey, focused), {id, index, key: `table:${id}`, kind: 'island', table});
        cursor = table.end;
        before = index;
        beforeKey = `prose:${id}`;
    }

    segments.push(proseSegment(value, cursor, value.length, before, -1, beforeKey, focused));

    const proseKeys = segments.flatMap(segment => (segment.kind === 'prose' ? [segment.key] : [])).join(' ');
    // One ref callback per prose input: a new callback would detach and attach the input on every render.
    const proseRefs = useMemo(() => new Map(proseKeys.split(' ').map((key): [string, (instance: TextInput | null) => void] => [key, instance => registerInput(key, instance)])), [proseKeys, registerInput]);
    const hasIslands = islands.length > 0;
    const gridEditable = editable !== false && inputProps.readOnly !== true;
    const {color, fontFamily, fontSize, fontStyle, fontVariant, fontWeight, letterSpacing, lineHeight, textAlign, textAlignVertical, textTransform, writingDirection} = StyleSheet.flatten(style) ?? {};
    // The text part of the input style (the container keeps the box: border, padding, size). It is kept while its values do not change, so unchanged grids are not drawn again.
    const textStyle = useMemo<StyleProp<TextStyle>>(() => [{color, fontFamily, fontSize, fontStyle, fontVariant, fontWeight, letterSpacing, lineHeight, textAlign, textAlignVertical, textTransform, writingDirection}, styles.prose], [color, fontFamily, fontSize, fontStyle, fontVariant, fontWeight, letterSpacing, lineHeight, textAlign, textAlignVertical, textTransform, writingDirection]);
    // The grids share one parse of the value instead of each parsing it again.
    const shared = useMemo<MarkdownTableIslandContextValue | null>(() => (hasIslands ? {lines: new Map(buildMarkdownEditorModel(value, options).lines.map(line => [line.start, line])), markdownit: parser, tables, trackInput, underline: recognizeUnderline, value} : null), [hasIslands, options, parser, recognizeUnderline, tables, trackInput, value]);

    // "Edit as markdown" and Tab out of a grid move the focus into a prose input once it is mounted.
    useEffect(() => {
        if (pendingCaret === null) {
            return;
        }

        const target = segments.find((segment): segment is ProseSegment => segment.kind === 'prose' && pendingCaret >= segment.innerStart && pendingCaret <= segment.innerStart + segment.inner.length);

        inputs.current.get(target?.key ?? FIRST_KEY)?.focus();
    });

    const handleProseFocus = (segment: ProseSegment, event: Parameters<NonNullable<typeof onFocus>>[0]): void => {
        focusedKey.current = segment.key;
        repoint();
        setFocused({afterFromEnd: segment.afterFromEnd, before: segment.before, key: segment.key, lead: segment.lead, trail: segment.trail});
        setForcedSource(null);
        onFocus?.(event);
    };

    const handleProseBlur = (segment: ProseSegment, event: Parameters<NonNullable<typeof onBlur>>[0]): void => {
        setFocused(current => (current?.key === segment.key ? null : current));
        setPendingCaret(null);
        onBlur?.(event);
    };

    /** A prose input reports its caret: the grid that had the caret stops holding it. */
    const reportSelection = (event: NativeSyntheticEvent<TextInputSelectionChangeEventData>, start: number, end: number): void => {
        setActiveTable(null);
        setPendingCaret(null);
        // The spread keeps the event's fields; the selection is moved into the whole value.
        onSelectionChange?.({...event, nativeEvent: {...event.nativeEvent, selection: {end, start}}});
    };

    if (!hasIslands) {
        const plainSelection: MarkdownSelection = pendingCaret === null ? selection : {end: pendingCaret, start: pendingCaret};
        const plain: ProseSegment = proseSegment(value, 0, value.length, -1, -1, FIRST_KEY, null);

        return <MarkdownStyledTextInput {...inputProps} autoFocus={autoFocus} colorScheme={colorScheme} editable={editable} formatStyles={formatStyles} markdownit={markdownit} maxLength={maxLength} onBlur={event => handleProseBlur(plain, event)} onChangeText={onChangeText} onContentSizeChange={onContentSizeChange} onFocus={event => handleProseFocus(plain, event)} onSelectionChange={event => reportSelection(event, event.nativeEvent.selection.start, event.nativeEvent.selection.end)} placeholder={placeholder} ref={proseRefs.get(FIRST_KEY)} selection={plainSelection} style={style} underline={underline} value={value} />;
    }

    const eol = /\r\n|\r|\n/.exec(value)?.[0] ?? '\n';

    /** Whether a new value keeps to `maxLength`; like TextInput, a value already over it may still shrink. */
    const fits = (next: string): boolean => maxLength === undefined || next.length <= maxLength || next.length <= value.length;

    /** Splices a prose edit into the value; a blank line keeps the text from joining a neighbouring table. */
    const changeProse = (segment: ProseSegment, typed: string): void => {
        // `maxLength` counts the whole value: the change inserts only what still fits.
        const text = maxLength === undefined ? typed : limitChange(segment.inner, typed, maxLength - value.length);
        const write = (lead: string, trail: string): string => value.slice(0, segment.start) + lead + text + trail + value.slice(segment.end);
        const neighbours = segments.filter((candidate): candidate is IslandSegment => candidate.kind === 'island' && (candidate.index === segment.before || tables.length - 1 - candidate.index === segment.afterFromEnd));
        let next = write(segment.lead, segment.trail);
        const kept = (candidate: string): boolean => {
            const found = findTables(candidate, options);

            return neighbours.every(({table}) => {
                const shift = table.start >= segment.end ? candidate.length - value.length : 0;

                return found.some(other => other.start === table.start + shift && other.end === table.end + shift);
            });
        };

        if (neighbours.length > 0 && !kept(next)) {
            const lead = segment.before >= 0 ? segment.lead + eol.repeat(Math.max(0, 2 - countBreaks(segment.lead))) : segment.lead;
            const trail = segment.afterFromEnd >= 0 ? eol.repeat(Math.max(0, 2 - countBreaks(segment.trail))) + segment.trail : segment.trail;

            next = write(lead, trail);
            setFocused(current => (current?.key === segment.key ? {...current, lead, trail} : current));
        }

        // A rejected change (nothing fits, or the blank lines do not) is reverted by the prose input.
        if (next !== value && fits(next)) {
            onChangeText(next);
        }
    };

    const changeTable = (next: string): void => {
        if (fits(next)) {
            onChangeText(next);
        }
    };

    const proseSelection = (segment: ProseSegment): MarkdownSelection => {
        const {length} = segment.inner;
        const local = (offset: number): number => Math.min(Math.max(offset - segment.innerStart, 0), length);
        const contains = (offset: number): boolean => offset >= segment.innerStart && offset <= segment.innerStart + length;

        if (pendingCaret !== null && contains(pendingCaret)) {
            return {end: local(pendingCaret), start: local(pendingCaret)};
        }

        // Inputs without the caret keep a stable caret at their end.
        return contains(selection.start) ? {end: local(selection.end), start: local(selection.start)} : {end: length, start: length};
    };

    const exitIsland = (position: number, direction: MarkdownTableExitDirection): void => {
        const neighbour = segments[direction === 'before' ? position - 1 : position + 1];

        // The caret goes to the edge of the prose next to the table; the effect above focuses that input.
        if (neighbour?.kind === 'prose') {
            setPendingCaret(direction === 'before' ? neighbour.innerStart + neighbour.inner.length : neighbour.innerStart);
        }
    };

    const editAsMarkdown = (id: number, offset: number): void => {
        setForcedSource(id);
        setActiveTable(null);
        setPendingCaret(offset);
    };

    return (
        <View style={style}>
            <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
                <MarkdownTableIslandContext.Provider value={shared}>
                    {segments.map((segment, position) =>
                        segment.kind === 'island' ? (
                            <MarkdownTableEditor
                                colorScheme={colorScheme}
                                editable={gridEditable}
                                formatStyles={formatStyles}
                                key={segment.key}
                                markdownit={markdownit}
                                onBlur={onBlur}
                                onChangeText={changeTable}
                                onEditAsMarkdown={offset => editAsMarkdown(segment.id, offset)}
                                onExit={direction => exitIsland(position, direction)}
                                onFocus={event => {
                                    focusedKey.current = CELL_KEY;
                                    repoint();
                                    setActiveTable(segment.id);
                                    onFocus?.(event);
                                }}
                                onSelectionChange={event => {
                                    setActiveTable(segment.id);
                                    onSelectionChange?.(event);
                                }}
                                selection={selection}
                                style={styles.island}
                                tableIndex={segment.index}
                                textStyle={textStyle}
                                underline={underline}
                                value={value}
                            />
                        ) : (
                            <MarkdownStyledTextInput
                                {...inputProps}
                                autoFocus={position === 0 ? autoFocus : false}
                                colorScheme={colorScheme}
                                editable={editable}
                                formatStyles={formatStyles}
                                key={segment.key}
                                markdownit={markdownit}
                                multiline
                                onBlur={event => handleProseBlur(segment, event)}
                                onChangeText={text => changeProse(segment, text)}
                                onFocus={event => handleProseFocus(segment, event)}
                                onSelectionChange={event => {
                                    const max = segment.end - segment.innerStart;
                                    const whole = (offset: number): number => segment.innerStart + Math.min(Math.max(offset, 0), max);

                                    reportSelection(event, whole(event.nativeEvent.selection.start), whole(event.nativeEvent.selection.end));
                                }}
                                ref={proseRefs.get(segment.key)}
                                scrollEnabled={false}
                                selection={proseSelection(segment)}
                                style={textStyle}
                                underline={underline}
                                value={segment.inner}
                            />
                        ),
                    )}
                </MarkdownTableIslandContext.Provider>
            </ScrollView>
        </View>
    );
});

MarkdownIslandInput.displayName = 'MarkdownIslandInput';

export default MarkdownIslandInput;
