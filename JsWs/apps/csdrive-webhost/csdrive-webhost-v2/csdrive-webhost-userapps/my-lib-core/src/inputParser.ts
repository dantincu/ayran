export type ArgTypeCore = string | number | boolean | null | undefined;

export interface ArgObj {
    [key: string]: ArgType;
}

/** A parsed argument: a plain value, an object, or an array of any of these (nested to any depth, mixed). */
export type ArgType = ArgTypeCore | ArgType[] | ArgObj;

/** What `parseInput` returns: the positional arguments in order, and the named ones (every `!{...}` merged). */
export interface ParsedInput {
    args: ArgType[];
    named: ArgObj;
}

/** Thrown by `parseInput` for input it can't make sense of; says where (0-based `index`, 1-based `line`/`column`). */
export class InputParseError extends Error {
    readonly index: number;
    readonly line: number;
    readonly column: number;

    constructor(message: string, index: number, line: number, column: number) {
        super(`${message} (line ${line}, column ${column})`);
        this.name = 'InputParseError';
        this.index = index;
        this.line = line;
        this.column = column;
    }
}

const KEYWORDS = new Map<string, ArgTypeCore>([
    ['true', true],
    ['false', false],
    ['null', null],
    ['undefined', undefined],
]);

/** U+2028 and U+2029: JavaScript counts them as line breaks, so a backslash before one continues a string too.
 * Built from their code points so the source holds no invisible characters (or escapes a tool could mangle). */
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

const JSON_NUMBER =/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/** Sets a member as an own property even when its name is `__proto__` (a plain assignment would change the prototype). */
const setMember = (obj: ArgObj, key: string, value: ArgType) => {
    Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
};

const isObj = (value: ArgType): value is ArgObj => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Merges `source` into `target`, at every level: where both hold an object under the same name, the two are merged;
 * anything else (a value, an array, `undefined`, an object over a value or the reverse) replaces what was there. */
const mergeDeep = (target: ArgObj, source: ArgObj) => {
    for (const key of Object.keys(source)) {
        const existing = Object.prototype.hasOwnProperty.call(target, key) ? target[key] : undefined;
        const incoming = source[key];
        if (isObj(existing) && isObj(incoming)) {
            mergeDeep(existing, incoming);
        } else {
            setMember(target, key, incoming);
        }
    }
};

/**
 * Parses a command line into positional and named arguments. The syntax is a blend of a shell command line and
 * a relaxed ("pseudo") JSON:
 *
 * **Command-line arguments.** Arguments are separated by whitespace and are always strings (`true`, `42` stay
 * text here).
 *
 * **Backslashes.** Outside quotes and comments, a backslash makes the special character after it literal; the
 * special characters are whitespace and `\ ' " ` { } [ ] , : ! /`. So `a\ b` is one argument, `a b`; `\\` is one
 * backslash; `\{` is a brace that starts nothing. Before any other character (or at the very end) a backslash is
 * just a backslash, so `C:\Users\me` stays as it is. Inside quotes, JavaScript's escapes apply instead (below);
 * inside comments a backslash escapes nothing.
 *
 * **Quoted strings.** `'...'` and `"..."` are JavaScript strings on one line, with JavaScript's escapes
 * (`\n`, `\t`, `\'`, `\\`, `\x41`, `\u` and 4 hex digits, `\u{1F600}`; a backslash before any other character is dropped).
 * `` `...` `` is the same but may span lines; `${...}` in it is plain text, never interpolated.
 * Free text and quoted strings written next to each other make one string: `ab"c d"e` is `ab` + `c d` + `e`,
 * i.e. `abc de`.
 *
 * **Pseudo-JSON.** `{...}` is merged into the named arguments, deeply: where two of them both have an object
 * under the same name, those objects are merged too, at every level; anything else (a value, an array — arrays
 * are replaced, never joined — or an object meeting a non-object) is replaced by the later one, so
 * `{a: {x: 1, y: 1}} {a: {y: 2}}` gives `{a: {x: 1, y: 2}}`;
 * `!{...}` is an object added to the positional arguments instead, and `![...]` an array (its elements as in an
 * array inside an object, below; a plain `[` with no `!` before it is ordinary text). A `{`, `!{` or `![` also
 * ends the argument before it, and the text after its `}` or `]` starts a new one: `a!{x: 1}b![2]` is four
 * positional arguments. An empty `!{}` or `![]` (comments allowed inside) is `undefined` as a positional
 * argument; an empty `{}` changes nothing. Inside:
 * - members are `name: value`, separated by commas (extra commas are ignored);
 * - a name or a value can be free text, quoted strings, or both intertwined, as above; free text here may contain
 *   spaces (`{title: Hello world}`), and the whitespace around a name or a value is dropped;
 * - a value written only as free text is checked for `true`, `false`, `null`, `undefined` and JSON numbers first
 *   (`{n: 42, ok: true}` gives a number and a boolean; quote them to get strings: `{n: "42"}`);
 * - a value can also be a nested `{...}` (an empty one stays `{}`) or an array `[...]` of values (`[a,,b]` has
 *   `undefined` in the middle; a trailing comma is ignored);
 * - `name:` with nothing after it gives `undefined`;
 * - `// ...` and `/* ... *\/` are comments, where they start a name or a value or follow whitespace; written
 *   right after free text they are part of it, so `{url: https://x.com}` keeps its `//`;
 * - to put `,` `{` `}` `[` `]` in free text, escape it or quote the text; `:` too in a name, but a value may
 *   contain `:` as it is (so a missing comma is not caught: `{a: 1 b: 2}` is `{a: "1 b: 2"}`); `\/` starts a
 *   value with `//` that isn't a comment.
 *
 * Example: `copy "my file.txt" !{n: 3, tags: [a, b]} {force: true}` gives
 * `{ args: ['copy', 'my file.txt', { n: 3, tags: ['a', 'b'] }], named: { force: true } }`.
 *
 * @throws InputParseError for an unterminated string, comment, `{` or `[`, a `}` with no `{` to close, a member
 * without `:`, or anything else unexpected.
 */
export const parseInput = (input: string): ParsedInput => {
    const len = input.length;
    let pos = 0;

    const fail = (message: string, at = pos): never => {
        let line = 1, column = 1;
        for (let i = 0; i < at && i < len; i++) {
            if (input[i] === '\n') {
                line++;
                column = 1;
            } else {
                column++;
            }
        }
        throw new InputParseError(message, at, line, column);
    };

    const isWhitespace = (ch: string) => /\s/.test(ch);
    const isQuote = (ch: string) => ch === '"' || ch === "'" || ch === '`';
    const isSpecial = (ch: string | undefined) => ch !== undefined && (isWhitespace(ch) || "\\'\"`{}[],:!/".includes(ch));

    /** At a backslash outside quotes and comments: a special character after it is taken literally, and the
     * backslash is dropped; before anything else (or at the end) the backslash is kept as it is. */
    const readBackslash = (): string => {
        pos++;
        if (isSpecial(input[pos])) {
            return input[pos++];
        }
        return '\\';
    };

    // ---- Quoted strings ----

    const readHex = (digits: number, escapeAt: number): string => {
        const hex = input.slice(pos, pos + digits);
        if (hex.length !== digits || !/^[0-9a-fA-F]+$/.test(hex)) {
            fail('Invalid escape sequence', escapeAt);
        }
        pos += digits;
        return String.fromCharCode(parseInt(hex, 16));
    };

    /** At the character after a backslash inside a quoted string; returns what the escape stands for. */
    const readEscape = (): string => {
        const escapeAt = pos - 1;
        const ch = input[pos++];

        switch (ch) {
            case 'n': return '\n';
            case 'r': return '\r';
            case 't': return '\t';
            case 'b': return '\b';
            case 'f': return '\f';
            case 'v': return '\v';
            case '0': return '\0';
            case 'x': return readHex(2, escapeAt);
            case 'u': {
                if (input[pos] !== '{') {
                    return readHex(4, escapeAt);
                }
                const end = input.indexOf('}', pos);
                const hex = end < 0 ? '' : input.slice(pos + 1, end);
                const code = /^[0-9a-fA-F]{1,6}$/.test(hex) ? parseInt(hex, 16) : -1;
                if (code < 0 || code > 0x10ffff) {
                    fail('Invalid escape sequence', escapeAt);
                }
                pos = end + 1;
                return String.fromCodePoint(code);
            }
            // A backslash before a line break continues the string on the next line.
            case '\r':
                if (input[pos] === '\n') {
                    pos++;
                }
                return '';
            case '\n':
            case LINE_SEPARATOR:
            case PARAGRAPH_SEPARATOR:
                return '';
            default:
                return ch;
        }
    };

    /** At an opening quote; returns the string's value. */
    const readQuoted = (): string => {
        const quote = input[pos];
        const start = pos++;
        let out = '';

        while (true) {
            if (pos >= len) {
                fail(quote === '`' ? 'Unterminated multiline string' : 'Unterminated string', start);
            }
            const ch = input[pos];

            if (ch === quote) {
                pos++;
                return out;
            }
            if (ch === '\\') {
                pos++;
                if (pos < len) {
                    out += readEscape();
                }
                continue;
            }
            if (ch === '\n' || ch === '\r') {
                if (quote !== '`') {
                    fail(`A line break inside a ${quote}-quoted string: use a \`...\` string, or \\n`);
                }
                // Line breaks in a multiline string are always \n, as in JavaScript.
                pos += ch === '\r' && input[pos + 1] === '\n' ? 2 : 1;
                out += '\n';
                continue;
            }
            out += ch;
            pos++;
        }
    };

    // ---- Command-line arguments ----

    const readCommandLineArg = (): string => {
        let out = '';

        while (pos < len) {
            const ch = input[pos];

            if (isWhitespace(ch) || ch === '{' || (ch === '!' && (input[pos + 1] === '{' || input[pos + 1] === '['))) {
                break;
            }
            if (ch === '}') {
                fail("A '}' with no '{' to close: put a backslash before it, or quote it, to make it text");
            }
            if (isQuote(ch)) {
                out += readQuoted();
                continue;
            }
            if (ch === '\\') {
                out += readBackslash();
                continue;
            }
            out += ch;
            pos++;
        }

        return out;
    };

    // ---- Pseudo-JSON ----

    const atCommentStart = () => input[pos] === '/' && (input[pos + 1] === '/' || input[pos + 1] === '*');

    const skipComment = () => {
        const start = pos;
        if (input[pos + 1] === '/') {
            while (pos < len && input[pos] !== '\n') {
                pos++;
            }
        } else {
            const end = input.indexOf('*/', pos + 2);
            if (end < 0) {
                fail('Unterminated comment', start);
            }
            pos = end + 2;
        }
    };

    /** Skips whitespace and comments. */
    const skipBlank = () => {
        while (pos < len) {
            if (isWhitespace(input[pos])) {
                pos++;
            } else if (atCommentStart()) {
                skipComment();
            } else {
                break;
            }
        }
    };

    /** Reads free text and quoted strings, intertwined, up to one of `stops` (not consumed). The whitespace around it
     * is dropped. Returns `null` when there is nothing; `quoted` says whether any part was a quoted string. */
    const readText = (stops: string): { text: string; quoted: boolean } | null => {
        let out = '';
        let pendingWhitespace = '';
        let any = false;
        let quoted = false;

        while (pos < len) {
            const ch = input[pos];

            if (stops.includes(ch)) {
                break;
            }
            if (isWhitespace(ch)) {
                pendingWhitespace += ch;
                pos++;
                continue;
            }
            // A comment can start the text or follow whitespace; right after free text, `//` and `/*` are text.
            if (atCommentStart() && (!any || pendingWhitespace !== '')) {
                skipComment();
                continue;
            }
            if (ch === '{' || ch === '[') {
                fail(`Unexpected '${ch}' inside text: put a backslash before it, or quote the text`);
            }
            if (any) {
                out += pendingWhitespace;
            }
            pendingWhitespace = '';
            any = true;

            if (isQuote(ch)) {
                out += readQuoted();
                quoted = true;
            } else if (ch === '\\') {
                out += readBackslash();
            } else {
                out += ch;
                pos++;
            }
        }

        return any ? { text: out, quoted } : null;
    };

    /** Reads a value up to one of `stops`; `present` is false when there was nothing there at all. */
    const readValue = (stops: string): { value: ArgType; present: boolean } => {
        skipBlank();

        if (input[pos] === '{') {
            return { value: readObject().obj, present: true };
        }
        if (input[pos] === '[') {
            return { value: readArray(), present: true };
        }

        const text = readText(stops);
        if (!text) {
            return { value: undefined, present: false };
        }
        if (text.quoted) {
            return { value: text.text, present: true };
        }
        if (KEYWORDS.has(text.text)) {
            return { value: KEYWORDS.get(text.text), present: true };
        }
        if (JSON_NUMBER.test(text.text)) {
            return { value: Number(text.text), present: true };
        }
        return { value: text.text, present: true };
    };

    /** At a `{`; reads up to its `}`. `empty` says whether it had no members. */
    const readObject = (): { obj: ArgObj; empty: boolean } => {
        const start = pos++;
        const obj: ArgObj = {};
        let empty = true;

        while (true) {
            skipBlank();
            if (pos >= len) {
                fail("Unterminated '{'", start);
            }
            const ch = input[pos];

            if (ch === '}') {
                pos++;
                return { obj, empty };
            }
            if (ch === ',') {
                pos++;
                continue;
            }

            const keyAt = pos;
            const key = readText(':,{}[]');
            if (!key) {
                fail(`Expected a member name, found '${ch}'`, keyAt);
            }
            if (input[pos] !== ':') {
                fail(`Expected ':' after the member name "${key!.text}"`);
            }
            pos++;

            const { value } = readValue(',}]');
            setMember(obj, key!.text, value);
            empty = false;

            skipBlank();
            if (pos >= len) {
                fail("Unterminated '{'", start);
            }
            if (input[pos] === ',') {
                pos++;
            } else if (input[pos] !== '}') {
                fail(`Expected ',' or '}', found '${input[pos]}'`);
            }
        }
    };

    /** At a `[`; reads up to its `]`. */
    const readArray = (): ArgType[] => {
        const start = pos++;
        const arr: ArgType[] = [];

        while (true) {
            skipBlank();
            if (pos >= len) {
                fail("Unterminated '['", start);
            }
            if (input[pos] === ']') {
                pos++;
                return arr;
            }

            const { value, present } = readValue(',}]');
            skipBlank();
            if (pos >= len) {
                fail("Unterminated '['", start);
            }

            if (input[pos] === ',') {
                arr.push(value); // an empty slot is undefined
                pos++;
            } else if (input[pos] === ']') {
                if (present) {
                    arr.push(value); // `[a,]`: nothing after the last comma adds nothing
                }
                pos++;
                return arr;
            } else {
                fail(`Expected ',' or ']', found '${input[pos]}'`);
            }
        }
    };

    // ---- The whole line ----

    const args: ArgType[] = [];
    const named: ArgObj = {};

    while (true) {
        while (pos < len && isWhitespace(input[pos])) {
            pos++;
        }
        if (pos >= len) {
            break;
        }

        if (input[pos] === '!' && input[pos + 1] === '{') {
            pos++;
            const { obj, empty } = readObject();
            args.push(empty ? undefined : obj);
        } else if (input[pos] === '!' && input[pos + 1] === '[') {
            pos++;
            const arr = readArray();
            args.push(arr.length === 0 ? undefined : arr);
        } else if (input[pos] === '{') {
            mergeDeep(named, readObject().obj);
        } else {
            args.push(readCommandLineArg());
        }
    }

    return { args, named };
};
