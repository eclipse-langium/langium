# Change Log of `langium-railroad`

## v4.5.0 (Dec. 2026)

* Add the `RailroadHoverProvider`, which shows the railroad diagram of a parser rule in hovers, and the new `createRuleDiagramSvg` function ([#2235](https://github.com/eclipse-langium/langium/pull/2235)).
* Fix several crashes and an endless recursion when rendering diagrams for incomplete or unusual grammars ([#2235](https://github.com/eclipse-langium/langium/pull/2235)).

## v2.1.0 (Nov. 2023)

New monorepo release.

## v2.0.0 (Aug. 2023)

### EcmaScript Modules (ESM)

This package is now compiling to ESM only, refer to [this changelog entry](https://github.com/eclipse-langium/langium/blob/main/packages/langium/CHANGELOG.md#ecmascript-modules-esm)

## v1.3.0 (Aug. 2023)

Initial release of the `langium-railroad` package. This package is in charge of generating SVG syntax diagrams for grammars.
