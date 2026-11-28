# Verification

Producing files is not proof that they work. A framework and its options are shown as verified only after a generated project has been built, run and called with its own tools, in Docker.

The verification of the model-based projects that Controller2API wrote until November 2026 was removed with them. It comes back with the HTTP layer of each framework, built the same way:

- One container per toolchain (Python, Node, Java, PHP, .NET), so nothing but Docker is needed on the machine and the same runs work locally and in CI.
- Each run writes the HTTP layer over controllers with known answers, builds the project and runs its own tests: every route, the status code of each domain error, credentials missing or wrong, a role that is not allowed, an expired or badly signed token, unknown fields, a body too large, and a server error that reveals nothing internal.
- The whole chain is checked too: projects written by DB2CRUD and CRUD2Controller, with the HTTP layer of Controller2API on top, started and called.
- Every generated project's dependencies are audited, and an OWASP ZAP baseline scan runs against the started API.
