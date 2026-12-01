# Verification

Producing files is not proof that they work. A framework and its options are shown as verified only after a generated project has been built, tested, started and scanned with its own tools, in Docker. How to run it: [verification/README.md](../verification/README.md).

- One container per toolchain (Python, Node, Java, PHP, .NET), so nothing but Docker is needed on the machine.
- **Every framework with every authentication and every validation level** (72 projects): the HTTP layer is written over controllers with known answers, with the minimal application, and its own tests run: every route, the status of each domain error, credentials missing or wrong, a role that is not allowed, an expired or badly signed token, unknown fields, a value that breaks a rule of the DTO, malformed JSON, a body too large, and a server error that reveals nothing internal.
- **The whole chain**, once per framework: a project DB2CRUD wrote, the controllers CRUD2Controller wrote over it with its `controller-contract.json`, and the HTTP layer of Controller2API over those, built and tested over the real controllers' code. Not read yet, and so left out of the chain: `Patch<T>` fields in Java updates, and an Eloquent model as a request body.
- **Dependencies are audited** in every project (`pip-audit`, `npm audit`, `composer audit`, `dotnet list package --vulnerable`).
- **An OWASP ZAP API scan** runs against the started API of one project per framework and of every chain, from its `openapi.json`, with valid credentials. Any warning fails, except what `verification/zap_check.py` allows, each with its reason.

Verified on 2026-12-01: the 72 projects and the 8 chains.
