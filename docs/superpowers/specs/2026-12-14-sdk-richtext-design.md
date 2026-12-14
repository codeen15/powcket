# SDK rich text renderer: design

Approved in conversation on 2026-12-14 ("sounds right, run with it").

## Intent

The v1 design promised that "`@powcket/sdk/richtext` renders rich text to safe HTML". No milestone built it, so today
the only renderer is the example site's React component, which websites have to copy. Before 0.1.0 is published, a
website with rich text should work safely from the published packages alone, whatever framework it uses.

## Goals

- `@powcket/sdk/richtext` exports `toHTML(value)`, which returns an HTML string for any website (Astro, Svelte, Vue,
  plain HTML, React).
- `@powcket/sdk/react` gains `<RichText value={…} />`, which builds React elements from the same rules, so no HTML
  string is inserted into a React page.
- One link rule (`isAllowedLink`, exported from `@powcket/sdk/richtext`) used by the SDK, the admin's editor and the
  example site, instead of three copies.

## Rules (the same for both outputs)

- Value: the stored rich text document (`RichText` from `@powcket/schema`), or null or undefined. Empty gives `""` or
  nothing.
- Nodes the admin's editor writes (`apps/admin/src/fields/RichTextEditor.tsx`): paragraph → `p`; heading level 3 →
  `h3`, any other level → `h2`; bulletList → `ul`; orderedList → `ol`, with `start` only when it is a number other
  than 1; listItem → `li`; blockquote → `blockquote`; hardBreak → `br`; text.
- Marks: bold → `strong`, italic → `em`, link → `a href rel="noopener noreferrer nofollow"`. Marks wrap in the order
  stored, the first innermost.
- A link is kept only when its href is an `http(s)://` address, a `mailto:` address or a path starting with a single
  `/`. Otherwise only its text shows.
- All text and attribute values are escaped (`&`, `<`, `>`, `"`, `'`).
- A node or mark it doesn't know keeps its children's text, without markup, so content written by a newer editor still
  shows. A value that isn't a node, or a text node whose text isn't a string, is skipped.
- No dependencies. `toHTML` doesn't need React.

## Non-goals

- Custom rendering per node, CSS classes on tags, or options. Style the output through a wrapper element.
- Rendering nodes the editor can't write (images, tables, code).

## Approaches

1. **HTML string plus a React component, sharing one walker (chosen).** The string fits every framework, which is what
   the v1 design asked for. React gets elements, because inserting an HTML string into React is clumsier and easier to
   get wrong.
2. HTML string only. React sites would use `dangerouslySetInnerHTML`; safe if the string is, but it breaks React
   Server Component composition and invites copying the pattern with unsafe strings.
3. React component only (move the example's file). Leaves every other framework without a renderer, against the v1
   design.

## Builder's calls

- The walker turns a document into a small tree of `{ tag, attrs, children }` and strings; `toHTML` serializes it and
  `<RichText>` maps it to `createElement`. The tree is internal.
- The example's `lib/RichText.tsx` and its test go; its pages and the call-to-action block import from the SDK. The
  admin's editor imports `isAllowedLink` from the SDK (AGPL may use MIT; the reverse stays forbidden).
- Docs: `docs/sdk.md` "Rich text", the SDK README, and the CHANGELOG's 0.1.0 entry.
