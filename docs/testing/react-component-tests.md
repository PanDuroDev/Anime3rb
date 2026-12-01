# React component tests

Anime3rb uses Vitest with jsdom and React Testing Library for browser-facing component tests. These tests run without starting Tauri, opening a native window, or contacting the live Anime3rb service.

## Commands

Install the repository dependencies once, then run:

```sh
npm ci
npm run test:components
```

For watch mode while editing tests:

```sh
npm run test:components:watch
```

The component suite also runs in the Windows build workflow on pull requests and pushes to `main`.

## Test conventions

- Put component tests beside the component as `*.test.tsx`; other TypeScript tests can use `*.test.ts`.
- Use the shared `render`, `screen`, and `userEvent` exports from `src/test/test-utils.tsx`.
- Prefer accessible queries such as `getByRole` and `findByRole`, and assert the behavior visible to a user rather than component internals.
- Use `findBy*` or `waitFor` for asynchronous UI changes. Keep fixtures deterministic and do not depend on live provider responses.
- Keep component tests focused. Existing Node and Rust tests remain separate; native end-to-end coverage is not part of this suite.

## Tauri boundary

`src/test/setup.ts` installs the centralized mocks for the Tauri APIs and plugins used by the frontend. Unexpected `invoke` calls reject by default, so a test must explicitly configure native results when it relies on them.

Add new Tauri API mocks in the setup module rather than creating component-specific replacements. A component may still mock its own application-level dependency when the behavior under test is the component's response to that dependency.

## Runtime compatibility

The selected Vitest and jsdom versions support the repository's Node 22 CI line and Node 24 local development. Use Node 22.15 or newer on Node 22, or Node 24 or newer.

## Accessibility coverage

Accessibility tests should query controls by role and accessible name, then assert user-facing state such as `aria-current`, `aria-pressed`, and dialog focus. Prefer semantic queries over implementation-specific selectors.

Use the [accessibility manual test checklist](./accessibility-manual-checklist.md) for keyboard-only and assistive-technology verification. jsdom tests verify DOM semantics and focus behavior; they do not replace testing in a real browser with a screen reader.
