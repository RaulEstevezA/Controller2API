"""What every framework's tests send and expect, from the plan: a body that fits an endpoint, the URL with samples in
its path, and the parts of an answer; the names, answers and limits every writer shares (web: core/generate/samples.ts)."""

from __future__ import annotations

import re

from .rules import broken_sample, number_sample, string_sample
from .text import encode_uri_component, js_string, sample_of


def value_sample(value: dict):
    """A sample of a value that keeps the rules it declares."""
    rules = value.get("rules")
    if value["kind"] == "string" or (value["kind"] is None and rules):
        return string_sample(rules)
    sample = sample_of(value["kind"])
    if isinstance(sample, (int, float)) and not isinstance(sample, bool):
        return number_sample(rules, sample)
    return sample


def text_sample(value: dict) -> str:
    """A sample of a value as the path or the query carries it."""
    return js_string(value_sample(value))


def body_fields(endpoint: dict, plan: dict) -> list[dict]:
    """The fields an endpoint's body holds: its type's, or the values that travel together in it."""
    body = endpoint["body"]
    if not body:
        return []
    if "fields" in body:
        return body["fields"]
    found = next((type_ for type_ in plan["types"] if type_["name"] == body["type"]), None)
    return found["fields"] if found else []


def json_name(plan: dict, name: str) -> str:
    """The name a field travels with in JSON: as declared, except in C#, whose serializer writes camelCase."""
    return name[0].lower() + name[1:] if plan["language"] == "csharp" else name


def broken_field(endpoint: dict, plan: dict) -> dict | None:
    """The first field of an endpoint's body whose rules can be broken, with a value that breaks them."""
    for field in body_fields(endpoint, plan):
        value = broken_sample(field.get("rules"), field["kind"])
        if value is not None:
            return {"name": json_name(plan, field["name"]), "value": value}
    return None


def sample_body(endpoint: dict, plan: dict) -> dict:
    """A body that fits an endpoint: a sample of each required field."""
    return {
        json_name(plan, field["name"]): value_sample(field)
        for field in body_fields(endpoint, plan)
        if not field["optional"]
    }


def sample_url(endpoint: dict) -> str:
    """The URL of an endpoint with samples in its path parameters and its required query values."""
    url = endpoint["fullPath"]
    for value in [item for item in endpoint["arguments"] if item["in"] == "path"]:
        url = url.replace("{" + value["name"] + "}", encode_uri_component(text_sample(value)), 1)
    query = [
        item
        for item in endpoint["arguments"]
        if item["in"] == "query" and not item["optional"] and item["type"] != "Pageable"
    ]
    if query:
        url += "?" + "&".join(f"{value['name']}={encode_uri_component(text_sample(value))}" for value in query)
    return url


def written_endpoints(endpoints: list[dict]) -> list[dict]:
    """The endpoints the layer writes: the ones the controller does not serve with its own HTTP."""
    return [endpoint for endpoint in endpoints if not endpoint["declared"]]


def snake(name: str) -> str:
    """`getBookByIsbn` → `get_book_by_isbn`."""
    name = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", name)
    name = re.sub(r"([A-Z])([A-Z][a-z])", r"\1_\2", name)
    return name.replace("-", "_").lower()


def pascal(name: str) -> str:
    """`book_controller` or `bookController` → `BookController`."""
    return "".join(part[0].upper() + part[1:] for part in re.split(r"[_\-\s]+", name) if part != "")


def lower_first(name: str) -> str:
    return name[0].lower() + name[1:]


def upper_first(name: str) -> str:
    return name[0].upper() + name[1:]


# The status of each domain error, and the title its problem detail says
ERROR_ANSWERS = {
    "notFound": {"code": 404, "title": "Not found"},
    "conflict": {"code": 409, "title": "It conflicts with the current state"},
    "validation": {"code": 422, "title": "The values break a rule"},
}

# The titles and details of the answers every framework writes by hand
ANSWERS = {
    "badRequest": {
        "title": "The request is not valid",
        "detail": "Malformed JSON, a value of the wrong type, an unknown field or a missing value",
    },
    "rule": {"title": "The values break a rule", "detail": "Some values of the body break a rule of its type"},
    "unauthorized": {"title": "No valid credentials", "detail": "Missing or invalid credentials"},
    "forbidden": {"title": "The credentials do not allow it", "detail": "The credentials do not allow this operation"},
    "tooLarge": {"title": "The body is too large", "detail": "The body may have 1048576 bytes at most"},
    "notFound": {"title": "Not found", "detail": "There is nothing at this address"},
    "method": {"title": "Method not allowed", "detail": "This address does not take that method"},
    "unexpected": {"title": "Something went wrong on the server", "detail": "The error was logged"},
}

# The largest body the API reads, in bytes
MAX_BODY_BYTES = 1048576

# The API key and JWT secret the generated tests use; never valid outside them
TEST_API_KEY = "test-api-key"
TEST_JWT_SECRET = "test-secret-with-at-least-32-bytes!"


def page_check(endpoint: dict) -> dict | None:
    """For an endpoint whose values all page a list: a URL that asks for ten times the largest page, and what the
    controller must get then (each start left out at its fallback, each size at its maximum). None for any other."""
    values = endpoint["arguments"]
    if not values or not all(value["in"] == "query" and value.get("page") for value in values):
        return None
    sizes = [value for value in values if value["page"]["maximum"] is not None]
    if not sizes:
        return None
    query = "&".join(f"{value['name']}={value['page']['maximum'] * 10}" for value in sizes)
    expected = [
        value["page"]["maximum"] if value["page"]["maximum"] is not None else value["page"]["fallback"]
        for value in values
    ]
    return {"url": f"{endpoint['fullPath']}?{query}", "expected": expected}
