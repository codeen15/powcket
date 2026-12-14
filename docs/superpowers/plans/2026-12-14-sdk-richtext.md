# SDK rich text renderer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `@powcket/sdk/richtext` (`toHTML`, `isAllowedLink`) and `<RichText>` in `@powcket/sdk/react`, and use them in the example and the admin.

**Architecture:** One internal walker turns a rich text document into a tree of `{ tag, attrs, children }` and strings. `toHTML` serializes the tree with escaping; `<RichText>` maps it to React elements.

**Tech Stack:** TypeScript 7, Vitest 5, React 19 (optional peer).

**Spec:** docs/superpowers/specs/2026-12-14-sdk-richtext-design.md

## Global Constraints

- The SDK has no runtime dependencies besides React in `./react` (`packages/sdk/test/client.test.ts`).
- MIT packages never import AGPL code; the admin (AGPL) may import the SDK.
- Every SDK entry has a `publishConfig.exports` twin pointing at `dist/` (`packages/server/test/packing.test.ts`).
- Nothing is published.

## Review Focus

- A link href like `javascript:alert(1)`, `//evil.example`, `/\evil.example` or `data:` is dropped; its text stays.
- Text and attribute values containing `<`, `&`, `"` or `'` come out escaped in `toHTML`.
- An unknown node or mark keeps its text; a non-node value is skipped; an empty value renders nothing.
- `toHTML` and `<RichText>` produce the same markup for the same document.
- A heading with a missing or odd level renders as `h2`.

---

### Task 1: `@powcket/sdk/richtext`

**Files:** Create `packages/sdk/src/richtext.ts`, `packages/sdk/test/richtext.test.ts`. Modify `packages/sdk/package.json` (exports `./richtext` and its publishConfig twin).

**Produces:** `toHTML(value: RichText | null | undefined): string`, `isAllowedLink(address: string): boolean`, and internal `toTree(value): Tree[]` with `type Tree = string | { tag: string; attrs: Record<string, string | number>; children: Tree[] }`.

- [ ] Write tests: the example's five rich-text cases (`examples/next-site/test/rich-text.test.tsx`) as `toHTML` cases (`<br>` instead of `<br/>`), plus: `"` and `'` and `&` escaped in text and href; heading without level → `h2`; `start: 1` omitted.
- [ ] Run them, see them fail. Implement. Run, see them pass. Commit.

### Task 2: `<RichText>`, use it everywhere, docs

**Files:** Modify `packages/sdk/src/react.ts`, `packages/sdk/test/react.test.ts`, `apps/admin/src/fields/RichTextEditor.tsx`, `apps/admin/package.json`, `examples/next-site/{app/news/[slug]/page.tsx,blocks/RichText.tsx,blocks/CallToAction.tsx}`, `docs/sdk.md`, `packages/sdk/README.md`, `CHANGELOG.md`. Delete `examples/next-site/lib/RichText.tsx` and `examples/next-site/test/rich-text.test.tsx`.

- [ ] Test: `renderToStaticMarkup(<RichText value={doc} />)` equals `toHTML(doc)` for the full-document case (normalising `<br/>`), and is `""` for null.
- [ ] Implement `RichText({ value })` in react.ts with `createElement` over `toTree`. No hooks.
- [ ] Switch the example and the admin to the SDK's exports. `pnpm check` and `pnpm --filter next-site e2e` pass.
- [ ] Docs. Commit.
