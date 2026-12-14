export type MarkdownAction =
	| 'bold'
	| 'italic'
	| 'strikethrough'
	| 'code'
	| 'codeblock'
	| 'unordered'
	| 'ordered'
	| 'tasklist'
	| 'blockquote'
	| 'table'
	| 'h1'
	| 'h2'
	| 'h3'
	| 'h4'
	| 'h5'
	| 'h6';

export type ShortcutMod = 'mod' | 'mod-shift' | 'mod-alt';

export type MarkdownShortcut = {
	action: MarkdownAction;
	label: string;
	mod: ShortcutMod;
	/** Physical key via KeyboardEvent.code (stable with Shift on PWA / layouts). */
	code: string;
	displayKeys: string[];
};

const HEADING_PREFIX: Record<string, string> = {
	h1: '# ',
	h2: '## ',
	h3: '### ',
	h4: '#### ',
	h5: '##### ',
	h6: '###### '
};

export const MARKDOWN_SHORTCUTS: MarkdownShortcut[] = [
	{ action: 'bold', label: 'Negrito', mod: 'mod', code: 'KeyB', displayKeys: ['Mod', 'B'] },
	{ action: 'italic', label: 'Itálico', mod: 'mod', code: 'KeyI', displayKeys: ['Mod', 'I'] },
	{
		action: 'strikethrough',
		label: 'Riscado',
		mod: 'mod-shift',
		code: 'KeyX',
		displayKeys: ['Mod', 'Shift', 'X']
	},
	{ action: 'code', label: 'Código inline', mod: 'mod', code: 'KeyE', displayKeys: ['Mod', 'E'] },
	{
		action: 'codeblock',
		label: 'Bloco de código',
		mod: 'mod-shift',
		code: 'KeyC',
		displayKeys: ['Mod', 'Shift', 'C']
	},
	{
		action: 'unordered',
		label: 'Lista não ordenada',
		mod: 'mod-shift',
		code: 'Digit8',
		displayKeys: ['Mod', 'Shift', '8']
	},
	{
		action: 'ordered',
		label: 'Lista ordenada',
		mod: 'mod-shift',
		code: 'Digit7',
		displayKeys: ['Mod', 'Shift', '7']
	},
	{
		action: 'tasklist',
		label: 'Lista de tarefas',
		mod: 'mod-shift',
		code: 'Digit9',
		displayKeys: ['Mod', 'Shift', '9']
	},
	{
		action: 'blockquote',
		label: 'Citação / herança',
		mod: 'mod-shift',
		code: 'Period',
		displayKeys: ['Mod', 'Shift', '.']
	},
	{
		action: 'table',
		label: 'Tabela',
		mod: 'mod-shift',
		code: 'KeyT',
		displayKeys: ['Mod', 'Shift', 'T']
	},
	{ action: 'h1', label: 'Título H1', mod: 'mod-alt', code: 'Digit1', displayKeys: ['Mod', 'Alt', '1'] },
	{ action: 'h2', label: 'Título H2', mod: 'mod-alt', code: 'Digit2', displayKeys: ['Mod', 'Alt', '2'] },
	{ action: 'h3', label: 'Título H3', mod: 'mod-alt', code: 'Digit3', displayKeys: ['Mod', 'Alt', '3'] },
	{ action: 'h4', label: 'Título H4', mod: 'mod-alt', code: 'Digit4', displayKeys: ['Mod', 'Alt', '4'] },
	{ action: 'h5', label: 'Título H5', mod: 'mod-alt', code: 'Digit5', displayKeys: ['Mod', 'Alt', '5'] },
	{ action: 'h6', label: 'Título H6', mod: 'mod-alt', code: 'Digit6', displayKeys: ['Mod', 'Alt', '6'] }
];

const TABLE_SNIPPET = `| Coluna 1 | Coluna 2 | Coluna 3 |
| -------- | -------- | -------- |
| Célula   | Célula   | Célula   |
`;

function insertBlock(
	value: string,
	start: number,
	end: number,
	block: string,
	selectText?: string
) {
	const before = value.slice(0, start);
	const after = value.slice(end);
	const lead =
		before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
	const trail = after.length === 0 || after.startsWith('\n') ? '' : '\n';
	const chunk = `${lead}${block}${trail}`;
	const next = before + chunk + after;
	const needle = selectText ?? 'Célula';
	const at = chunk.indexOf(needle);
	const cursorStart = before.length + (at >= 0 ? at : lead.length);
	const cursorEnd = at >= 0 ? cursorStart + needle.length : cursorStart;
	return { next, cursorStart, cursorEnd };
}

function wrapCodeBlock(value: string, start: number, end: number) {
	const selected = value.slice(start, end);
	const content = selected || 'código';
	const block = `\`\`\`ts\n${content}\n\`\`\``;
	return insertBlock(value, start, end, block, content === 'código' ? 'código' : content);
}

export function isApplePlatform(): boolean {
	if (typeof navigator === 'undefined') return false;
	return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export function formatShortcutKey(key: string): string {
	if (key === 'Mod') return isApplePlatform() ? '⌘' : 'Ctrl';
	if (key === 'Shift') return isApplePlatform() ? '⇧' : 'Shift';
	if (key === 'Alt') return isApplePlatform() ? '⌥' : 'Alt';
	return key;
}

function wrapInline(
	value: string,
	start: number,
	end: number,
	before: string,
	after: string,
	placeholder: string
) {
	const selected = value.slice(start, end);
	const content = selected || placeholder;
	const next = value.slice(0, start) + before + content + after + value.slice(end);
	const cursorStart = start + before.length;
	const cursorEnd = cursorStart + content.length;
	return { next, cursorStart, cursorEnd };
}

function toggleLinePrefix(
	value: string,
	start: number,
	end: number,
	prefix: string,
	ordered = false
) {
	const lineStart = value.lastIndexOf('\n', start - 1) + 1;
	const lineEndIdx = value.indexOf('\n', end);
	const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
	const block = value.slice(lineStart, lineEnd);
	const lines = block.split('\n');

	const headingRe = /^#{1,6}\s+/;
	const quoteRe = /^>\s?/;
	const taskRe = /^[-*+]\s+\[[ xX]\]\s+/;
	const unorderedRe = /^[-*+]\s+/;
	const orderedRe = /^\d+\.\s+/;

	const stripKnown = (line: string) =>
		line
			.replace(taskRe, '')
			.replace(headingRe, '')
			.replace(quoteRe, '')
			.replace(orderedRe, '')
			.replace(unorderedRe, '');

	const allHavePrefix = lines.every((line) => {
		if (ordered) return orderedRe.test(line);
		if (prefix === '> ') return quoteRe.test(line);
		if (prefix.startsWith('#')) return line.startsWith(prefix);
		return unorderedRe.test(line) || taskRe.test(line);
	});

	const nextLines = lines.map((line, index) => {
		const bare = stripKnown(line);
		if (allHavePrefix) return bare;
		if (ordered) return `${index + 1}. ${bare}`;
		return `${prefix}${bare}`;
	});

	const joined = nextLines.join('\n');
	const next = value.slice(0, lineStart) + joined + value.slice(lineEnd);
	return {
		next,
		cursorStart: lineStart,
		cursorEnd: lineStart + joined.length
	};
}

function toggleTaskListPrefix(value: string, start: number, end: number) {
	const lineStart = value.lastIndexOf('\n', start - 1) + 1;
	const lineEndIdx = value.indexOf('\n', end);
	const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
	const block = value.slice(lineStart, lineEnd);
	const lines = block.split('\n');

	const headingRe = /^#{1,6}\s+/;
	const quoteRe = /^>\s?/;
	const taskRe = /^[-*+]\s+\[[ xX]\]\s+/;
	const unorderedRe = /^[-*+]\s+/;
	const orderedRe = /^\d+\.\s+/;

	const stripKnown = (line: string) =>
		line
			.replace(taskRe, '')
			.replace(headingRe, '')
			.replace(quoteRe, '')
			.replace(orderedRe, '')
			.replace(unorderedRe, '');

	const allTasks = lines.every((line) => taskRe.test(line));

	const nextLines = lines.map((line) => {
		const bare = stripKnown(line);
		if (allTasks) return bare;
		return `- [ ] ${bare}`;
	});

	const joined = nextLines.join('\n');
	const next = value.slice(0, lineStart) + joined + value.slice(lineEnd);
	return {
		next,
		cursorStart: lineStart,
		cursorEnd: lineStart + joined.length
	};
}

/** Flip the Nth GFM task checkbox (`- [ ]` / `- [x]`) in a markdown source. */
export function toggleMarkdownTaskAt(source: string, index: number): string | null {
	const re = /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\]/gm;
	let i = 0;
	let found = false;
	const next = source.replace(re, (match, prefix: string, mark: string) => {
		if (i++ !== index) return match;
		found = true;
		const checked = mark.toLowerCase() === 'x';
		return `${prefix}[${checked ? ' ' : 'x'}]`;
	});
	return found ? next : null;
}

export function applyMarkdownAction(
	value: string,
	start: number,
	end: number,
	action: MarkdownAction
): { next: string; cursorStart: number; cursorEnd: number } {
	switch (action) {
		case 'bold':
			return wrapInline(value, start, end, '**', '**', 'negrito');
		case 'italic':
			return wrapInline(value, start, end, '*', '*', 'itálico');
		case 'strikethrough':
			return wrapInline(value, start, end, '~~', '~~', 'riscado');
		case 'code':
			return wrapInline(value, start, end, '`', '`', 'código');
		case 'codeblock':
			return wrapCodeBlock(value, start, end);
		case 'unordered':
			return toggleLinePrefix(value, start, end, '- ');
		case 'ordered':
			return toggleLinePrefix(value, start, end, '1. ', true);
		case 'tasklist':
			return toggleTaskListPrefix(value, start, end);
		case 'blockquote':
			return toggleLinePrefix(value, start, end, '> ');
		case 'table':
			return insertBlock(value, start, end, TABLE_SNIPPET);
		case 'h1':
		case 'h2':
		case 'h3':
		case 'h4':
		case 'h5':
		case 'h6':
			return toggleLinePrefix(value, start, end, HEADING_PREFIX[action]);
	}
}

export function matchMarkdownShortcut(event: KeyboardEvent): MarkdownAction | null {
	// Use `code` (physical key). With Shift, `key` becomes `*`, `&`, `(` — breaks
	// list shortcuts especially in installed PWAs / non-US layouts.
	const code = event.code;
	const mod = isApplePlatform() ? event.metaKey : event.ctrlKey;
	if (!mod) return null;

	for (const shortcut of MARKDOWN_SHORTCUTS) {
		if (shortcut.code !== code) continue;

		if (shortcut.mod === 'mod' && !event.shiftKey && !event.altKey) return shortcut.action;
		if (shortcut.mod === 'mod-shift' && event.shiftKey && !event.altKey) return shortcut.action;
		if (shortcut.mod === 'mod-alt' && event.altKey && !event.shiftKey) return shortcut.action;
	}

	return null;
}

/** Attach on the textarea `onkeydown` — more reliable than addEventListener in effects (PWA). */
export function handleMarkdownTextareaKeydown(
	event: KeyboardEvent,
	value: string,
	setValue: (next: string) => void
) {
	const action = matchMarkdownShortcut(event);
	if (!action) return;

	event.preventDefault();
	event.stopPropagation();

	const el = event.currentTarget;
	if (!(el instanceof HTMLTextAreaElement)) return;

	const { next, cursorStart, cursorEnd } = applyMarkdownAction(
		value,
		el.selectionStart,
		el.selectionEnd,
		action
	);
	setValue(next);
	queueMicrotask(() => {
		el.focus();
		el.setSelectionRange(cursorStart, cursorEnd);
	});
}
