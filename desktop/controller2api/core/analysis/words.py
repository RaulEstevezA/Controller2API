"""Words of the names written in code, whatever their style: `findByEmail`, `find_by_email`, `FindByEmailAsync`
and `FIND_BY_EMAIL` all give `find by email`. Every rule that reads names compares these words, so the five
languages are read the same way (web: core/analysis/words.ts)."""

import re


def words(name: str) -> list[str]:
    """Splits a name into lower-case words, without a leading `$`, `_` or the `I` of an interface."""
    bare = re.sub(r"^[$_]+", "", name)
    bare = re.sub(r"^I(?=[A-Z][a-z])", "", bare)
    spaced = re.sub(r"([a-z\d])([A-Z])", r"\1 \2", bare)
    spaced = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1 \2", spaced)
    return [word.lower() for word in re.split(r"[\s_\-.]+", spaced) if word != ""]


def operation_words(name: str) -> list[str]:
    """The words of an operation name without the `Async` suffix of C#."""
    items = words(name)
    if len(items) > 1 and items[-1] == "async":
        items.pop()
    return items


def camel(items: list[str]) -> str:
    """Joins words back in camelCase, to compare a field name written in any style."""
    return "".join(word if index == 0 else word[0].upper() + word[1:] for index, word in enumerate(items))


def singular(word: str) -> str:
    """A plural word in its singular form, for the endings English names use."""
    if re.search(r"ies$", word) and len(word) > 4:
        return f"{word[:-3]}y"
    if re.search(r"(ss|sh|ch|x|z)es$", word):
        return word[:-2]
    if re.search(r"s$", word) and not re.search(r"(ss|us|is)$", word):
        return word[:-1]
    return word


# Words whose plural is the same word
SAME_PLURAL = {
    "data",
    "metadata",
    "news",
    "series",
    "species",
    "info",
    "information",
    "media",
    "equipment",
    "feedback",
    "status",
}


def plural(word: str) -> str:
    """A singular lower-case word in its plural form, to name the collections of an API (`category` → `categories`)."""
    if word in SAME_PLURAL:
        return word
    if word == "person":
        return "people"
    if word == "child":
        return "children"
    if re.search(r"[^aeiou]y$", word):
        return f"{word[:-1]}ies"
    if re.search(r"(s|x|z|ch|sh)$", word):
        return f"{word}es"
    return f"{word}s"


def kebab(items: list[str]) -> str:
    """Joins words in kebab-case, as the segments of a path are written (`order lines` → `order-lines`)."""
    return "-".join(items)


def pascal(items: list[str]) -> str:
    """Joins words in PascalCase (`order line` → `OrderLine`)."""
    return "".join(word[0].upper() + word[1:] for word in items)
