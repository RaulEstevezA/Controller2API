"""Reader of Python source: the imports, the functions of the module, and every class with its decorators,
bases, docstring and fields. Protocols and abstract base classes are read as interfaces, and enumerations as
enums. Python marks blocks by indentation, so the reader works on logical lines (statements); bodies of
functions are skipped, never read (web: core/importers/code/python.ts)."""

from __future__ import annotations

import re

from ...code.annotations import read_at_annotation
from ...code.lexer import Cursor, LexerConfig, LexError, StringRule, Token, tokenize
from ...code.reader import position_at
from ...code.type_syntax import TypeSyntax, read_type

ID = "python"
LABEL = "Python"
EXTENSIONS = (".py", ".pyi")

LEXER = LexerConfig(
    line_comments=("#",),
    block_comments=(),
    strings=(
        StringRule('"""', '"""', True, True),
        StringRule("'''", "'''", True, True),
        StringRule('"', '"', True, False),
        StringRule("'", "'", True, False),
    ),
    string_prefixes=re.compile(r"^(rb|br|fr|rf|Rb|bR|[rbfuRBFU])"),
)

SYNTAX = TypeSyntax("[]", unions=True)

# Bases that make a class an enumeration (the standard library and Django's choices)
ENUM_BASES = {"Enum", "IntEnum", "StrEnum", "Flag", "IntFlag", "TextChoices", "IntegerChoices", "Choices"}

# Bases that make a class a contract to implement rather than code to run
INTERFACE_BASES = {"Protocol", "ABC"}

STATIC_DECORATORS = {"staticmethod", "classmethod"}

# Decorators that turn a method into a value read or written like a field: not an operation
PROPERTY_DECORATORS = re.compile(
    r"^(property|cached_property|functools\.cached_property|\w+\.(setter|getter|deleter))$"
)


class _Reader:
    def __init__(self, source: str, tokens: list[Token]) -> None:
        self.file: dict = {"module": "", "imports": [], "types": []}
        self.source = source
        self.tokens = tokens
        self.cursor = Cursor(tokens)

    def statement_end(self, start: int) -> int:
        """End (exclusive) of the logical line starting at `start`: brackets continue it across lines."""
        tokens = self.tokens
        depth = 0
        index = start
        while index < len(tokens):
            token = tokens[index]
            if index > start and depth == 0 and token.line_start:
                break
            if token.kind == "punct":
                if token.value in ("(", "[", "{"):
                    depth += 1
                elif token.value in (")", "]", "}"):
                    depth = max(0, depth - 1)
            index += 1
        return index

    def block(self, start: int, parent_column: int) -> list[tuple[int, int]]:
        """Statements of a block: those starting at the block's indentation, after `start`."""
        tokens = self.tokens
        statements: list[tuple[int, int]] = []
        if start >= len(tokens) or tokens[start].column <= parent_column:
            return statements
        column = tokens[start].column
        index = start
        while index < len(tokens):
            token = tokens[index]
            if token.line_start and token.column <= parent_column:
                break
            end = self.statement_end(index)
            if token.column == column:
                statements.append((index, end))
            index = end
        return statements

    def statements(self, statements: list[tuple[int, int]], outer: list[str], owner: dict | None = None) -> list[dict]:
        tokens = self.tokens
        types: list[dict] = []
        decorators: list[dict] = []
        for start, _end in statements:
            token = tokens[start]
            if token.value == "@":
                self.cursor.index = start
                decorator = read_at_annotation(self.cursor, self.source)
                if decorator:
                    decorators.append(decorator)
                continue
            following = tokens[start + 1] if start + 1 < len(tokens) else None
            is_function = token.value == "def" or (
                token.value == "async" and following is not None and following.value == "def"
            )
            if owner is None and not outer and is_function:
                self.file.setdefault("functions", []).append({**self.method(start, decorators), "static": True})
                decorators = []
                continue
            if token.kind == "ident" and token.value == "class" and following is not None and following.kind == "ident":
                types.extend(self.class_declaration(start, decorators, outer))
            elif owner is not None:
                self.class_member(owner, start, decorators)
            decorators = []
        return types

    def run(self) -> None:
        tokens = self.tokens
        index = 0
        top_level: list[tuple[int, int]] = []
        while index < len(tokens):
            end = self.statement_end(index)
            token = tokens[index]
            if token.value in ("import", "from"):
                self.import_statement(index, end)
            elif token.column == 1:
                top_level.append((index, end))
            index = end
        self.file["types"].extend(self.statements(top_level, []))

    def import_statement(self, start: int, end: int) -> None:
        """`import a.b` and `from a.b import c` keep the module (`a.b`), and the names taken from it."""
        tokens = self.tokens
        names: list[str] = []
        index = start + 1
        while index < end and tokens[index].value != "import":
            names.append(tokens[index].value)
            index += 1
        module = "".join(names)
        if module != "":
            self.file["imports"].append(module)
        if tokens[start].value != "from" or module == "":
            return
        index = start + 1 + len(names) + 1
        imported = self.file.setdefault("importedNames", {})
        while index < end:
            token = tokens[index]
            if token.kind == "ident" and token.value != "as":
                alias = tokens[index + 2].value if index + 2 < len(tokens) and tokens[index + 1].value == "as" else None
                imported[alias or token.value] = module
                index += 3 if alias else 1
            else:
                index += 1

    def class_declaration(self, start: int, decorators: list[dict], outer: list[str]) -> list[dict]:
        tokens = self.tokens
        cursor = self.cursor
        class_token = tokens[start]
        type_: dict = {
            "name": tokens[start + 1].value,
            "kind": "class",
            "abstract": False,
            "typeParameters": [],
            "supertypes": [],
            "annotations": decorators,
            "fields": [],
            "methods": [],
            "enumValues": [],
            "source": {"line": class_token.line, "column": class_token.column},
        }
        if outer:
            type_["outer"] = ".".join(outer)
        cursor.index = start + 2
        if cursor.is_("["):
            # Python 3.12 generic classes: class Repository[T, ID]:
            cursor.next()
            while not cursor.done and not cursor.is_("]"):
                if cursor.is_ident():
                    type_["typeParameters"].append(cursor.next().value)
                cursor.skip_until([",", "]"])
                cursor.eat(",")
            cursor.eat("]")
        if cursor.eat("("):
            while not cursor.done and not cursor.is_(")"):
                if cursor.is_ident() and cursor.is_("=", 1):
                    keyword = cursor.next().value
                    cursor.next()
                    if keyword == "metaclass" and cursor.value() == "ABCMeta":
                        type_["abstract"] = True
                    cursor.skip_until([","])
                else:
                    base = read_type(cursor, SYNTAX)
                    if base:
                        type_["supertypes"].append(base)
                    else:
                        cursor.next()
                cursor.eat(",")
            cursor.eat(")")
        base_names = [base["name"].split(".")[-1] for base in type_["supertypes"]]
        # Generic[T, ID] and Protocol[T] declare the type parameters of older code
        for base in type_["supertypes"]:
            if re.match(r"^(typing\.)?(Generic|Protocol)$", base["name"]):
                type_["typeParameters"].extend(arg["name"] for arg in base["args"])
        if any(base in ENUM_BASES for base in base_names):
            type_["kind"] = "enum"
        elif any(base in INTERFACE_BASES for base in base_names):
            type_["kind"] = "interface"
        if "ABC" in base_names:
            type_["abstract"] = True

        header_end = self.statement_end(start)
        body = self.block(header_end, class_token.column)
        if body and tokens[body[0][0]].kind == "string" and body[0][1] == body[0][0] + 1:
            type_["doc"] = tokens[body[0][0]].value.strip().split("\n")[0]
        nested = self.statements(body, [*outer, type_["name"]], type_)
        return [type_, *nested]

    def class_member(self, type_: dict, start: int, decorators: list[dict]) -> None:
        tokens = self.tokens
        cursor = self.cursor
        first = tokens[start]
        second = tokens[start + 1] if start + 1 < len(tokens) else None
        if first.value == "def" or (first.value == "async" and second is not None and second.value == "def"):
            if not any(PROPERTY_DECORATORS.match(decorator["name"]) for decorator in decorators):
                type_["methods"].append(self.method(start, decorators))
            return
        if first.kind != "ident" or first.value == "pass":
            return
        if type_["kind"] == "enum":
            if second is not None and second.value == "=" and not first.value.startswith("_"):
                type_["enumValues"].append(first.value)
            return
        if second is None or second.value not in (":", "="):
            return
        annotation = None
        type_text = ""
        if second.value == ":":
            cursor.index = start + 2
            type_start = cursor.index
            annotation = read_type(cursor, SYNTAX)
            type_text = cursor.text_between(self.source, type_start, cursor.index)
        # Names of the class itself, not of its values: dunders and ClassVar
        if first.value.startswith("__"):
            return
        type_["fields"].append(
            {
                "name": first.value,
                "type": annotation,
                "typeText": type_text,
                "annotations": decorators,
                "static": annotation is not None and re.match(r"^(typing\.)?ClassVar$", annotation["name"]) is not None,
                "source": {"line": first.line, "column": first.column},
            }
        )

    def method(self, start: int, decorators: list[dict]) -> dict:
        tokens = self.tokens
        cursor = self.cursor
        first = tokens[start]
        is_async = first.value == "async"
        cursor.index = start + (2 if is_async else 1)
        name = cursor.next().value
        is_static = any(decorator["name"] in STATIC_DECORATORS for decorator in decorators)
        parameters = self.parameters()
        # An instance or class method receives the object or the class first; callers never pass it
        if (
            not any(decorator["name"] == "staticmethod" for decorator in decorators)
            and parameters
            and parameters[0]["name"] in ("self", "cls")
        ):
            parameters.pop(0)
        returns = None
        returns_text = ""
        if cursor.eat("->"):
            type_start = cursor.index
            returns = read_type(cursor, SYNTAX)
            returns_text = cursor.text_between(self.source, type_start, cursor.index)
        return_name = returns["name"] if returns else ""
        return {
            "name": name,
            "constructor": name == "__init__",
            "parameters": parameters,
            "returns": returns,
            "returnsText": returns_text,
            "throws": [],
            "typeParameters": [],
            "annotations": decorators,
            "static": is_static,
            "private": name.startswith("_") and name != "__init__",
            "async": is_async or re.match(r"^(typing\.)?(Awaitable|Coroutine)$", return_name) is not None,
            "source": {"line": first.line, "column": first.column},
        }

    def parameters(self) -> list[dict]:
        """The parameters of a `def`, from its `(`. The bare `*` and `/` markers are not parameters."""
        cursor = self.cursor
        parameters: list[dict] = []
        if not cursor.eat("("):
            return parameters
        while not cursor.done and not cursor.is_(")"):
            variadic = cursor.eat("*")
            if variadic:
                cursor.eat("*")
            if not cursor.is_ident():
                cursor.skip_until([","])
                cursor.eat(",")
                continue
            name = cursor.next().value
            type_ = None
            type_text = ""
            if cursor.eat(":"):
                type_start = cursor.index
                type_ = read_type(cursor, SYNTAX)
                type_text = cursor.text_between(self.source, type_start, cursor.index)
            value = None
            if cursor.eat("="):
                value_start = cursor.index
                cursor.skip_until([","])
                value = cursor.text_between(self.source, value_start, cursor.index)
            parameter = {"name": name, "type": type_, "typeText": type_text, "annotations": [], "variadic": variadic}
            if value is not None:
                parameter["default"] = value
            parameters.append(parameter)
            if not cursor.eat(","):
                break
        cursor.eat(")")
        return parameters


def detect(text: str) -> float:
    if re.search(r"^\s*(from\s+[\w.]+\s+import\s+|import\s+[\w.]+\s*$)", text, re.M) and re.search(
        r"^\s*(class|def|async\s+def)\s+\w+", text, re.M
    ):
        return 0.95
    if re.search(r"^\s*class\s+\w+(\([^)]*\))?\s*:\s*$", text, re.M):
        return 0.85
    if re.search(r"^\s*(async\s+)?def\s+\w+\s*\(.*\)\s*(->\s*.+)?:\s*$", text, re.M):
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
    if not reader.file["types"] and not reader.file.get("functions"):
        return {"ok": False, "error": {"code": "noTypes"}}
    return {"ok": True, "file": reader.file}
