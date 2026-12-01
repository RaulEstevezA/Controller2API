"""A JWT signed with HS256 for the ZAP scan: `python3 token.py <secret> <role>...`. Valid for an hour."""

import base64
import hashlib
import hmac
import json
import sys
import time


def part(value: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(value, separators=(",", ":")).encode()).rstrip(b"=").decode()


secret, *roles = sys.argv[1:]
body = f"{part({'alg': 'HS256', 'typ': 'JWT'})}.{part({'sub': 'scan', 'exp': int(time.time()) + 3600, 'roles': roles})}"
signature = hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest()
print(f"{body}.{base64.urlsafe_b64encode(signature).rstrip(b'=').decode()}")
