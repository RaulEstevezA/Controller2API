"""Reader of Java source: the package, the imports, and every class, interface, record and enum with its
annotations, supertypes, fields and method signatures. Method bodies are skipped, never read
(web: core/importers/code/java.ts)."""

from __future__ import annotations

import re

from ...code.annotations import read_at_annotation
from ...code.lexer import C_LIKE, Cursor, LexerConfig, LexError, StringRule, Token, tokenize
from ...code.reader import position_at
from ...code.type_syntax import TypeSyntax, read_type

ID = "java"
LABEL = "Java"
EXTENSIONS = (".java",)

# Text blocks (Java 15)
LEXER = LexerConfig(
    line_comments=C_LIKE.line_comments,
    block_comments=C_LIKE.block_comments,
    strings=(StringRule('"""', '"""', True, True), *C_LIKE.strings),
)

SYNTAX = TypeSyntax("<>", array_suffix=True)

MODIFIERS = {
    "public", "private", "protected", "static", "final", "abstract", "sealed", "non-sealed", "strictfp",
    "transient", "volatile", "default", "synchronized", "native",
}  # fmt: skip

TYPE_KEYWORDS = {"class": "class", "interface": "interface", "record": "record", "enum": "enum"}


class _Prefix:
    def __init__(self, start: Token) -> None:
        self.annotations: list[dict] = []
        self.modifiers: set[str] = set()
        self.doc = start.doc
        self.start = start


class _Reader:
    def __init__(self, source: str, tokens: list[Token]) -> None:
        self.file = {"module": "", "imports": [], "types": []}
        self.source = source
        self.cursor = Cursor(tokens)
        self.enclosing: list[str] = []

    def run(self) -> None:
        cursor = self.cursor
        while not cursor.done:
            if cursor.is_("package"):
                cursor.next()
                self.file["module"] = self.qualified_name()
                cursor.eat(";")
            elif cursor.is_("import"):
                cursor.next()
                cursor.eat("static")
                start = cursor.index
                cursor.skip_until([";"])
                self.file["imports"].append(re.sub(r"\s+", "", cursor.text_between(self.source, start, cursor.index)))
                cursor.eat(";")
            elif not self.declaration(self.prefix()):
                cursor.next()

    def prefix(self) -> _Prefix:
        cursor = self.cursor
        start = cursor.peek() or cursor.next()
        prefix = _Prefix(start)
        while True:
            if cursor.is_("@") and not cursor.is_("interface", 1):
                annotation = read_at_annotation(cursor, self.source)
                if annotation:
                    prefix.annotations.append(annotation)
                else:
                    cursor.next()
            elif cursor.value() in MODIFIERS:
                prefix.modifiers.add(cursor.next().value)
            else:
                return prefix

    def declaration(self, prefix: _Prefix) -> bool:
        cursor = self.cursor
        if cursor.is_("@") and cursor.is_("interface", 1):
            # An annotation type declares no data and no operations
            cursor.skip_until(["{"], False)
            cursor.skip_group()
            return True
        kind = TYPE_KEYWORDS.get(cursor.value())
        if not kind or not cursor.is_ident(1):
            return False
        cursor.next()
        type_ = {
            "name": cursor.next().value,
            "kind": kind,
            "abstract": "abstract" in prefix.modifiers,
            "typeParameters": self.type_parameters(),
            "supertypes": [],
            "annotations": prefix.annotations,
            "fields": [],
            "methods": [],
            "enumValues": [],
            "source": {"line": prefix.start.line, "column": prefix.start.column},
        }
        if self.enclosing:
            type_["outer"] = ".".join(self.enclosing)
        if prefix.doc:
            type_["doc"] = prefix.doc
        if kind == "record":
            type_["fields"] = self.record_components()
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
        self.file["types"].append(type_)
        self.enclosing.append(type_["name"])
        self.body(type_)
        self.enclosing.pop()
        return True

    def type_parameters(self) -> list[str]:
        """`<T extends Comparable<T>, ID>` gives `['T', 'ID']`."""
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
        return names

    def qualified_name(self) -> str:
        cursor = self.cursor
        name = cursor.next().value if cursor.is_ident() else ""
        while cursor.is_(".") and cursor.is_ident(1):
            cursor.next()
            name += f".{cursor.next().value}"
        return name

    def record_components(self) -> list[dict]:
        """The components of a record header, read as its fields."""
        return [
            {
                "name": parameter["name"],
                "type": parameter["type"],
                "typeText": parameter["typeText"],
                "annotations": parameter["annotations"],
                "static": False,
                "source": parameter["source"],
            }
            for parameter in self.parameters()
        ]

    def parameters(self) -> list[dict]:
        cursor = self.cursor
        parameters: list[dict] = []
        if not cursor.eat("("):
            return parameters
        while not cursor.done and not cursor.is_(")"):
            prefix = self.prefix()
            type_start = cursor.index
            type_ = read_type(cursor, SYNTAX)
            type_text = cursor.text_between(self.source, type_start, cursor.index)
            variadic = cursor.eat("...")
            if variadic:
                type_text += "..."
            # `this` as a receiver parameter is not a value the caller passes
            if not cursor.is_ident() or cursor.is_("this"):
                cursor.skip_until([","])
                cursor.eat(",")
                continue
            name = cursor.next().value
            # C-style array after the name: `String args[]`
            while cursor.is_("[") and cursor.is_("]", 1):
                cursor.next()
                cursor.next()
                type_ = type_ and {"name": "[]", "args": [type_]}
                type_text += "[]"
            parameters.append(
                {
                    "name": name,
                    "type": type_,
                    "typeText": type_text,
                    "annotations": prefix.annotations,
                    "variadic": variadic,
                    "source": {"line": prefix.start.line, "column": prefix.start.column},
                }
            )
            if not cursor.eat(","):
                break
        cursor.eat(")")
        return parameters

    def body(self, type_: dict) -> None:
        cursor = self.cursor
        if not cursor.eat("{"):
            return
        if type_["kind"] == "enum":
            self.enum_constants(type_)
        while not cursor.done and not cursor.is_("}"):
            if cursor.eat(";"):
                continue
            if cursor.is_("{"):
                cursor.skip_group()
                continue
            prefix = self.prefix()
            if cursor.is_("{"):
                cursor.skip_group()
                continue
            if self.declaration(prefix):
                continue
            self.member(type_, prefix)
        cursor.eat("}")

    def enum_constants(self, type_: dict) -> None:
        cursor = self.cursor
        while not cursor.done and not cursor.is_("}") and not cursor.is_(";"):
            while cursor.is_("@"):
                read_at_annotation(cursor, self.source)
            if not cursor.is_ident():
                cursor.next()
                continue
            type_["enumValues"].append(cursor.next().value)
            if cursor.is_("("):
                cursor.skip_group()
            if cursor.is_("{"):
                cursor.skip_group()
            cursor.eat(",")
        cursor.eat(";")

    def member(self, type_: dict, prefix: _Prefix) -> None:
        cursor = self.cursor
        type_parameters = self.type_parameters()
        source = {"line": prefix.start.line, "column": prefix.start.column}
        if cursor.is_(type_["name"]) and cursor.is_("(", 1):
            cursor.next()
            type_["methods"].append(self.method(type_["name"], None, "", type_parameters, prefix, source, True))
            return
        type_start = cursor.index
        member_type = read_type(cursor, SYNTAX)
        type_text = cursor.text_between(self.source, type_start, cursor.index)
        if not member_type or not cursor.is_ident():
            cursor.skip_until([";", "}"])
            cursor.eat(";")
            return
        name = cursor.next().value
        if cursor.is_("("):
            type_["methods"].append(self.method(name, member_type, type_text, type_parameters, prefix, source, False))
            return
        # `int a, b = 2;` declares several fields
        field_name = name
        while True:
            field_type = member_type
            while cursor.is_("[") and cursor.is_("]", 1):
                cursor.next()
                cursor.next()
                field_type = {"name": "[]", "args": [field_type]}
            if cursor.eat("="):
                cursor.skip_until([",", ";"])
            type_["fields"].append(
                {
                    "name": field_name,
                    "type": field_type,
                    "typeText": type_text,
                    "annotations": prefix.annotations,
                    "static": "static" in prefix.modifiers,
                    "public": "public" in prefix.modifiers,
                    "source": source,
                }
            )
            if not (cursor.eat(",") and cursor.is_ident()):
                break
            field_name = cursor.next().value
        cursor.eat(";")

    def method(self, name, returns, returns_text, type_parameters, prefix, source, constructor) -> dict:
        cursor = self.cursor
        parameters = [{key: value for key, value in item.items() if key != "source"} for item in self.parameters()]
        method = {
            "name": name,
            "constructor": constructor,
            "parameters": parameters,
            "returns": returns,
            "returnsText": returns_text,
            "throws": [],
            "typeParameters": type_parameters,
            "annotations": prefix.annotations,
            "static": "static" in prefix.modifiers,
            "private": "private" in prefix.modifiers,
            "async": False,
            "source": source,
        }
        while not cursor.done and not cursor.is_("{") and not cursor.is_(";") and not cursor.is_("}"):
            if cursor.eat("throws"):
                while True:
                    thrown = read_type(cursor, SYNTAX)
                    if thrown:
                        method["throws"].append(thrown)
                    if not cursor.eat(","):
                        break
            elif cursor.eat("default"):
                cursor.skip_until([";"])
            else:
                cursor.next()
        if cursor.is_("{"):
            cursor.skip_group()
        else:
            cursor.eat(";")
        return method


def detect(text: str) -> float:
    if re.search(r"^\s*package\s+[\w.]+\s*;", text, re.M):
        return 0.95
    if re.search(r"^\s*import\s+(static\s+)?[\w.]+(\.\*)?\s*;", text, re.M):
        return 0.9
    if re.search(
        r"\b(public|private|protected)\s+(abstract\s+|final\s+)?(class|interface|record|enum)\s+\w+", text
    ) and re.search(r";\s*$", text, re.M):
        return 0.8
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
    if not reader.file["types"]:
        return {"ok": False, "error": {"code": "noTypes"}}
    return {"ok": True, "file": reader.file}
