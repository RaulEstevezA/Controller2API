"""Reader of C# source: the namespace, the usings, and every class, interface, record, struct and enum with its
attributes, base types, properties, fields and method signatures. Bodies are skipped, never read
(web: core/importers/code/csharp.ts)."""

from __future__ import annotations

import re

from ...code.annotations import read_bracket_attributes
from ...code.lexer import C_LIKE, Cursor, LexerConfig, LexError, StringRule, Token, tokenize
from ...code.reader import position_at
from ...code.type_syntax import TypeSyntax, read_type

ID = "csharp"
LABEL = "C#"
EXTENSIONS = (".cs",)

# Raw string literals (C# 11), verbatim and interpolated strings
LEXER = LexerConfig(
    line_comments=C_LIKE.line_comments,
    block_comments=C_LIKE.block_comments,
    strings=(StringRule('"""', '"""', False, True), *C_LIKE.strings),
    string_prefixes=re.compile(r"^(\$@|@\$|\$+|@)"),
)

SYNTAX = TypeSyntax("<>", array_suffix=True, nullable_suffix=True)

MODIFIERS = {
    "public", "private", "protected", "internal", "file", "static", "readonly", "sealed", "abstract", "virtual",
    "override", "async", "partial", "new", "unsafe", "extern", "volatile", "const", "required",
}  # fmt: skip

# Parameter modifiers; `params` makes it take any number of values
PARAMETER_MODIFIERS = {"this", "ref", "out", "in", "params", "scoped", "readonly"}

# Return types a caller awaits
AWAITED = re.compile(r"^(System\.Threading\.Tasks\.)?(Task|ValueTask|IAsyncEnumerable)$")

TYPE_KEYWORDS = {"class": "class", "struct": "class", "interface": "interface", "enum": "enum", "record": "record"}


class _Prefix:
    def __init__(self, start: Token) -> None:
        self.annotations: list[dict] = []
        self.modifiers: set[str] = set()
        self.doc = start.doc
        self.start = start


class _Reader:
    def __init__(self, source: str, tokens: list[Token]) -> None:
        self.file: dict = {"module": "", "imports": [], "types": []}
        self.source = source
        self.cursor = Cursor(tokens)
        self.enclosing: list[str] = []

    def run(self) -> None:
        cursor = self.cursor
        while not cursor.done:
            if cursor.is_("using") and not cursor.is_("(", 1):
                self.using()
            elif cursor.is_("global") and cursor.is_("using", 1):
                cursor.next()
            elif cursor.is_("namespace"):
                cursor.next()
                self.file["module"] = self.qualified_name()
                # File-scoped (`namespace A;`) or block: either way its types are read as top-level ones
                if not cursor.eat(";"):
                    cursor.eat("{")
            elif not self.declaration(self.prefix()):
                cursor.next()

    def using(self) -> None:
        """`using A.B;`, `using static A.B;` and `using Alias = A.B;` keep the namespace or type used."""
        cursor = self.cursor
        cursor.next()
        cursor.eat("static")
        if cursor.is_ident() and cursor.is_("=", 1):
            cursor.next()
            cursor.next()
        name = self.qualified_name()
        if name != "":
            self.file["imports"].append(name)
        cursor.skip_until([";"])
        cursor.eat(";")

    def qualified_name(self) -> str:
        cursor = self.cursor
        name = cursor.next().value if cursor.is_ident() else ""
        while cursor.is_(".") and cursor.is_ident(1):
            cursor.next()
            name += f".{cursor.next().value}"
        return name

    def prefix(self) -> _Prefix:
        cursor = self.cursor
        start = cursor.peek() or cursor.next()
        prefix = _Prefix(start)
        while True:
            if cursor.is_("["):
                prefix.annotations.extend(read_bracket_attributes(cursor, self.source))
            elif cursor.value() in MODIFIERS and cursor.peek() is not None and cursor.peek().kind == "ident":
                prefix.modifiers.add(cursor.next().value)
            else:
                return prefix

    def type_parameters(self) -> list[str]:
        """`<T, ID>` gives `['T', 'ID']`; variance markers (`in`, `out`) are skipped."""
        cursor = self.cursor
        names: list[str] = []
        if not cursor.eat("<"):
            return names
        while not cursor.done and not cursor.is_(">"):
            if cursor.is_("["):
                read_bracket_attributes(cursor, self.source)
            cursor.eat("in")
            cursor.eat("out")
            if cursor.is_ident():
                names.append(cursor.next().value)
            cursor.skip_until([",", ">"])
            cursor.eat(",")
        cursor.eat(">")
        return names

    def declaration(self, prefix: _Prefix) -> bool:
        cursor = self.cursor
        keyword = cursor.value()
        if keyword == "record" and (cursor.is_("class", 1) or cursor.is_("struct", 1)):
            cursor.next()
        elif keyword not in TYPE_KEYWORDS or not cursor.is_ident(1):
            return False
        if keyword != "record":
            keyword = cursor.value()
        cursor.next()
        type_ = {
            "name": cursor.next().value,
            "kind": TYPE_KEYWORDS[keyword],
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
        # Records list their properties in the header; classes may take a primary constructor there (C# 12)
        if cursor.is_("("):
            self.primary_constructor(type_)
        if cursor.eat(":"):
            while True:
                supertype = read_type(cursor, SYNTAX)
                if supertype:
                    type_["supertypes"].append(supertype)
                # A record passes arguments to its base: `record B(int X) : A(X)`
                if cursor.is_("("):
                    cursor.skip_group()
                if not cursor.eat(","):
                    break
        # `where T : class` constraints
        while not cursor.done and not cursor.is_("{") and not cursor.is_(";"):
            cursor.next()
        self.file["types"].append(type_)
        if cursor.eat(";"):
            return True
        self.enclosing.append(type_["name"])
        if type_["kind"] == "enum":
            self.enum_body(type_)
        else:
            self.body(type_)
        self.enclosing.pop()
        return True

    def primary_constructor(self, type_: dict) -> None:
        """The parameters in a type header: the properties of a record, or the primary constructor of a class."""
        start = self.cursor.peek()
        source = {"line": start.line, "column": start.column}
        parameters = self.parameters()
        # The properties of a positional record are public and set by its constructor
        if type_["kind"] == "record":
            for parameter in parameters:
                type_["fields"].append(
                    {**parameter, "static": False, "public": True, "readonly": True, "source": source}
                )
        type_["methods"].append(
            {
                "name": type_["name"],
                "constructor": True,
                "parameters": parameters,
                "returns": None,
                "returnsText": "",
                "throws": [],
                "typeParameters": [],
                "annotations": [],
                "static": False,
                "private": False,
                "async": False,
                "source": source,
            }
        )

    def parameters(self) -> list[dict]:
        cursor = self.cursor
        parameters: list[dict] = []
        if not cursor.eat("("):
            return parameters
        while not cursor.done and not cursor.is_(")"):
            annotations: list[dict] = []
            while cursor.is_("["):
                annotations.extend(read_bracket_attributes(cursor, self.source))
            variadic = False
            while cursor.value() in PARAMETER_MODIFIERS and (cursor.is_ident(1) or cursor.is_("(", 1)):
                variadic = cursor.next().value == "params" or variadic
            type_start = cursor.index
            type_ = read_type(cursor, SYNTAX)
            type_text = cursor.text_between(self.source, type_start, cursor.index)
            if not cursor.is_ident():
                cursor.skip_until([","])
                cursor.eat(",")
                continue
            name = cursor.next().value
            if cursor.eat("="):
                cursor.skip_until([","])
            parameters.append(
                {"name": name, "type": type_, "typeText": type_text, "annotations": annotations, "variadic": variadic}
            )
            if not cursor.eat(","):
                break
        cursor.eat(")")
        return parameters

    def method(self, type_: dict, prefix: _Prefix, name: str, returns, returns_text: str, explicit: bool) -> dict:
        """The rest of a method or constructor signature, from its name; the body is skipped. A member without an
        access modifier is private in a class and public in an interface."""
        type_parameters = self.type_parameters()
        parameters = self.parameters()
        modifiers = prefix.modifiers
        access = next(
            (modifier for modifier in ("public", "internal", "protected", "private") if modifier in modifiers), None
        )
        is_private = not explicit and (
            access in ("private", "protected") or (access is None and type_["kind"] != "interface")
        )
        self.skip_member()
        return {
            "name": name,
            "constructor": returns is None,
            "parameters": parameters,
            "returns": returns,
            "returnsText": returns_text,
            "throws": [],
            "typeParameters": type_parameters,
            "annotations": prefix.annotations,
            "static": "static" in modifiers,
            "private": is_private,
            "async": "async" in modifiers or AWAITED.match(returns["name"] if returns else "") is not None,
            "source": {"line": prefix.start.line, "column": prefix.start.column},
        }

    def enum_body(self, type_: dict) -> None:
        cursor = self.cursor
        if not cursor.eat("{"):
            return
        while not cursor.done and not cursor.is_("}"):
            if cursor.is_("["):
                read_bracket_attributes(cursor, self.source)
                continue
            if cursor.is_ident():
                type_["enumValues"].append(cursor.next().value)
                if cursor.eat("="):
                    cursor.skip_until([",", "}"])
            else:
                cursor.next()
            cursor.eat(",")
        cursor.eat("}")

    def body(self, type_: dict) -> None:
        cursor = self.cursor
        if not cursor.eat("{"):
            return
        while not cursor.done and not cursor.is_("}"):
            if cursor.eat(";"):
                continue
            prefix = self.prefix()
            if self.declaration(prefix):
                continue
            self.member(type_, prefix)
        cursor.eat("}")

    def skip_member(self) -> None:
        cursor = self.cursor
        while not cursor.done and not cursor.is_(";") and not cursor.is_("{") and not cursor.is_("}"):
            if cursor.is_("(") or cursor.is_("["):
                cursor.skip_group()
            else:
                cursor.next()
        if cursor.is_("{"):
            cursor.skip_group()
        cursor.eat(";")

    def member(self, type_: dict, prefix: _Prefix) -> None:
        cursor = self.cursor
        source = {"line": prefix.start.line, "column": prefix.start.column}
        if any(cursor.is_(word) for word in ("~", "event", "delegate", "implicit", "explicit")):
            self.skip_member()
            return
        if cursor.is_(type_["name"]) and cursor.is_("(", 1):
            cursor.next()
            type_["methods"].append(self.method(type_, prefix, type_["name"], None, "", False))
            return
        type_start = cursor.index
        member_type = read_type(cursor, SYNTAX)
        type_text = cursor.text_between(self.source, type_start, cursor.index)
        if not member_type or not cursor.is_ident() or cursor.is_("this") or cursor.is_("operator"):
            self.skip_member()
            return
        name = cursor.next().value
        # Explicit interface implementation: `Task IRepository.SaveAsync(…)`
        explicit = False
        while cursor.is_(".") and cursor.is_ident(1):
            cursor.next()
            name = cursor.next().value
            explicit = True
        if cursor.is_("(") or cursor.is_("<"):
            type_["methods"].append(self.method(type_, prefix, name, member_type, type_text, explicit))
            return
        self.fields(type_, prefix, member_type, type_text, name, source)

    def fields(self, type_: dict, prefix: _Prefix, member_type: dict, type_text: str, first: str, source: dict) -> None:
        """A property (`{ get; set; }` or `=> …`) or one or more fields (`int a, b = 2;`)."""
        cursor = self.cursor

        def field(name: str) -> dict:
            value = {
                "name": name,
                "type": member_type,
                "typeText": type_text,
                "annotations": prefix.annotations,
                "static": "static" in prefix.modifiers or "const" in prefix.modifiers,
                "public": "public" in prefix.modifiers or type_["kind"] == "interface",
            }
            if "readonly" in prefix.modifiers or "const" in prefix.modifiers:
                value["readonly"] = True
            value["source"] = source
            return value

        if cursor.is_("{") or cursor.is_("=>"):
            property_ = field(first)
            if cursor.is_("{"):
                start = cursor.index
                cursor.skip_group()
                accessors = re.sub(
                    r"\b(private|protected)\s+(set|init)\b", "", cursor.text_between(self.source, start, cursor.index)
                )
                if not re.search(r"\b(set|init)\b", accessors):
                    property_["readonly"] = True
            else:
                property_["readonly"] = True
            type_["fields"].append(property_)
            if cursor.eat("=") or cursor.eat("=>"):
                cursor.skip_until([";"])
            cursor.eat(";")
            return
        name = first
        while True:
            type_["fields"].append(field(name))
            if cursor.eat("="):
                cursor.skip_until([",", ";"])
            if not (cursor.eat(",") and cursor.is_ident()):
                break
            name = cursor.next().value
        cursor.eat(";")


def detect(text: str) -> float:
    if re.search(r"^\s*namespace\s+[\w.]+\s*[;{]", text, re.M) and re.search(
        r"^\s*(global\s+)?using\s+[\w.]+\s*;", text, re.M
    ):
        return 0.95
    if re.search(r"\{\s*get;\s*(set;|init;)?\s*\}", text):
        return 0.9
    if re.search(r"^\s*(global\s+)?using\s+System(\.[\w.]+)?\s*;", text, re.M):
        return 0.9
    if re.search(r"^\s*namespace\s+[\w.]+\s*[;{]", text, re.M):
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
