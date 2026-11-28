"""A small configurable tokenizer for the languages Controller2API reads. It never runs anything: it only splits
the text into identifiers, numbers, strings and punctuation, skipping comments, so the parsers can look for
declarations (web: core/code/lexer.ts)."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass


@dataclass(slots=True)
class Token:
    kind: str  # ident, number, string, punct, regex
    # For strings, the content without quotes (escapes resolved); otherwise the text as written
    value: str
    start: int
    end: int
    line: int
    column: int
    # First token of its line
    line_start: bool
    # Comment right before the token, without the comment markers
    doc: str | None = None
    # The same comment with its markers and tags
    doc_raw: str | None = None


@dataclass(frozen=True, slots=True)
class StringRule:
    open: str
    close: str
    escapes: bool
    multiline: bool


@dataclass(frozen=True, slots=True)
class LexerConfig:
    line_comments: tuple[str, ...]
    block_comments: tuple[tuple[str, str], ...]
    strings: tuple[StringRule, ...]
    nested_comments: bool = False
    string_prefixes: re.Pattern[str] | None = None
    identifier_chars: str = ""
    raw_hash_strings: bool = False
    hash_attributes: bool = False
    regex_literals: bool = False


class LexError(Exception):
    def __init__(self, code: str, index: int) -> None:
        super().__init__(code)
        self.code = code
        self.index = index


# Punctuation read as one token: arrows, scopes, nullable markers, spreads
MULTI_PUNCT = ("...", "?.", "??", "::", "->", "=>", "?:", "!!", "==", "!=", "<=", ">=", "&&", "||", "#[")

C_STRINGS = (StringRule('"', '"', True, False), StringRule("'", "'", True, False))

C_LIKE = LexerConfig(line_comments=("//",), block_comments=(("/*", "*/"),), strings=C_STRINGS)


def _is_ident_start(char: str, extra: str) -> bool:
    return char == "_" or unicodedata.category(char).startswith("L") or char in extra


def _is_ident_part(char: str, extra: str) -> bool:
    category = unicodedata.category(char)
    return char == "_" or category.startswith("L") or category.startswith("N") or char in extra


_DOC_MARKERS = re.compile(r'^\s*(/\*\*?|\*/|\*|///?|#+|""")\s?')
_XML_DOC = re.compile(r"</?(summary|remarks|value|returns|para|c|code|see|seealso|param|example)\b[^>]*>")


def _clean_doc(raw: str) -> str:
    lines = []
    for line in raw.split("\n"):
        line = re.sub(r"\*/\s*$", "", _DOC_MARKERS.sub("", line, count=1)).strip()
        if line != "" and not line.startswith("@"):
            lines.append(line)
    return _XML_DOC.sub("", " ".join(lines)).strip()


_NUMBER = re.compile(
    r"^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|[0-9][0-9_]*(\.[0-9_]+)?([eE][+-]?[0-9]+)?|\.[0-9]+([eE][+-]?[0-9]+)?)"
    r"[a-zA-Z]*"
)

# Keywords after which a value starts, so a `/` there opens a regular expression
_VALUE_KEYWORDS = {
    "return",
    "typeof",
    "case",
    "do",
    "else",
    "in",
    "of",
    "new",
    "delete",
    "void",
    "throw",
    "yield",
    "await",
}


def _starts_value(previous: Token | None) -> bool:
    if previous is None:
        return True
    if previous.kind == "ident":
        return previous.value in _VALUE_KEYWORDS
    if previous.kind != "punct":
        return False
    return previous.value not in (")", "]", "}")


def _regex_end(text: str, start: int) -> int:
    in_class = False
    index = start + 1
    while index < len(text):
        char = text[index]
        if char == "\\":
            index += 1
        elif char == "\n":
            return 0
        elif char == "[":
            in_class = True
        elif char == "]":
            in_class = False
        elif char == "/" and not in_class:
            end = index + 1
            while end < len(text) and "a" <= text[end] <= "z":
                end += 1
            return end
        index += 1
    return 0


_WHITESPACE = {"\n", " ", "\t", "\r", "\f", "﻿"}


def tokenize(text: str, config: LexerConfig) -> list[Token]:
    tokens: list[Token] = []
    extra = config.identifier_chars
    state = {"index": 0, "line": 1, "line_start_index": 0, "at_line_start": True, "pending": None}

    def advance_to(target: int) -> None:
        index = state["index"]
        while index < target:
            if text[index] == "\n":
                state["line"] += 1
                state["line_start_index"] = index + 1
                state["at_line_start"] = True
            index += 1
        state["index"] = index

    def push(kind: str, value: str, start: int, end: int) -> None:
        token = Token(
            kind, value, start, end, state["line"], start - state["line_start_index"] + 1, state["at_line_start"]
        )
        pending = state["pending"]
        # Documentation only counts when the comment ends on the line right before (or the same line)
        if pending and pending["end_line"] >= state["line"] - 1:
            if pending["text"]:
                token.doc = pending["text"]
            token.doc_raw = pending["raw"]
        state["pending"] = None
        tokens.append(token)
        state["at_line_start"] = False

    def read_string(rule: StringRule, start: int, content_start: int) -> None:
        cursor = content_start
        value = []
        while True:
            if cursor >= len(text):
                raise LexError("unterminatedString", start)
            if text.startswith(rule.close, cursor):
                break
            char = text[cursor]
            if char == "\n" and not rule.multiline:
                raise LexError("unterminatedString", start)
            if char == "\\" and rule.escapes and cursor + 1 < len(text):
                following = text[cursor + 1]
                value.append("\n" if following == "n" else "\t" if following == "t" else following)
                cursor += 2
                continue
            value.append(char)
            cursor += 1
        end = cursor + len(rule.close)
        push("string", "".join(value), start, end)
        advance_to(end)

    while state["index"] < len(text):
        index = state["index"]
        char = text[index]
        if char in _WHITESPACE:
            advance_to(index + 1)
            continue

        following = text[index + 1] if index + 1 < len(text) else ""
        if (
            config.regex_literals
            and char == "/"
            and following not in ("/", "*")
            and _starts_value(tokens[-1] if tokens else None)
        ):
            end = _regex_end(text, index)
            if end > 0:
                push("regex", text[index:end], index, end)
                advance_to(end)
                continue

        line_comment = next(
            (
                marker
                for marker in config.line_comments
                if text.startswith(marker, index)
                and not (config.hash_attributes and marker == "#" and following == "[")
            ),
            None,
        )
        if line_comment:
            end = text.find("\n", index)
            stop = len(text) if end == -1 else end
            comment_line = state["line"]
            raw = text[index:stop]
            content = _clean_doc(raw)
            pending = state["pending"]
            if pending and pending["end_line"] == comment_line - 1:
                state["pending"] = {
                    "text": f"{pending['text']} {content}".strip(),
                    "raw": f"{pending['raw']}\n{raw}",
                    "end_line": comment_line,
                }
            else:
                state["pending"] = {"text": content, "raw": raw, "end_line": comment_line}
            advance_to(stop)
            continue

        block = next((pair for pair in config.block_comments if text.startswith(pair[0], index)), None)
        if block:
            open_, close = block
            depth = 1
            cursor = index + len(open_)
            while depth > 0:
                if cursor >= len(text):
                    raise LexError("unterminatedComment", index)
                if config.nested_comments and text.startswith(open_, cursor):
                    depth += 1
                    cursor += len(open_)
                elif text.startswith(close, cursor):
                    depth -= 1
                    cursor += len(close)
                else:
                    cursor += 1
            raw = text[index:cursor]
            advance_to(cursor)
            state["pending"] = {"text": _clean_doc(raw), "raw": raw, "end_line": state["line"]}
            continue

        if config.raw_hash_strings and char == "r" and re.match(r'^r#*"', text[index : index + 10]):
            hashes = re.match(r'^r(#*)"', text[index:]).group(1)
            read_string(StringRule(f'r{hashes}"', f'"{hashes}', False, True), index, index + len(hashes) + 2)
            continue

        # String prefixes (r, b, f, @, $): only when a quote follows right away
        prefix_length = 0
        if config.string_prefixes is not None:
            match = config.string_prefixes.match(text[index : index + 4])
            if match and any(text.startswith(rule.open, index + len(match.group(0))) for rule in config.strings):
                prefix_length = len(match.group(0))
        rule = next((item for item in config.strings if text.startswith(item.open, index + prefix_length)), None)
        if rule:
            # A verbatim C# string (@"…") or raw Python string (r"…") has no escapes
            raw = re.search(r"[@rR]", text[index : index + prefix_length]) is not None
            read_string(
                StringRule(rule.open, rule.close, False, rule.multiline) if raw else rule,
                index,
                index + prefix_length + len(rule.open),
            )
            continue

        if _is_ident_start(char, extra):
            end = index + 1
            while end < len(text) and _is_ident_part(text[end], extra):
                end += 1
            push("ident", text[index:end], index, end)
            advance_to(end)
            continue

        if "0" <= char <= "9" or (char == "." and "0" <= following <= "9" and following != ""):
            match = _NUMBER.match(text[index:])
            end = index + len(match.group(0))
            push("number", match.group(0), index, end)
            advance_to(end)
            continue

        multi = next((item for item in MULTI_PUNCT if text.startswith(item, index)), None)
        value = multi or char
        push("punct", value, index, index + len(value))
        advance_to(index + len(value))
    return tokens


# `#[` opens a Rust or PHP attribute and closes with `]`
OPEN = {"(": ")", "[": "]", "{": "}", "#[": "]"}


class Cursor:
    """Reading position over the tokens, with the helpers every declaration parser needs."""

    def __init__(self, tokens: list[Token]) -> None:
        self.tokens = tokens
        self.index = 0

    @property
    def done(self) -> bool:
        return self.index >= len(self.tokens)

    def peek(self, offset: int = 0) -> Token | None:
        position = self.index + offset
        return self.tokens[position] if 0 <= position < len(self.tokens) else None

    def value(self, offset: int = 0) -> str:
        """The value of a token ahead, or '' at the end."""
        token = self.peek(offset)
        return token.value if token else ""

    def is_(self, value: str, offset: int = 0) -> bool:
        token = self.peek(offset)
        return token is not None and token.kind != "string" and token.value == value

    def is_ident(self, offset: int = 0) -> bool:
        token = self.peek(offset)
        return token is not None and token.kind == "ident"

    def next(self) -> Token:
        """The current token, moving past it; at the end an empty token, so a truncated declaration never fails."""
        token = self.tokens[self.index] if self.index < len(self.tokens) else self._end_token()
        self.index = min(self.index + 1, len(self.tokens))
        return token

    def _end_token(self) -> Token:
        last = self.tokens[-1] if self.tokens else None
        end = last.end if last else 0
        return Token("punct", "", end, end, last.line if last else 1, (last.column if last else 0) + 1, False)

    def eat(self, value: str) -> bool:
        if self.is_(value):
            self.index += 1
            return True
        return False

    def skip_group(self) -> None:
        """Skips a balanced group starting at the current `(`, `[` or `{` (all bracket kinds are tracked)."""
        if self.value() not in OPEN:
            self.index += 1
            return
        stack: list[str] = []
        while not self.done:
            token = self.next()
            if token.kind != "punct":
                continue
            if token.value in OPEN:
                stack.append(OPEN[token.value])
            elif stack and token.value == stack[-1]:
                stack.pop()
                if not stack:
                    return

    def text_between(self, source: str, start: int, stop: int) -> str:
        """Text of the source between two token indexes, for raw annotation arguments and default values."""
        if start >= stop:
            return ""
        return source[self.tokens[start].start : self.tokens[stop - 1].end]

    def skip_until(self, values: tuple[str, ...] | list[str], stop_at_close: bool = True) -> None:
        """Skips to just before the next token with one of these values at the current nesting level."""
        depth = 0
        while not self.done:
            token = self.tokens[self.index]
            if token.kind == "punct":
                if depth == 0 and token.value in values:
                    return
                if token.value in OPEN:
                    depth += 1
                elif token.value in (")", "]", "}"):
                    if depth == 0 and stop_at_close:
                        return
                    depth -= 1
            self.index += 1
