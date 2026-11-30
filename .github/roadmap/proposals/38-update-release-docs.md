# Update README and CHANGELOG for the current release

## Goal
Bring project documentation into alignment with the actual v0.3.6 application, supported platforms, build outputs, and current feature set.

## User benefit
Prevents users and contributors from following obsolete version, build, or feature instructions.

## Proposed scope
- Update version references and release history using the actual published v0.3.6 release.
- Document verified Windows and Android build/release artifacts and current limitations.
- Align feature descriptions with the current application behavior and explicitly identify unsupported or intentionally excluded features.
- Review contributor setup, development commands, and known platform caveats against the current repository.

## Explicit non-goals
- Do not change application code, package versions, release workflows, or dependencies.
- Do not claim Linux, macOS, or iOS builds are supported before their platform PRs are complete.
- Do not document planned features as if they already exist.

## Acceptance criteria
- [ ] README version and installation/build guidance match the current release.
- [ ] CHANGELOG includes the correct release entry and does not invent changes.
- [ ] Android artifact signing status is described accurately until production signing is implemented.
- [ ] Supported and unsupported platforms are stated precisely.
- [ ] Documented commands are checked against current package scripts and workflows.

## Dependencies and coordination
Can be prepared independently, but coordinate wording with Android signing and cross-platform build PRs so release claims remain accurate.

## Work constraints
- Inspect current code, workflows, open PRs, and relevant official platform documentation before implementation.
- Preserve behavior and existing platform support.
- Keep each platform/module responsibility isolated and avoid unrelated workflow edits.
- Report the exact build targets and environments that were actually tested.
- Do not merge without explicit maintainer approval.

## PR type
Planning-only proposal. It contains no application or build implementation.
