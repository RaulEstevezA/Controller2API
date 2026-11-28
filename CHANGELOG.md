# Changelog

Notable changes to Controller2API, the web and the desktop version together. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/). Desktop releases will be tagged `v<version>` and published on [Releases](https://github.com/RaulEstevezA/Controller2API/releases).

## [Unreleased]

Nothing has been published yet. Until November 2026 this repository turned data models into whole API projects (as Model2API); that role now belongs to [DB2CRUD](https://github.com/RaulEstevezA/DB2CRUD) and [CRUD2Controller](https://github.com/RaulEstevezA/CRUD2Controller), and Controller2API is being rebuilt to write only the HTTP layer of existing controllers.

### Added

- Web and desktop: the screen of the tool, taken from CRUD2Controller: the presentation, the Controllers, Endpoints and Project panes, the links and the footer, in English and Spanish.
- Web: the fade of the website when the page opens or closes and when the language changes, with the header and the footer kept still, and the folded lists opening and closing smoothly; nothing moves with reduced motion.
- New icon: a controller that opens into its routes, the mirror of CRUD2Controller's.
- CI fails on known vulnerabilities in the web and desktop dependencies.

### Removed

- Reading data models, proposing resources from them, persistence, and the generators of Ktor, Axum and Vapor, with their shared cases and their Docker verification.

[Unreleased]: https://github.com/RaulEstevezA/Controller2API/commits/main
