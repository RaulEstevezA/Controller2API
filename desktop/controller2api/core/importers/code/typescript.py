"""Reader of TypeScript source: the imports, and every class, interface, object type alias and enum with its
decorators, supertypes, fields and method signatures. Method bodies are skipped, never read. It also reads
the functions of a module, properties whose value is an arrow function, properties typed as functions, and
constructor parameter properties as fields (web: core/importers/code/typescript.ts)."""

from __future__ import annotations

import re
from dataclasses import replace

from ...code.annotations import read_at_annotation
from ...code.lexer import C_LIKE, Cursor, LexerConfig, LexError, StringRule, Token, tokenize
from ...code.reader import position_at
from ...code.type_syntax import TypeSyntax, read_type

ID = "typescript"
LABEL = "TypeScript"
EXTENSIONS = (".ts", ".mts", ".cts")

LEXER = LexerConfig(
    line_comments=C_LIKE.line_comments,
    block_comments=C_LIKE.block_comments,
    strings=(StringRule("`", "`", True, True), *C_LIKE.strings),
    identifier_chars="$",
    regex_literals=True,
)

# Modifiers of a declaration or member; `async` is kept apart because it changes the operation
MODIFIERS = {
    "export", "default", "declare", "abstract", "public", "private", "protected", "static", "readonly", "override",
    "accessor", "async", "const",
}  # fmt: skip

# Parameter modifiers that also declare a field of the class
PARAMETER_PROPERTY = ("public", "private", "protected", "readonly", "override")

# Tokens after which an expression goes on in the next line
CONTINUES = {"=", "=>", "(", "[", ",", "?", ":", "&&", "||", "??", "+", "-", "*", "/", ".", "?.", "|", "&", "<", "{"}


def _starts(token: Token) -> bool:
    return token.kind == "ident" or token.value in ("@", "#", "[")


def skip_to_end(cursor: Cursor) -> None:
    """Skips the rest of a member or statement: up to `;` or `,`, the `}` or `)` that closes it, or the start of
    the next line when the code leaves out the semicolons."""
    depth = 0
    while not cursor.done:
        token = cursor.tokens[cursor.index]
        if (
            depth == 0
            and cursor.index > 0
            and token.line_start
            and _starts(token)
            and cursor.tokens[cursor.index - 1].value not in CONTINUES
        ):
            return
        if token.kind == "punct":
            if depth == 0 and token.value in (";", ","):
                return
            if token.value in ("(", "[", "{"):
                depth += 1
            elif token.value in (")", "]", "}"):
                if depth == 0:
                    return
                depth -= 1
        cursor.index += 1


class _Prefix:
    def __init__(self, start: Token) -> None:
        self.annotations: list[dict] = []
        self.modifiers: set[str] = set()
        self.doc = start.doc
        self.start = start


def _object_type(cursor: Cursor) -> dict | None:
    """Object literal types and `readonly` arrays: the first has no name, the second is still its array."""
    if cursor.is_("{"):
        cursor.skip_group()
        return {"name": "object", "args": []}
    if cursor.is_("readonly") or cursor.is_("keyof") or cursor.is_("typeof") or cursor.is_("unique"):
        cursor.next()
    return None


SYNTAX = TypeSyntax("<>", array_suffix=True, unions=True, intersections=True, custom=_object_type)
SUPERTYPE_SYNTAX = replace(SYNTAX, unions=False, intersections=False)


class _Reader:
    def __init__(self, source: str, tokens: list[Token]) -> None:
        self.file: dict = {"module": "", "imports": [], "types": []}
        self.source = source
        self.cursor = Cursor(tokens)

    def run(self) -> None:
        cursor = self.cursor
        while not cursor.done:
            if cursor.is_("import"):
                self.import_declaration()
            elif cursor.is_("{") or cursor.is_("(") or cursor.is_("["):
                cursor.skip_group()
            elif not self.declaration(self.prefix()):
                cursor.next()

    def import_declaration(self) -> None:
        """`import { A } from './a'` keeps the module it comes from, and the names taken from it."""
        cursor = self.cursor
        cursor.next()
        names: list[str] = []
        while not cursor.done and not cursor.is_(";") and (cursor.peek() is None or cursor.peek().kind != "string"):
            if cursor.eat("{"):
                while not cursor.done and not cursor.is_("}"):
                    cursor.eat("type")
                    name = cursor.next().value if cursor.is_ident() else None
                    alias = cursor.next().value if cursor.eat("as") and cursor.is_ident() else None
                    if name:
                        names.append(alias or name)
                    if not cursor.eat(","):
                        break
                cursor.eat("}")
            elif cursor.is_("type") and cursor.is_ident(1):
                cursor.next()
            elif cursor.is_ident() and cursor.value() not in ("from", "as"):
                names.append(cursor.next().value)
            else:
                cursor.next()
        if cursor.peek() is not None and cursor.peek().kind == "string":
            module = cursor.next().value
            self.file["imports"].append(module)
            imported = self.file.setdefault("importedNames", {})
            for name in names:
                imported[name] = module
        cursor.eat(";")

    def prefix(self) -> _Prefix:
        cursor = self.cursor
        start = cursor.peek() or cursor.next()
        prefix = _Prefix(start)
        while True:
            if cursor.is_("@"):
                annotation = read_at_annotation(cursor, self.source)
                if annotation:
                    prefix.annotations.append(annotation)
                else:
                    cursor.next()
            elif (
                cursor.value() in MODIFIERS
                and cursor.peek() is not None
                and cursor.peek().kind == "ident"
                and (
                    cursor.is_ident(1)
                    or cursor.is_("#", 1)
                    or cursor.is_("[", 1)
                    or cursor.is_("{", 1)
                    or cursor.is_("*", 1)
                )
            ):
                prefix.modifiers.add(cursor.next().value)
            else:
                return prefix

    def new_type(self, name: str, kind: str, prefix: _Prefix) -> dict:
        type_ = {
            "name": name,
            "kind": kind,
            "abstract": "abstract" in prefix.modifiers,
            "typeParameters": [],
            "supertypes": [],
            "annotations": prefix.annotations,
            "fields": [],
            "methods": [],
            "enumValues": [],
            "source": {"line": prefix.start.line, "column": prefix.start.column},
        }
        if prefix.doc:
            type_["doc"] = prefix.doc
        return type_

    def declaration(self, prefix: _Prefix) -> bool:
        cursor = self.cursor
        keyword = cursor.value()
        if keyword in ("class", "interface", "enum") and cursor.is_ident(1):
            cursor.next()
            type_ = self.new_type(cursor.next().value, keyword, prefix)
            type_["typeParameters"] = self.type_parameters()
            if keyword == "enum":
                self.enum_body(type_)
            else:
                self.supertypes(type_)
                self.body(type_, keyword == "interface")
            self.file["types"].append(type_)
            return True
        if keyword == "function" and (cursor.is_ident(1) or (cursor.is_("*", 1) and cursor.is_ident(2))):
            source = {"line": prefix.start.line, "column": prefix.start.column}
            cursor.next()
            cursor.eat("*")
            name = cursor.next().value
            method = self.signature(name, prefix, source, [], False)
            self.file.setdefault("functions", []).append({**method, "static": True})
            if cursor.is_("{"):
                cursor.skip_group()
            return True
        if keyword == "type" and cursor.is_ident(1):
            cursor.next()
            self.type_alias(self.new_type(cursor.next().value, "interface", prefix))
            return True
        if keyword in ("namespace", "module") and (
            cursor.is_ident(1) or (cursor.peek(1) is not None and cursor.peek(1).kind == "string")
        ):
            cursor.skip_until(["{"], False)
            cursor.skip_group()
            return True
        return False

    def type_parameters(self) -> list[str]:
        cursor = self.cursor
        names: list[str] = []
        if not cursor.is_("<"):
            return names
        depth = 0
        expect_name = True
        while not cursor.done:
            token = cursor.next()
            if token.value == "<":
                depth += 1
                expect_name = depth == 1
            elif token.value == ">":
                depth -= 1
                if depth == 0:
                    break
            elif depth == 1 and token.value == ",":
                expect_name = True
            elif depth == 1 and expect_name and token.kind == "ident":
                names.append(token.value)
                expect_name = False
            elif token.value in ("{", "(", "["):
                cursor.index -= 1
                cursor.skip_group()
        return names

    def supertypes(self, type_: dict) -> None:
        cursor = self.cursor
        while not cursor.done and not cursor.is_("{"):
            if cursor.eat("extends") or cursor.eat("implements"):
                while True:
                    supertype = read_type(cursor, SUPERTYPE_SYNTAX)
                    if supertype:
                        type_["supertypes"].append(supertype)
                    if not cursor.eat(","):
                        break
            else:
                cursor.next()

    def type_alias(self, type_: dict) -> None:
        """`type X = { … }` is a type with fields; a union of strings is an enum; anything else is skipped."""
        cursor = self.cursor
        type_["typeParameters"] = self.type_parameters()
        if not cursor.eat("="):
            return
        if cursor.is_("{"):
            self.body(type_, True)
            self.file["types"].append(type_)
        else:
            start = cursor.index
            cursor.eat("|")
            values: list[str] = []
            while cursor.peek() is not None and cursor.peek().kind == "string":
                values.append(cursor.next().value)
                if not cursor.eat("|"):
                    break
            if values and (cursor.is_(";") or cursor.done or cursor.peek().line_start):
                type_["kind"] = "enum"
                type_["enumValues"] = values
                self.file["types"].append(type_)
            else:
                cursor.index = start
                skip_to_end(cursor)
        cursor.eat(";")

    def enum_body(self, type_: dict) -> None:
        cursor = self.cursor
        if not cursor.eat("{"):
            return
        while not cursor.done and not cursor.is_("}"):
            token = cursor.next()
            if token.kind in ("ident", "string"):
                type_["enumValues"].append(token.value)
                if cursor.eat("="):
                    cursor.skip_until([",", "}"])
            cursor.eat(",")
        cursor.eat("}")

    def body(self, type_: dict, signatures_only: bool) -> None:
        cursor = self.cursor
        if not cursor.eat("{"):
            return
        while not cursor.done and not cursor.is_("}"):
            if cursor.eat(";") or cursor.eat(","):
                continue
            prefix = self.prefix()
            if cursor.is_("[") or cursor.is_("(") or cursor.is_("<"):
                # Index and call signatures say nothing about the operations by name
                if cursor.is_("["):
                    cursor.skip_group()
                skip_to_end(cursor)
                continue
            if (cursor.is_("get") or cursor.is_("set")) and (cursor.is_ident(1) or cursor.is_("#", 1)):
                # Accessors read or write a value; they are not operations
                cursor.skip_until(["{", ";"])
                if cursor.is_("{"):
                    cursor.skip_group()
                continue
            self.member(type_, prefix, signatures_only)
        cursor.eat("}")

    def member(self, type_: dict, prefix: _Prefix, signatures_only: bool) -> None:
        cursor = self.cursor
        source = {"line": prefix.start.line, "column": prefix.start.column}
        is_private = "private" in prefix.modifiers or cursor.is_("#")
        cursor.eat("#")
        name_token = cursor.peek()
        if name_token is None or name_token.kind not in ("ident", "string"):
            cursor.next()
            skip_to_end(cursor)
            return
        name = cursor.next().value
        # `name?: Type` is read as one `?:` token; `name?(…)` and `name!: Type` are not
        typed = cursor.eat("?:")
        if not typed:
            cursor.eat("?")
            cursor.eat("!")
        type_parameters = self.type_parameters()
        if cursor.is_("("):
            method = self.signature(name, prefix, source, type_parameters, is_private)
            if name == "constructor":
                self.parameter_properties(type_, method)
            type_["methods"].append(method)
            if cursor.is_("{"):
                cursor.skip_group()
            cursor.eat(";")
            return
        declared = None
        type_text = ""
        if typed or cursor.eat(":"):
            if self.is_function_type():
                type_["methods"].append(self.signature(name, prefix, source, self.type_parameters(), is_private, "=>"))
                skip_to_end(cursor)
                return
            start = cursor.index
            declared = read_type(cursor, SYNTAX)
            type_text = cursor.text_between(self.source, start, cursor.index)
        if not signatures_only and cursor.eat("="):
            is_async = cursor.eat("async")
            generics = self.type_parameters()
            if cursor.is_("(") and self.is_arrow_function():
                method = self.signature(name, prefix, source, generics, is_private, "=>")
                method["async"] = method["async"] or is_async
                type_["methods"].append(method)
                skip_to_end(cursor)
                cursor.eat(";")
                return
            skip_to_end(cursor)
        field = {
            "name": name,
            "type": declared,
            "typeText": type_text,
            "annotations": prefix.annotations,
            "static": "static" in prefix.modifiers,
            "public": not is_private and "protected" not in prefix.modifiers,
        }
        if typed:
            field["optional"] = True
        field["source"] = source
        type_["fields"].append(field)
        cursor.eat(";")

    def is_function_type(self) -> bool:
        cursor = self.cursor
        start = cursor.index
        self.type_parameters()
        if not cursor.is_("("):
            cursor.index = start
            return False
        cursor.skip_group()
        arrow = cursor.is_("=>")
        cursor.index = start
        return arrow

    def is_arrow_function(self) -> bool:
        cursor = self.cursor
        start = cursor.index
        cursor.skip_group()
        if cursor.eat(":"):
            read_type(cursor, SYNTAX)
        arrow = cursor.is_("=>")
        cursor.index = start
        return arrow

    def signature(self, name, prefix, source, type_parameters, is_private, return_marker=":") -> dict:
        cursor = self.cursor
        own_type_parameters = type_parameters if type_parameters else self.type_parameters()
        parameters = self.parameters()
        returns = None
        returns_text = ""
        if cursor.eat(":") or (return_marker == "=>" and cursor.eat("=>")):
            start = cursor.index
            returns = read_type(cursor, SYNTAX)
            returns_text = cursor.text_between(self.source, start, cursor.index)
        is_async = "async" in prefix.modifiers or (returns is not None and returns["name"] == "Promise")
        if name != "constructor":
            parameters = [{key: value for key, value in item.items() if key != "modifiers"} for item in parameters]
        return {
            "name": name,
            "constructor": name == "constructor",
            "parameters": parameters,
            "returns": returns,
            "returnsText": returns_text,
            "throws": [],
            "typeParameters": own_type_parameters,
            "annotations": prefix.annotations,
            "static": "static" in prefix.modifiers,
            "private": is_private or "protected" in prefix.modifiers,
            "async": is_async,
            "source": source,
        }

    def parameters(self) -> list[dict]:
        cursor = self.cursor
        parameters: list[dict] = []
        if not cursor.eat("("):
            return parameters
        while not cursor.done and not cursor.is_(")"):
            prefix = self.prefix()
            modifiers = prefix.modifiers
            for modifier in PARAMETER_PROPERTY:
                if cursor.is_(modifier) and (cursor.is_ident(1) or cursor.is_("{", 1)):
                    modifiers.add(cursor.next().value)
            variadic = cursor.eat("...")
            name = ""
            if cursor.is_("{") or cursor.is_("["):
                cursor.skip_group()
            elif cursor.is_ident():
                name = cursor.next().value
            if name == "this":
                cursor.skip_until([","])
                cursor.eat(",")
                continue
            typed = cursor.eat("?:")
            optional = typed or cursor.eat("?")
            type_ = None
            type_text = ""
            if typed or cursor.eat(":"):
                start = cursor.index
                type_ = read_type(cursor, SYNTAX)
                type_text = cursor.text_between(self.source, start, cursor.index)
            parameter = {
                "name": name,
                "type": type_,
                "typeText": type_text,
                "annotations": prefix.annotations,
                "variadic": variadic,
                "modifiers": modifiers,
            }
            if optional:
                parameter["optional"] = True
            if cursor.eat("="):
                start = cursor.index
                skip_to_end(cursor)
                parameter["default"] = cursor.text_between(self.source, start, cursor.index)
            parameters.append(parameter)
            if not cursor.eat(","):
                break
        cursor.eat(")")
        return parameters

    def parameter_properties(self, type_: dict, constructor: dict) -> None:
        """`constructor(private readonly repo: Repo)` also declares the field `repo`."""
        for parameter in constructor["parameters"]:
            if parameter.get("modifiers"):
                type_["fields"].append(
                    {
                        "name": parameter["name"],
                        "type": parameter["type"],
                        "typeText": parameter["typeText"],
                        "annotations": parameter["annotations"],
                        "static": False,
                        "source": constructor["source"],
                    }
                )
        constructor["parameters"] = [
            {key: value for key, value in item.items() if key != "modifiers"} for item in constructor["parameters"]
        ]


def detect(text: str) -> float:
    typed = bool(
        re.search(r"\)\s*:\s*(Promise<|string\b|number\b|boolean\b|void\b)", text)
        or re.search(r"\w\??\s*:\s*(string|number|boolean)\b\s*[;,)=]", text)
    )
    if re.search(r"^\s*import\s+.*\s+from\s+['\"]", text, re.M) and typed:
        return 0.95
    if re.search(r"\bexport\s+(default\s+)?(abstract\s+)?(class|interface|type|enum)\s+\w+", text):
        return 0.9 if typed else 0.6
    if re.search(r"\binterface\s+\w+(\s+extends\s+[\w<>, ]+)?\s*\{", text) and typed:
        return 0.85
    return 0


def read(text: str) -> dict:
    if text.strip() == "":
        return {"ok": False, "error": {"code": "empty"}}
    try:
        tokens = tokenize(text, LEXER)
    except LexError as error:
        return {"ok": False, "error": {"code": error.code, **position_at(text, error.index)}}
    reader = _Reader(text, tokens)
    reader.run()
    if not reader.file["types"] and not reader.file.get("functions"):
        return {"ok": False, "error": {"code": "noTypes"}}
    return {"ok": True, "file": reader.file}
