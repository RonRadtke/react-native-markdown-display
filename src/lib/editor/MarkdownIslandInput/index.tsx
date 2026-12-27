import React, {useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, type StyleProp, StyleSheet, type TextStyle, View} from 'react-native';

import MarkdownStyledTextInput, {MarkdownStyledTextContext} from '../MarkdownStyledTextInput';
import MarkdownTableEditor, {type MarkdownTableCellInputProps, MarkdownTableIslandContext, type MarkdownTableIslandContextValue, type MarkdownTablePart, textChange} from '../MarkdownTableEditor';
import styles from './style';
import {buildMarkdownEditorModel, type MarkdownSpanOptions} from '../utils/markdownSpans';
import {findTables, type MarkdownTable} from '../utils/tableModel';
import {hasFocus, refocus, toSelectionEvent} from '../utils/useRefocus';

import type {MarkdownInputInstance, MarkdownRefComponent, MarkdownSelection, MarkdownSelectionChangeEvent, MarkdownStyledTextInputProps, MarkdownTableExitDirection} from '../types';

interface ProseSegment {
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
    /** End of the table in the whole value. */
    end: number;
    /** The table's id (see `carryIds`); the grid is keyed by it. */
    id: number;
    /** The table's index in `part.tables`. */
    index: number;
    key: string;
    kind: 'island';
    /** Where `part` starts in the whole value. */
    offset: number;
    /** The text the grid edits: the whole value, or the part of it before or after the focused input. */
    part: MarkdownTablePart;
    /** Start of the table in the whole value. */
    start: number;
    table: MarkdownTable;
}

type Segment = ProseSegment | IslandSegment;

interface FocusedProse {
    /** Length of the value before the input's segment. */
    head: number;
    key: string;
    /** The separators the input had when it got focus; kept while it is focused, so a typed line break at its edge stays in the input. */
    lead: string;
    /** Whether the input is one of the scroll view's inputs, not the plain input shown without grids. */
    split: boolean;
    /** Length of the value after the input's segment. */
    tail: number;
    trail: string;
    /** The value `head` and `tail` belong to. */
    value: string;
}

/** The grids of a value with their ids, in order; a grid keeps its id while its table survives edits. */
interface TableIds {
    head: MarkdownTablePart;
    islands: readonly IslandSegment[];
    /** The next new id. */
    next: number;
    tail: MarkdownTablePart;
    value: string;
}

const FIRST_KEY = 'prose:start';
/** Key of a grid's live cell input among the inputs the forwarded ref can point to. */
const CELL_KEY = 'cell';
/** How long a blurred prose input holds the split when a new one would remove other inputs: the focus event of the input the focus went to follows the blur event. */
const RESPLIT_DELAY = 100;
/** A table with more cells stays source: a keystroke in a cell draws the whole grid, which takes about 0.13 ms of JavaScript per cell (Hermes on a server CPU). */
export const MAX_GRID_CELLS = 250;
/** The props that identify one element; of several prose inputs only the first one has them. */
const UNNAMED = {accessibilityLabel: undefined, 'aria-label': undefined, id: undefined, nativeID: undefined, testID: undefined};
const LEAD_RE = /^(?:\r\n|\r|\n)(?:[ \t]*(?:\r\n|\r|\n))*/;
const TRAIL_RE = /(?:\r\n|\r|\n)(?:[ \t]*(?:\r\n|\r|\n))*$/;
const BREAK_RE = /^(?:\r\n|\r|\n)/;

const countBreaks = (text: string): number => (text.match(/\r\n|\r|\n/g) ?? []).length;

/** Attaches a forwarded ref; returns how to detach it: by the cleanup a React 19 callback ref returns, else with null. */
const attachRef = (ref: React.ForwardedRef<MarkdownInputInstance>, instance: MarkdownInputInstance): (() => void) => {
    if (typeof ref === 'function') {
        // The forwardRef typing only says void.
        const cleanup = (ref as (input: MarkdownInputInstance | null) => void | (() => void))(instance);

        return typeof cleanup === 'function' ? cleanup : () => ref(null);
    }

    if (ref) {
        ref.current = instance;
    }

    return () => {
        if (ref) {
            ref.current = null;
        }
    };
};

const readPart = (value: string, options: MarkdownSpanOptions): MarkdownTablePart => {
    const tables = findTables(value, options);

    return {lines: new Map(tables.length > 0 ? buildMarkdownEditorModel(value, options).lines.map(line => [line.start, line]) : []), tables, value};
};

/**
 * The tables of the text before and after the focused input (`head` is the whole value when none is focused), with the
 * ids of the previous value. The text before the changed range is unchanged, so a table that starts there keeps the id of
 * the table with the same start; the text after it is only moved, so a table that ends there keeps the id of the table
 * with the same end. A table of inserted text only is new.
 */
const carryIds = (previous: TableIds | null, value: string, head: MarkdownTablePart, tail: MarkdownTablePart): TableIds => {
    const {inserted, removed, start: changed} = textChange(previous?.value ?? '', value);
    const shift = inserted.length - removed;
    const taken = new Set<number>();
    let next = previous?.next ?? 0;
    const islands = [head, tail].flatMap((part, position) => {
        const offset = position === 0 ? 0 : value.length - part.value.length;

        return part.tables.map((table, index): IslandSegment => {
            const start = offset + table.start;
            const end = offset + table.end;
            const match = previous?.islands.find(old => !taken.has(old.id) && (start < changed ? old.start === start : end > changed + inserted.length && old.end + shift === end));
            const id = match?.id ?? next;

            taken.add(id);
            next = Math.max(next, id + 1);

            return {end, id, index, key: `table:${id}`, kind: 'island', offset, part, start, table};
        });
    });

    return {head, islands, next, tail, value};
};

/** Follows a change of the value the focused input did not report, such as a command or a value set by the parent. */
const followValue = (focused: FocusedProse, value: string): FocusedProse => {
    const {head, tail, value: previous} = focused;
    const growth = value.length - previous.length;
    const segmentEnd = previous.length - tail;

    if (value.length >= head + tail && value.startsWith(previous.slice(0, head)) && value.endsWith(previous.slice(segmentEnd))) {
        return {...focused, value};
    }

    if (value.startsWith(previous.slice(0, segmentEnd))) {
        return {...focused, tail: tail + growth, value};
    }

    if (value.endsWith(previous.slice(head))) {
        return {...focused, head: head + growth, value};
    }

    // Another text: the mounted input shows all of it until it loses the focus.
    return {...focused, head: 0, lead: '', tail: 0, trail: '', value};
};

/** Cuts what a change inserted to `room` characters more than it removed, as TextInput's `maxLength` does. */
const limitChange = (previous: string, next: string, room: number): string => {
    const {inserted, removed, start} = textChange(previous, next);

    return next.slice(0, start) + inserted.slice(0, Math.max(0, room + removed)) + previous.slice(start + removed);
};

/** The prose segment `[start, end)` of the value; the blank lines next to a table or another input are separators, not shown. */
const proseSegment = (value: string, start: number, end: number, key: string, focused: FocusedProse | null): ProseSegment => {
    const text = value.slice(start, end);
    const keep = focused?.key === key && text.startsWith(focused.lead) && text.length >= focused.lead.length + focused.trail.length && text.endsWith(focused.trail);
    let lead = keep ? focused.lead : '';

    if (!keep && start > 0) {
        lead = (text.trim() === '' && end < value.length ? BREAK_RE.exec(text) : LEAD_RE.exec(text))?.[0] ?? '';
    }

    const trail = keep ? focused.trail : end < value.length ? (TRAIL_RE.exec(text.slice(lead.length))?.[0] ?? '') : '';
    const innerStart = start + lead.length;

    return {end, inner: value.slice(innerStart, end - trail.length), innerStart, key, kind: 'prose', lead, start, trail};
};

/** Splits the value at its islands. The focused input keeps its range and key; text left between it and the next table is shown in an input of its own. */
const splitValue = (value: string, islands: readonly IslandSegment[], focused: FocusedProse | null): Segment[] => {
    const segments: Segment[] = [];
    const focusedEnd = focused ? value.length - focused.tail : 0;
    let pending = focused;
    let cursor = 0;
    let key = FIRST_KEY;

    const addProse = (end: number): void => {
        const besideFocused = focused !== null && (end === focused.head || cursor === focusedEnd);

        if (!besideFocused || value.slice(cursor, end).trim() !== '') {
            segments.push(proseSegment(value, cursor, end, key === focused?.key ? `${key}:before` : key, null));
        }
    };
    const addFocused = (): void => {
        if (pending) {
            addProse(pending.head);
            segments.push(proseSegment(value, pending.head, focusedEnd, pending.key, pending));
            cursor = focusedEnd;
            key = `${pending.key}:after`;
            pending = null;
        }
    };

    for (const island of islands) {
        if (island.start >= focusedEnd) {
            addFocused();
        }

        addProse(island.start);
        segments.push(island);
        cursor = island.end;
        key = `prose:${island.id}`;
    }

    addFocused();
    addProse(value.length);

    return segments;
};

/**
 * A `MarkdownInputComponent` that edits tables as grids. The value is split at
 * its tables into prose and table islands: prose is edited in
 * `MarkdownStyledTextInput` slices, tables in `MarkdownTableEditor` grids.
 * Every edit is spliced back into the whole value and selections are reported
 * in offsets of the whole value, so commands and shortcuts work unchanged.
 *
 * While a prose input is focused its text stays in it, whatever that text does
 * to the document (an open code fence, a table typed by hand), and the tables
 * outside it stay grids. The value is split anew when the input loses focus. A
 * table with the caret in it is not an island, nor is one with more than
 * `MAX_GRID_CELLS` cells. "Edit as markdown" turns an island back into source. Without islands it renders exactly one
 * `MarkdownStyledTextInput`, once a focused input between grids is left.
 *
 * `maxLength` limits the whole value. The forwarded ref points to the focused
 * input (a prose input or a cell), otherwise to the prose input with the caret.
 */
const MarkdownIslandInput: MarkdownRefComponent<MarkdownStyledTextInputProps> = React.forwardRef<MarkdownInputInstance, MarkdownStyledTextInputProps>(function MarkdownIslandInput(props, ref) {
    const {autoFocus, colorScheme, editable, formatStyles, markdownit, maxLength, onBlur, onChangeText, onContentSizeChange, onFocus, onSelectionChange, placeholder, selection, style, underline, value, ...inputProps} = props;
    const {autoCapitalize, autoCorrect, inputAccessoryViewID, keyboardAppearance, keyboardType, maxFontSizeMultiplier, onKeyPress, readOnly, returnKeyType, selectionColor, spellCheck} = inputProps;
    const context = useContext(MarkdownStyledTextContext);
    const parser = markdownit ?? context.markdownit;
    const recognizeUnderline = underline ?? context.underline;
    const options = useMemo<MarkdownSpanOptions>(() => ({markdownit: parser, underline: recognizeUnderline}), [parser, recognizeUnderline]);
    const [focusedState, setFocused] = useState<FocusedProse | null>(null);
    const focused = useMemo(() => (focusedState && focusedState.value !== value ? followValue(focusedState, value) : focusedState), [focusedState, value]);

    if (focused !== focusedState) {
        setFocused(focused);
    }

    // The text around the focused input is parsed without it, so what is typed there cannot change it.
    const headText = focused ? value.slice(0, focused.head) : value;
    const tailText = focused ? value.slice(value.length - focused.tail) : '';
    const head = useMemo(() => readPart(headText, options), [headText, options]);
    const tail = useMemo(() => readPart(tailText, options), [options, tailText]);
    const [tableIds, setTableIds] = useState<TableIds>(() => carryIds(null, value, head, tail));
    // The island whose cell the user works in stays an island although the selection lies inside it (table ids).
    const [activeTable, setActiveTable] = useState<number | null>(null);
    const [pendingCaret, setPendingCaret] = useState<number | null>(null);
    const inputs = useRef(new Map<string, MarkdownInputInstance>());
    const focusedKey = useRef<string | null>(null);
    const caretKey = useRef(FIRST_KEY);
    const pointed = useRef<MarkdownInputInstance | null>(null);
    const detachRef = useRef<(() => void) | null>(null);
    const resplit = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** Where the text typed last lies in the value it was sent in, until that is rendered: its caret arrives before. */
    const typedRange = useRef<{end: number; innerStart: number; key: string} | null>(null);
    /** The caret the parent knows, or was told since the last render. */
    const knownCaret = useRef(selection.start);
    /** The last selection event of an input, sent again when something else moves the caret. */
    const caretEvent = useRef<MarkdownSelectionChangeEvent | null>(null);
    const identity = useMemo(() => (tableIds.value !== value || tableIds.head !== head || tableIds.tail !== tail ? carryIds(tableIds, value, head, tail) : tableIds), [head, tableIds, tail, value]);

    if (identity !== tableIds) {
        setTableIds(identity);
    }

    const cancelResplit = useCallback((): void => {
        if (resplit.current !== null) {
            clearTimeout(resplit.current);
            resplit.current = null;
        }
    }, []);

    useEffect(() => cancelResplit, [cancelResplit]);

    /** Points the forwarded ref to the focused input while it is mounted, else to the prose input with the caret or the first one. */
    const repoint = useCallback((): void => {
        const target = inputs.current.get(focusedKey.current ?? '') ?? inputs.current.get(caretKey.current) ?? inputs.current.get(FIRST_KEY) ?? null;

        if (pointed.current !== target) {
            detachRef.current?.();
            pointed.current = target;
            detachRef.current = target ? attachRef(ref, target) : null;
        }
    }, [ref]);

    const registerInput = useCallback(
        (key: string, instance: MarkdownInputInstance | null): void => {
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
        (input: MarkdownInputInstance, mounted: boolean): void => {
            if (mounted) {
                inputs.current.set(CELL_KEY, input);
                focusedKey.current = CELL_KEY;
            } else if (inputs.current.get(CELL_KEY) === input) {
                inputs.current.delete(CELL_KEY);
            }

            repoint();
        },
        [repoint],
    );

    // A grid that grows above the cell limit stays one while the user works in it. The caret counts only while no input is focused: a focused prose input has it, and a cell may not have reported its own yet.
    const islands = useMemo(() => identity.islands.filter(({id, table}) => activeTable === id || table.rows.length * table.alignments.length <= MAX_GRID_CELLS).filter(island => focused !== null || activeTable !== null || selection.end <= island.start || selection.start >= island.end), [activeTable, focused, identity, selection.end, selection.start]);
    const segments = useMemo(() => splitValue(value, islands, focused), [focused, islands, value]);
    const split = islands.length > 0 || focused?.split === true;
    // Where the first prose input was mounted at first; null once it was mounted anew, as `autoFocus` would then take the focus from another field.
    const place = split ? (segments[0]!.key === FIRST_KEY ? 'split' : 'none') : 'plain';
    const [autoFocusPlace, setAutoFocusPlace] = useState<string | null>(place);

    if (autoFocusPlace !== null && autoFocusPlace !== place) {
        setAutoFocusPlace(null);
    }

    const firstAutoFocus = autoFocusPlace === null ? false : autoFocus;
    const proseKeys = segments.flatMap(segment => (segment.kind === 'prose' ? [segment.key] : [])).join(' ');
    // One ref callback per prose input: a new callback would detach and attach the input on every render.
    const proseRefs = useMemo(() => new Map(proseKeys.split(' ').map((key): [string, (instance: MarkdownInputInstance | null) => void] => [key, instance => registerInput(key, instance)])), [proseKeys, registerInput]);
    const gridEditable = editable !== false && readOnly !== true;
    const {color, fontFamily, fontSize, fontStyle, fontVariant, fontWeight, letterSpacing, lineHeight, textAlign, textAlignVertical, textTransform, writingDirection} = StyleSheet.flatten(style) ?? {};
    // The text part of the input style (the container keeps the box: border, padding, size). It is kept while its values do not change, so unchanged grids are not drawn again.
    const textStyle = useMemo<StyleProp<TextStyle>>(() => [{color, fontFamily, fontSize, fontStyle, fontVariant, fontWeight, letterSpacing, lineHeight, textAlign, textAlignVertical, textTransform, writingDirection}, styles.prose], [color, fontFamily, fontSize, fontStyle, fontVariant, fontWeight, letterSpacing, lineHeight, textAlign, textAlignVertical, textTransform, writingDirection]);
    const cellInputProps = useMemo<MarkdownTableCellInputProps>(() => ({autoCapitalize, autoCorrect, inputAccessoryViewID, keyboardAppearance, keyboardType, maxFontSizeMultiplier, returnKeyType, selectionColor, spellCheck}), [autoCapitalize, autoCorrect, inputAccessoryViewID, keyboardAppearance, keyboardType, maxFontSizeMultiplier, returnKeyType, selectionColor, spellCheck]);
    // The grids share the parsed parts instead of each parsing its text again.
    const shared = useMemo<MarkdownTableIslandContextValue>(() => ({cellInputProps, markdownit: parser, onKeyPress, parts: [head, tail], trackInput, underline: recognizeUnderline}), [cellInputProps, head, onKeyPress, parser, recognizeUnderline, tail, trackInput]);

    const findProse = (offset: number): string => segments.find(segment => segment.kind === 'prose' && offset >= segment.innerStart && offset <= segment.innerStart + segment.inner.length)?.key ?? FIRST_KEY;
    const proseWithCaret = findProse(selection.start);

    // `MarkdownEditor` focuses the ref when it switches to this input, which must not move the caret.
    useLayoutEffect(() => {
        caretKey.current = proseWithCaret;
        repoint();
    }, [proseWithCaret, repoint]);

    useLayoutEffect(() => {
        knownCaret.current = selection.start;
        typedRange.current = null;
    });

    /** Tells the parent a selection in offsets of the whole value. */
    const sendCaret = (event: Parameters<typeof toSelectionEvent>[0], next: MarkdownSelection): void => {
        const sent = toSelectionEvent(event, next);

        caretEvent.current = sent;
        knownCaret.current = next.start;
        onSelectionChange?.(sent);
    };

    /** Whether these islands are tables of the whole value: an open code fence in the focused input takes the ones after it once that input is left. */
    const areTables = (candidates: readonly IslandSegment[]): boolean => {
        const tables = candidates.length > 0 ? findTables(value, options) : [];

        return candidates.every(island => tables.some(table => table.start === island.start && table.end === island.end));
    };

    const handleProseFocus = (segment: ProseSegment, event: Parameters<NonNullable<typeof onFocus>>[0]): void => {
        cancelResplit();
        focusedKey.current = segment.key;
        repoint();
        setFocused({head: segment.start, key: segment.key, lead: segment.lead, split, tail: value.length - segment.end, trail: segment.trail, value});
        onFocus?.(event);

        const end = segment.innerStart + segment.inner.length;
        const contains = (offset: number): boolean => offset >= segment.innerStart && offset <= end;
        const caret = pendingCaret !== null && contains(pendingCaret) ? pendingCaret : contains(knownCaret.current) ? null : end;

        // The caret is where `proseSelection` put it before the focus. If the user tapped there, no input reports it.
        if (caret !== null) {
            reportSelection(event, caret, caret);
        }
    };

    const handleProseBlur = (segment: ProseSegment, event: Parameters<NonNullable<typeof onBlur>>[0]): void => {
        const release = (): void => setFocused(current => (current?.key === segment.key ? null : current));

        // Splitting anew leaves the other inputs alone if every island is still a table and no input lies directly beside another one.
        if (segments.length === islands.length * 2 + 1 && areTables(islands)) {
            release();
        } else {
            cancelResplit();
            resplit.current = setTimeout(release, RESPLIT_DELAY);
        }

        // The input the caret waits for was left; the blur of another one is the focus on its way there.
        setPendingCaret(caret => (caret !== null && caret >= segment.start && caret <= segment.end ? null : caret));
        onBlur?.(event);
    };

    /** A prose input reports its caret: the grid that had the caret stops holding it. */
    const reportSelection = (event: Parameters<typeof toSelectionEvent>[0], start: number, end: number): void => {
        setActiveTable(null);
        setPendingCaret(null);
        sendCaret(event, {end, start});
    };

    // "Edit as markdown" and Tab out of a grid move the focus into a prose input once it is mounted.
    useEffect(() => {
        const input = pendingCaret === null ? undefined : inputs.current.get(findProse(pendingCaret));

        if (pendingCaret === null || !input) {
            return;
        }

        // An input that has the focus reports neither that nor the caret it was given.
        if (hasFocus(input) && caretEvent.current) {
            reportSelection(caretEvent.current, pendingCaret, pendingCaret);
        } else {
            refocus(input);
        }
    });

    if (!split) {
        const plainSelection: MarkdownSelection = pendingCaret === null ? selection : {end: pendingCaret, start: pendingCaret};
        const plain: ProseSegment = proseSegment(value, 0, value.length, FIRST_KEY, null);

        return <MarkdownStyledTextInput {...inputProps} autoFocus={firstAutoFocus} colorScheme={colorScheme} editable={editable} formatStyles={formatStyles} markdownit={markdownit} maxLength={maxLength} onBlur={event => handleProseBlur(plain, event)} onChangeText={onChangeText} onContentSizeChange={onContentSizeChange} onFocus={event => handleProseFocus(plain, event)} onSelectionChange={event => reportSelection(event, event.nativeEvent.selection.start, event.nativeEvent.selection.end)} placeholder={placeholder} ref={proseRefs.get(FIRST_KEY)} selection={plainSelection} style={style} underline={underline} value={value} />;
    }

    const eol = /\r\n|\r|\n/.exec(value)?.[0] ?? '\n';

    /** Whether a new value keeps to `maxLength`; like TextInput, a value already over it may still shrink. */
    const fits = (next: string): boolean => maxLength === undefined || next.length <= maxLength || next.length <= value.length;

    /** Splices a prose edit into the value; a blank line keeps the text from joining a neighbouring table. */
    const changeProse = (segment: ProseSegment, typed: string): void => {
        // `maxLength` counts the whole value: the change inserts only what still fits.
        const text = maxLength === undefined ? typed : limitChange(segment.inner, typed, maxLength - value.length);
        // The header and delimiter rows of a neighbouring table show whether the text joins it.
        const headRows = (island: IslandSegment | undefined): string => (island ? value.slice(island.start, island.offset + island.table.delimiter.end) : '');
        const above = headRows(islands.find(island => island.end === segment.start));
        const below = headRows(islands.find(island => island.start === segment.end));
        const separatorLead = above === '' ? segment.lead : segment.lead + eol.repeat(Math.max(0, 2 - countBreaks(segment.lead)));
        const separatorTrail = below === '' ? segment.trail : eol.repeat(Math.max(0, 2 - countBreaks(segment.trail))) + segment.trail;
        const intact = (lead: string, trail: string): number => {
            const sample = above + lead + text + trail + below;
            const found = findTables(sample, options);

            return Number(found.some(table => table.start === 0 && table.end === above.length)) + Number(found.some(table => table.start === sample.length - below.length && table.end === sample.length));
        };
        const separate = (separatorLead !== segment.lead || separatorTrail !== segment.trail) && intact(separatorLead, separatorTrail) > intact(segment.lead, segment.trail);
        const lead = separate ? separatorLead : segment.lead;
        const trail = separate ? separatorTrail : segment.trail;
        const next = value.slice(0, segment.start) + lead + text + trail + value.slice(segment.end);

        // A rejected change (nothing fits, or the blank lines do not) is reverted by the prose input.
        if (next !== value && fits(next)) {
            typedRange.current = {end: segment.start + lead.length + text.length + trail.length, innerStart: segment.start + lead.length, key: segment.key};
            setFocused(current => (current?.key === segment.key ? {...current, lead, trail, value: next} : current));
            onChangeText(next);
        }
    };

    /** Where an offset of the value is after a grid edit: behind the table it moves with the text, in a cell it keeps its place in that cell. */
    const offsetAfterEdit = ({end, id, index, offset, part, table}: IslandSegment, text: string, at: number): number => {
        // Without outer pipes the last cell ends where the text after the table starts: the grid the user works in has the caret then.
        const row = activeTable === id ? table.rows.findIndex(entry => at >= offset + entry.start && at <= offset + entry.end) : -1;
        const column = table.rows[row]?.cells.findIndex(entry => at >= offset + entry.start && at <= offset + entry.end) ?? -1;
        const cell = table.rows[row]?.cells[column];

        if (!cell) {
            return at >= end ? at + text.length - part.value.length : at;
        }

        // Typing changes nothing before its cell, and its input reports the caret itself.
        const moved = text.startsWith(part.value.slice(0, cell.start)) ? undefined : findTables(text, options)[index]?.rows[row]?.cells[column];

        return moved ? offset + Math.min(moved.start + at - offset - cell.start, moved.end) : at;
    };

    const changeTable = (segment: IslandSegment, text: string): void => {
        const {end, id, offset, part} = segment;
        const next = value.slice(0, offset) + text + value.slice(offset + part.value.length);

        if (fits(next)) {
            setFocused(current => (current ? {...current, ...(part === head ? {head: text.length} : {tail: text.length}), value: next} : current));
            onChangeText(next);

            // No input reports that a button moved the caret; where it was may be another place now, or inside a table.
            const event = caretEvent.current;
            const caret = {end: offsetAfterEdit(segment, text, selection.end), start: offsetAfterEdit(segment, text, selection.start)};

            if (event && (caret.start !== selection.start || caret.end !== selection.end)) {
                sendCaret(event, caret);
            } else if (selection.start >= end) {
                setActiveTable(id);
            }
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

    /** The table becomes source in one input with the prose around it; the effect above focuses that input. */
    const editAsMarkdown = (position: number, caret: number): void => {
        const above = segments[position - 1];
        const below = segments[position + 1];

        if (above?.kind === 'prose' && below?.kind === 'prose') {
            // An input that had no focus yet cannot take a new text and the caret together (see `MarkdownStyledTextInput`), so a new one is mounted.
            const key = focused && (focused.key === above.key || focused.key === below.key) ? focused.key : `${above.key}:source`;

            setFocused({head: above.start, key, lead: above.lead, split, tail: value.length - below.end, trail: below.trail, value});
            setActiveTable(null);
            setPendingCaret(caret);
        }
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
                                onChangeText={text => changeTable(segment, text)}
                                onEditAsMarkdown={offset => editAsMarkdown(position, segment.offset + offset)}
                                onExit={direction => exitIsland(position, direction)}
                                onFocus={event => {
                                    cancelResplit();
                                    focusedKey.current = CELL_KEY;
                                    repoint();
                                    setFocused(null);

                                    if (focused && !areTables([segment])) {
                                        // The table becomes source, and its cell input goes: the prose input with it takes the focus.
                                        setPendingCaret(segment.start);
                                    } else {
                                        setActiveTable(segment.id);
                                    }

                                    onFocus?.(event);
                                }}
                                onSelectionChange={event => {
                                    const {end, start} = event.nativeEvent.selection;

                                    setActiveTable(segment.id);
                                    sendCaret(event, {end: segment.offset + end, start: segment.offset + start});
                                }}
                                selection={{end: selection.end - segment.offset, start: selection.start - segment.offset}}
                                style={styles.island}
                                tableIndex={segment.index}
                                textStyle={textStyle}
                                underline={underline}
                                value={segment.part.value}
                            />
                        ) : (
                            <MarkdownStyledTextInput
                                {...inputProps}
                                {...(position === 0 ? null : UNNAMED)}
                                autoFocus={segment.key === FIRST_KEY ? firstAutoFocus : false}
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
                                    const {end, innerStart} = typedRange.current?.key === segment.key ? typedRange.current : segment;
                                    const whole = (offset: number): number => Math.min(innerStart + Math.max(offset, 0), end);

                                    reportSelection(event, whole(event.nativeEvent.selection.start), whole(event.nativeEvent.selection.end));
                                }}
                                placeholder={segments.length === 1 ? placeholder : undefined}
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
