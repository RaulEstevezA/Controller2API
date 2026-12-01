"""Reader of PHP source: the namespace, the `use` imports, and every class, interface, trait and enum with its
attributes, parent types, properties, constants and method signatures. Bodies are skipped, never read.
Promoted constructor parameters are properties too, and the `@throws`, `@extends` and `@return` tags of the
docblocks say what the signatures cannot (web: core/importers/code/php.ts)."""

from __future__ import annotations

import re

from ...code.annotations import read_bracket_attributes
from ...code.lexer import C_LIKE, Cursor, LexerConfig, LexError, StringRule, Token, tokenize
from ...code.reader import position_at
from ...code.type_syntax import TypeSyntax, read_type

ID = "php"
LABEL = "PHP"
EXTENSIONS = (".php",)

# Both kinds of PHP string may span lines (SQL statements are often written that way)
LEXER = LexerConfig(
    line_comments=("//", "#"),
    block_comments=(("/*", "*/"),),
    strings=tuple(StringRule(rule.open, rule.close, rule.escapes, True) for rule in C_LIKE.strings),
    identifier_chars="$",
    hash_attributes=True,
)

SYNTAX = TypeSyntax("<>", nullable_prefix=True, unions=True, intersections=True, array_suffix=True, separators=("\\",))

MODIFIERS = {"public", "private", "protected", "static", "readonly", "abstract", "final", "var"}

# A trait is code mixed into classes: read as a class
TYPE_KEYWORDS = {"class": "class", "trait": "class", "interface": "interface", "enum": "enum"}

# Constructor parameter modifiers that also declare a property (constructor promotion)
PROMOTION = {"public", "private", "protected", "readonly"}


def _doc_throws(doc_raw: str | None) -> list[dict]:
    """`@throws NotFoundException` tags of a docblock, as types."""
    if not doc_raw:
        return []
    return [
        {"name": name, "args": []}
        for match in re.finditer(r"@throws\s+([\\\w|]+)", doc_raw)
        for name in match.group(1).split("|")
    ]


def _blank_heredocs(text: str) -> str:
    """Blanks the content of heredoc and nowdoc strings, keeping every line break so positions stay the same."""
    return re.sub(
        r"<<<[ \t]*(['\"]?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b",
        lambda match: re.sub(r"[^\n]", " ", match.group(0)),
        text,
    )


def _variable_name(token: Token) -> str:
    """`$name` is the property or parameter `name`."""
    return re.sub(r"^\$", "", token.value)


def _simple(name: str) -> str:
    return name.split("\\")[-1]


class _Prefix:
    def __init__(self, start: Token) -> None:
        self.annotations: list[dict] = []
        self.modifiers: set[str] = set()
        self.doc = start.doc
        self.doc_raw = start.doc_raw
        self.start = start


class _Reader:
    def __init__(self, source: str, tokens: list[Token]) -> None:
        self.file: dict = {"module": "", "imports": [], "types": []}
        self.source = source
        self.cursor = Cursor(tokens)

    def run(self) -> None:
        cursor = self.cursor
        while not cursor.done:
            if cursor.is_("namespace") and cursor.is_ident(1):
                cursor.next()
                self.file["module"] = self.qualified_name()
                if not cursor.eat(";"):
                    cursor.eat("{")
            elif cursor.is_("use"):
                self.use()
            elif cursor.is_("{") or cursor.is_("("):
                cursor.skip_group()
            elif not self.declaration(self.prefix()):
                cursor.next()

    def qualified_name(self) -> str:
        cursor = self.cursor
        name = ""
        cursor.eat("\\")
        while cursor.is_ident():
            name += cursor.next().value
            if cursor.is_("\\") and cursor.is_ident(1):
                name += cursor.next().value
            else:
                break
        return name

    def use(self) -> None:
        """`use A\\B;`, `use A\\B as C;`, `use function A\\b;` and `use A\\{B, C};`."""
        cursor = self.cursor
        cursor.next()
        if cursor.is_("function") or cursor.is_("const"):
            cursor.next()
        base = self.qualified_name()
        if cursor.eat("\\") and cursor.is_("{"):
            cursor.next()
            while not cursor.done and not cursor.is_("}"):
                name = self.qualified_name()
                if name != "":
                    self.file["imports"].append(f"{base}\\{name}")
                cursor.skip_until([",", "}"])
                cursor.eat(",")
            cursor.eat("}")
        elif base != "":
            self.file["imports"].append(base)
            while True:
                cursor.skip_until([",", ";"])
                if not cursor.eat(","):
                    break
                name = self.qualified_name()
                if name != "":
                    self.file["imports"].append(name)
        cursor.eat(";")

    def prefix(self) -> _Prefix:
        cursor = self.cursor
        start = cursor.peek() or cursor.next()
        prefix = _Prefix(start)
        while True:
            if cursor.is_("#["):
                prefix.annotations.extend(read_bracket_attributes(cursor, self.source))
            elif cursor.value() in MODIFIERS and cursor.peek() is not None and cursor.peek().kind == "ident":
                prefix.modifiers.add(cursor.next().value)
            else:
                return prefix

    def declaration(self, prefix: _Prefix) -> bool:
        cursor = self.cursor
        keyword = cursor.value()
        if keyword not in TYPE_KEYWORDS or not cursor.is_ident(1):
            return False
        cursor.next()
        type_: dict = {
            "name": cursor.next().value,
            "kind": TYPE_KEYWORDS[keyword],
            "abstract": "abstract" in prefix.modifiers,
        }
        if "final" in prefix.modifiers:
            type_["final"] = True
        type_.update(
            {
                "typeParameters": [],
                "supertypes": [],
                "annotations": prefix.annotations,
                "fields": [],
                "methods": [],
                "enumValues": [],
                "source": {"line": prefix.start.line, "column": prefix.start.column},
            }
        )
        if prefix.doc:
            type_["doc"] = prefix.doc
        # Backed enums: `enum Status: string`
        if cursor.eat(":"):
            read_type(cursor, SYNTAX)
        while not cursor.done and not cursor.is_("{"):
            if cursor.eat("extends") or cursor.eat("implements"):
                while True:
                    supertype = read_type(cursor, SYNTAX)
                    if supertype:
                        type_["supertypes"].append(supertype)
                    if not cursor.eat(","):
                        break
            else:
                cursor.next()
        self.apply_doc_generics(type_, prefix.doc_raw)
        self.file["types"].append(type_)
        self.body(type_)
        self.eloquent_fields(type_, prefix.doc_raw)
        return True

    def eloquent_fields(self, type_: dict, doc_raw: str | None) -> None:
        """An Eloquent model declares its columns only in its docblock (`@property string|null $name`): its properties
        are Eloquent's settings (`$table`, `$casts`). Its fields are then the documented ones; `@property-read` are not
        written, so they are left out."""
        if not doc_raw or not any(_simple(item["name"]) == "Model" for item in type_["supertypes"]):
            return
        documented = re.findall(r"@property\s+([^\s$]+)\s+\$(\w+)", doc_raw)
        if not documented:
            return
        fields = []
        for type_text, name in documented:
            try:
                declared = read_type(Cursor(tokenize(type_text, LEXER)), SYNTAX)
            except LexError:
                # A type the reader does not know: the field stays without one
                declared = None
            fields.append(
                {
                    "name": name,
                    "type": declared,
                    "typeText": type_text,
                    "annotations": [],
                    "static": False,
                    "public": True,
                    "source": type_["source"],
                }
            )
        type_["fields"] = fields

    def apply_doc_generics(self, type_: dict, doc_raw: str | None) -> None:
        """`@extends Repository<Product>`: the arguments are given to the parent type of the same name."""
        if not doc_raw:
            return
        for match in re.finditer(
            r"@(?:phpstan-|psalm-|template-)?(?:extends|implements)\s+([\\\w]+<[^\n*]+>)", doc_raw
        ):
            parsed = read_type(Cursor(tokenize(match.group(1), LEXER)), SYNTAX)
            if not parsed:
                continue
            parent = next(
                (item for item in type_["supertypes"] if _simple(item["name"]) == _simple(parsed["name"])), None
            )
            if parent is not None and len(parent["args"]) == 0:
                parent["args"] = parsed["args"]

    def body(self, type_: dict) -> None:
        cursor = self.cursor
        if not cursor.eat("{"):
            return
        while not cursor.done and not cursor.is_("}"):
            if cursor.eat(";"):
                continue
            prefix = self.prefix()
            if cursor.eat("use"):
                # Traits mixed in: their members are not read here
                cursor.skip_until([";", "{"])
                if cursor.is_("{"):
                    cursor.skip_group()
                continue
            if cursor.eat("case"):
                if cursor.is_ident():
                    type_["enumValues"].append(cursor.next().value)
                cursor.skip_until([";"])
                continue
            if cursor.eat("const"):
                self.constant(type_, prefix)
                continue
            if cursor.is_("function"):
                type_["methods"].append(self.method(type_, prefix))
                continue
            self.property(type_, prefix)
        cursor.eat("}")

    def method(self, type_: dict, prefix: _Prefix) -> dict:
        cursor = self.cursor
        cursor.next()
        # Returns by reference: `function &items()`
        cursor.eat("&")
        name = cursor.next().value
        parameters = self.parameters(type_, name == "__construct")
        returns = None
        returns_text = ""
        if cursor.eat(":"):
            start = cursor.index
            returns = read_type(cursor, SYNTAX)
            returns_text = cursor.text_between(self.source, start, cursor.index)
        # `array` and `Page` say no more; the docblock may: `@return list<Product>`, `@return Page<Product>`
        documented = re.search(r"@(?:phpstan-|psalm-)?return\s+([\\\w]+<[^\n*]+>)", prefix.doc_raw or "")
        if documented and returns and len(returns["args"]) == 0:
            parsed = read_type(Cursor(tokenize(documented.group(1), LEXER)), SYNTAX)
            if parsed:
                returns = {**parsed, **({"nullable": True} if returns.get("nullable") else {})}
        cursor.skip_until(["{", ";"])
        if cursor.is_("{"):
            cursor.skip_group()
        else:
            cursor.eat(";")
        return {
            "name": name,
            "constructor": name == "__construct",
            "parameters": parameters,
            "returns": returns,
            "returnsText": returns_text,
            "throws": _doc_throws(prefix.doc_raw),
            "typeParameters": [],
            "annotations": prefix.annotations,
            "static": "static" in prefix.modifiers,
            # Without a visibility a method is public; magic methods (`__toString`) are called by PHP
            "private": "private" in prefix.modifiers
            or "protected" in prefix.modifiers
            or (name.startswith("__") and name != "__construct"),
            "async": False,
            "source": {"line": prefix.start.line, "column": prefix.start.column},
        }

    def parameters(self, type_: dict, constructor: bool) -> list[dict]:
        cursor = self.cursor
        parameters: list[dict] = []
        if not cursor.eat("("):
            return parameters
        while not cursor.done and not cursor.is_(")"):
            start = cursor.peek()
            annotations: list[dict] = []
            modifiers: set[str] = set()
            while True:
                if cursor.is_("#["):
                    annotations.extend(read_bracket_attributes(cursor, self.source))
                elif cursor.value() in PROMOTION and not cursor.value().startswith("$"):
                    modifiers.add(cursor.next().value)
                else:
                    break
            declared = None
            type_text = ""
            if not cursor.value().startswith("$") and not cursor.is_("&") and not cursor.is_("..."):
                type_start = cursor.index
                declared = read_type(cursor, SYNTAX)
                type_text = cursor.text_between(self.source, type_start, cursor.index)
            cursor.eat("&")
            variadic = cursor.eat("...")
            if not cursor.value().startswith("$"):
                cursor.skip_until([","])
                cursor.eat(",")
                continue
            name = _variable_name(cursor.next())
            parameter = {
                "name": name,
                "type": declared,
                "typeText": type_text,
                "annotations": annotations,
                "variadic": variadic,
            }
            if cursor.eat("="):
                value_start = cursor.index
                cursor.skip_until([","])
                parameter["default"] = cursor.text_between(self.source, value_start, cursor.index)
            parameters.append(parameter)
            if constructor and modifiers:
                field = {
                    "name": name,
                    "type": declared,
                    "typeText": type_text,
                    "annotations": annotations,
                    "static": False,
                    "public": "public" in modifiers,
                }
                if "readonly" in modifiers:
                    field["readonly"] = True
                field["source"] = {"line": start.line, "column": start.column}
                type_["fields"].append(field)
            if not cursor.eat(","):
                break
        cursor.eat(")")
        return parameters

    def constant(self, type_: dict, prefix: _Prefix) -> None:
        """`const MAX = 10;` and the typed `const int MAX = 10;` of PHP 8.3."""
        cursor = self.cursor
        source = {"line": prefix.start.line, "column": prefix.start.column}
        declared = None
        type_text = ""
        if cursor.is_ident() and cursor.is_ident(1):
            start = cursor.index
            declared = read_type(cursor, SYNTAX)
            type_text = cursor.text_between(self.source, start, cursor.index)
        while cursor.is_ident():
            type_["fields"].append(
                {
                    "name": cursor.next().value,
                    "type": declared,
                    "typeText": type_text,
                    "annotations": prefix.annotations,
                    "static": True,
                    "source": source,
                }
            )
            cursor.skip_until([",", ";"])
            if not cursor.eat(","):
                break
        cursor.eat(";")

    def property(self, type_: dict, prefix: _Prefix) -> None:
        """`private ?string $name = null;`, with or without a type; several may share one statement."""
        cursor = self.cursor
        declared = None
        type_text = ""
        if not cursor.value().startswith("$"):
            start = cursor.index
            declared = read_type(cursor, SYNTAX)
            type_text = cursor.text_between(self.source, start, cursor.index)
        if not cursor.value().startswith("$"):
            cursor.skip_until([";", "}"])
            cursor.eat(";")
            return
        while cursor.value().startswith("$"):
            field = {
                "name": _variable_name(cursor.next()),
                "type": declared,
                "typeText": type_text,
                "annotations": prefix.annotations,
                "static": "static" in prefix.modifiers,
                # `var` and a property without visibility are public
                "public": "private" not in prefix.modifiers and "protected" not in prefix.modifiers,
            }
            if "readonly" in prefix.modifiers:
                field["readonly"] = True
            field["source"] = {"line": prefix.start.line, "column": prefix.start.column}
            type_["fields"].append(field)
            # A default value, or the hooks of PHP 8.4: `{ get => …; }`
            if cursor.eat("="):
                cursor.skip_until([",", ";"])
            if cursor.is_("{"):
                cursor.skip_group()
            if not cursor.eat(","):
                break
        cursor.eat(";")


def detect(text: str) -> float:
    if re.match(r"^\s*<\?php", text):
        return 0.99
    if re.search(r"^\s*namespace\s+[\w\\]+\s*;", text, re.M) and re.search(r"\$\w+", text):
        return 0.95
    if re.search(r"\bfunction\s+\w+\s*\([^)]*\$\w+", text):
        return 0.9
    if re.search(r"\b(public|private|protected)\s+(\??[\w\\]+\s+)?\$\w+\s*[;=]", text):
        return 0.9
    return 0


def read(text: str) -> dict:
    if text.strip() == "":
        return {"ok": False, "error": {"code": "empty"}}
    try:
        tokens = tokenize(_blank_heredocs(text), LEXER)
    except LexError as error:
        return {"ok": False, "error": {"code": error.code, **position_at(text, error.index)}}
    reader = _Reader(text, tokens)
    reader.run()
    if not reader.file["types"]:
        return {"ok": False, "error": {"code": "noTypes"}}
    return {"ok": True, "file": reader.file}
