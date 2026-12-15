import {Platform, StyleSheet} from 'react-native';
import type {TextStyle} from 'react-native';

import type {MarkdownStyleKey} from '../utils/markdownSpans';

const MONOSPACE = Platform.select({android: 'monospace', default: 'Menlo', ios: 'Menlo'});

type Palette = Record<MarkdownStyleKey, TextStyle> & {base: TextStyle};

const shared = {bold: {fontWeight: '700'}, heading1: {fontSize: 26, fontWeight: '700', lineHeight: 32}, heading2: {fontSize: 22, fontWeight: '700', lineHeight: 28}, heading3: {fontSize: 19, fontWeight: '700', lineHeight: 25}, heading4: {fontSize: 17, fontWeight: '700'}, heading5: {fontSize: 16, fontWeight: '700'}, heading6: {fontSize: 15, fontWeight: '700'}, italic: {fontStyle: 'italic'}, strikethrough: {textDecorationLine: 'line-through'}, 'table-header': {fontWeight: '700'}, underline: {textDecorationLine: 'underline'}} satisfies Partial<Record<MarkdownStyleKey, TextStyle>>;

export const lightPalette: Palette = StyleSheet.create({...shared, base: {color: '#1F2933'}, blockquote: {color: '#52606D'}, 'code-block': {backgroundColor: '#EFF4F8', fontFamily: MONOSPACE}, image: {color: '#1D6FD6', fontStyle: 'italic'}, 'inline-code': {backgroundColor: '#EFF4F8', fontFamily: MONOSPACE}, link: {color: '#1D6FD6', textDecorationLine: 'underline'}, 'list-marker': {color: '#0A66C2', fontWeight: '700'}, syntax: {color: '#9AA5B1'}, table: {fontFamily: MONOSPACE}});

export const darkPalette: Palette = StyleSheet.create({...shared, base: {color: '#E4E7EB'}, blockquote: {color: '#B8C2CC'}, 'code-block': {backgroundColor: '#2A2F36', fontFamily: MONOSPACE}, image: {color: '#6CB4FF', fontStyle: 'italic'}, 'inline-code': {backgroundColor: '#2A2F36', fontFamily: MONOSPACE}, link: {color: '#6CB4FF', textDecorationLine: 'underline'}, 'list-marker': {color: '#6CB4FF', fontWeight: '700'}, syntax: {color: '#6B7785'}, table: {fontFamily: MONOSPACE}});

export const decorations = StyleSheet.create({underlineStrikethrough: {textDecorationLine: 'underline line-through'}});
