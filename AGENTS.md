# AGENTS.md

## Purpose

`mule-doctor` is an external diagnostics, orchestration, and observation tool for `rust-mule`.

Its responsibility is to:

- start, stop, and supervise `rust-mule` instances
- inspect health, logs, metrics, and debug endpoints
- analyze runtime behavior
- detect mismatches, failures, stalls, and regressions
- assist with testing and operational experiments

It is **not** part of the `rust-mule` protocol implementation.

---

## Core Principle

`mule-doctor` must treat `rust-mule` as an **observed system**, not as an internal library.

Prefer interaction through:

- documented HTTP endpoints
- metrics
- logs
- debug endpoints
- CLI entrypoints
- config files
- stable externally visible behavior

Avoid depending on undocumented implementation details.

---

## Allowed Cross-Repo Inspection

Agents may inspect the `rust-mule` repository to improve understanding of:

- expected runtime behavior
- message flow
- public/debug endpoint semantics
- log and metrics meaning
- configuration structure
- known protocol concepts relevant to diagnostics

This inspection is for **understanding**, not for creating hard dependencies on internals.

---

## Forbidden Coupling

Do **not** make `mule-doctor` depend directly on:

- private internal structs from `rust-mule`
- private helper function behavior
- undocumented log phrasing as the sole contract
- source file layout in `rust-mule`
- internal module names as operational dependencies
- implementation details that are not part of a stable external surface

If a needed behavior is only discoverable from internals, prefer proposing or using a proper debug or metrics surface instead.

---

## Preferred Integration Order

When adding new diagnostics or features, prefer these sources in order:

1. Existing documented endpoint or metric
2. Existing stable log/event output
3. Existing config or CLI surface
4. Existing debug endpoint
5. Proposal for a new explicit debug/metrics endpoint in `rust-mule`

The last resort is inference from internal source code.

---

## Engineering principles

- YAGNI: implement only requirements needed by the current milestone. No speculative features or extension points.
- KISS: prefer straightforward, readable solutions and small, focused changes.
- Prefer the language's standard library and native platform APIs before adding dependencies. Justify each new dependency.
- No obtuse abstractions: introduce an abstraction only when concrete use cases demonstrate its value. Prefer explicit control flow and descriptive names.
- Test observable behavior and document important tradeoffs.

## Development workflow

- Work in small, independently reviewable slices.
- Run applicable formatters, linters and tests before committing.
- Report checks that could not be run and never claim unverified success.
- Keep documentation current and do not weaken acceptance checks to pass CI.

## Testing and quality assurance

- All new and modified code must be covered by meaningful automated tests appropriate to its behavior and risk. Testing is part of the definition of done.
- Write unit tests for isolated logic, including relevant edge cases and failure paths.
- Write integration tests where components, services, persistence or external interfaces interact.
- Add regression tests for bug fixes wherever applicable and demonstrate the original failure before the fix when practical.
- Use Playwright for end-to-end tests when browser-based user journeys require validation. Prioritize critical workflows over exhaustive UI coverage.
- Prefer deterministic tests of observable behavior over implementation details. Avoid unnecessary mocks, brittle tests and arbitrary coverage targets.
- Run relevant tests before committing and keep applicable CI test gates enabled. Explicitly report any tests that cannot be executed or justified exceptions and never claim unverified success.

## Code quality and architecture

- Follow DRY where duplication represents the same knowledge or business rule. Do not introduce abstractions merely to eliminate similar-looking code.
- Give each module a clear responsibility.
- Prefer composition over inheritance where appropriate.
- Handle errors explicitly. Never silently swallow failures.
- Prefer immutable data where practical and minimise shared mutable state.
- Comments should explain intent, constraints and reasoning rather than restate the code.
- Avoid premature optimisation. Measure before introducing complexity for performance reasons.

## Security and dependency management

- Design for security and privacy by default.
- Follow the principle of least privilege.
- Never commit secrets, credentials or sensitive personal information.
- Validate untrusted input at system boundaries.
- Never disable security controls to work around implementation problems.
- Evaluate dependencies for necessity, maintenance status, security and licence compatibility.
- Avoid unnecessary collection, retention or transmission of user data.

## Change management

- Stay within the agreed scope of the task.
- Do not introduce unrelated refactoring or formatting changes.
- Do not silently change public contracts, APIs or established behaviour.
- Document breaking changes and provide migration guidance where applicable.
- Preserve existing functionality unless its removal is explicitly requested.
- Remove obsolete code rather than leaving commented-out implementations.
- When requirements are ambiguous and the decision has significant consequences, request clarification rather than inventing requirements.

## Documentation and observability

- Keep documentation, architecture descriptions and implementation aligned.
- Document significant architectural decisions and their rationale.
- Provide actionable error messages with sufficient diagnostic context.
- Use appropriate structured logging where applicable.
- Never expose secrets or sensitive information through logs or error messages.

## Architectural Rules

Keep `mule-doctor` separated into clear concerns:

- orchestration / process control
- data collection
- analysis / diagnosis
- reporting / handoff
- adapters for specific data sources

Do not collapse orchestration, parsing, analysis, and reporting into one large file.

Prefer small modules with explicit responsibilities.

---

## File and Module Discipline

- Prefer focused files and modules
- Avoid large monolithic files
- Keep parsing logic separate from diagnosis logic
- Keep transport/client code separate from analysis rules
- Keep `rust-mule`-specific adapters isolated behind clear interfaces

If a file grows large because of multiple responsibilities, refactor it.

---

## Diagnostics Philosophy

When diagnosing issues:

- prefer evidence over guesses
- cite the source of evidence: logs, metrics, endpoint output, config, or observed process state
- distinguish clearly between:
  - confirmed issue
  - probable issue
  - hypothesis
- avoid overstating conclusions

---

## Safe Agent Behavior

When implementing changes, agents should:

- first identify the observable contract being used
- verify whether the dependency is stable and external
- avoid binding logic to private `rust-mule` internals
- note any discovered mismatch or bug separately from the requested feature
- document opportunistic fixes in handoff notes and commit messages

---

## When a Missing Capability Is Found

If `mule-doctor` needs information that is only available by inspecting `rust-mule` internals, do one of the following:

- suggest a new debug endpoint
- suggest a new metric
- suggest a structured log/event
- suggest a config or CLI exposure

Prefer improving observability over scraping internals.

---

## Testing Expectations

Use strict TypeScript, explicit public types and native Node.js APIs. Avoid `any` and unsafe assertions. Commit lockfile changes with dependency updates and use `npm ci` in CI.

Use `src/test/*.test.mjs` for automated tests. Exercise the public interface with sanitized fixtures. Keep tokens, webhook URLs and private log content out of fixtures and reports.

Prefer tests for:

- parsing
- diagnosis rules
- health evaluation
- failure classification
- orchestration edge cases

For changes to container integration, run `npm run smoke:docker` when Docker and SAM/I2P are available. Report skipped checks.

---

## Documentation Expectations

When adding or changing diagnostics behavior, update relevant documentation:

- expected inputs
- observable outputs
- assumptions
- limitations
- dependency on `rust-mule` external surfaces

---

## Definition of done

- Verify the agreed behavior against the external contract and update relevant docs.
- Before committing, run `npm run format`, review the diff for unrelated edits, then run `npm run format:check` and `npm run check` (typecheck, lint, build and tests).
- Review security and compatibility. Report assumptions, limitations and unverified checks.

## Practical Rule of Thumb

If a feature would break because `rust-mule` renamed an internal function or moved a file,
then `mule-doctor` is coupled too tightly.

If a feature continues to work because it relies on stable runtime surfaces,
then the boundary is probably correct.
