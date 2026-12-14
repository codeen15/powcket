# Menu groups

This builds on the v1 design (`2026-12-12-powcket-v1-design.md`) and the builder design (`2026-12-13-milestone-5-builder-and-settings-design.md`), which still hold except where this one says otherwise. Today the left menu lists every collection, then every singleton, in schema order.

**Status:** draft, waiting for approval.

## Intent

Owners put collections and singletons into groups that open and close in the left menu, so a large project has a short menu.

**Why:** the TM R&D project has 20 types in the menu. Three of them (Insights, Insight categories, Insight pages) are parts of one thing, and nothing shows that.

## Decided by you

- Types that belong together sit in one expandable group in the left menu.
- Groups are their own list, each with its own name and icon, and are dragged into order. (Option 2 below.)

Everything else is my call. The ones most worth checking are under "Calls to check".

## Goals

- Create, rename, reorder and delete groups, give each an icon, and choose and order the types in it, all in Content types.
- A group can hold collections and singletons together.
- The left menu shows the groups, and remembers which ones each person has open.
- The label set in Content types is what the whole admin shows.
- The groups are in `powcket.schema.ts`, so they are committed, deployed and pulled like the rest of the schema.

## Non-goals

- Groups inside groups.
- Grouping blocks. They aren't in the left menu.
- Hiding types from some people. A group is about order, not permission.
- Grouping Media, Content types, Releases or Settings.

## Anti-goals (it has failed if)

- A type can't be reached from the left menu, because of a group or a mistake in one.
- Changing the menu changes content, the API, an address, or the SDK's types.
- Deleting a group deletes the types in it.
- A menu made in production is lost at the next deploy without anyone being told.

## Approaches considered

| Approach | Trade-off | Result |
|---|---|---|
| A group name on each type (`group: "Insights"`) | Least to build and nothing to manage. But there's no place for an icon, the order follows the types, and a rename touches every type | Recommended by me, not picked |
| Groups as their own list | Icons, free order, one place to rename, and empty groups. More to build, and one more thing to manage | **Picked by you** |

## The schema file

A new optional list next to `collections`, `singletons` and `blocks`:

```ts
menu: [
  { label: "Insights", icon: "lightbulb", items: ["insights", "insightCategories", "insightPages", "videos"] },
  { label: "Pages", icon: "files", items: ["homePage", "aboutPage", "contactPage"] },
]
```

- `label` is required, has 1 to 60 characters, and no two groups share one. `icon` is optional, with a folder as the default. `items` holds names of collections and singletons, which already never share a name.
- The order of the list is the order in the menu, and so is the order of `items`.
- The schema isn't valid, with a message that names the problem, when an item doesn't exist or is in two places.
- Groups have no ids. Nothing is stored under a group, so nothing has to be recognised after a rename.

## The left menu

```
▾ Insights
    All insights
    Insight categories
    Insight pages
▸ Pages
▸ People & careers

Collections
  Solutions
Singletons
  Site settings
```

- Groups come first, in their order. Types in no group follow under Collections and Singletons, as today. A heading with nothing under it isn't shown, and neither is a group with no types.
- A project without groups looks exactly as it does now.
- The whole group row is a button that opens and closes it, with the group's icon, its name and an arrow. Its types are indented under it and keep their own icons. Long names stay on one line with "…", as the rest of the menu does.
- Groups start closed. Going to a type opens its group. A person can close it again, and then the row is marked as the one with the current page.
- What is open is remembered in the browser, by label. After a rename the group starts closed again.
- It works with the keyboard, and screen readers hear whether a group is open.
- The admin's first page is the first type in the menu, so it follows the groups.

## Content types

**Menu groups**, a new entry at the top of the left column, opens a panel in place of the fields and settings:

```
Menu groups                                    [+ New group]

⠿ 💡 Insights                                    [⋯ Delete]
     ⠿ All insights            ×
     ⠿ Insight categories      ×
     [+ Add types]
⠿ 📄 Pages
     ...

Not in a group: Solutions, Site settings
```

- Groups, and the types in a group, are dragged or moved with the keyboard, with the same parts as the field list.
- **Add types** lists every collection and singleton. One that is already in another group says which, and choosing it moves it here.
- **×** takes a type out of the group. Deleting a group leaves its types in no group. Neither touches the types themselves, so neither asks for confirmation.
- A type's own settings get a **Menu group** choice: None, any group, or New group. It puts the type at the end of that group.
- Renaming a type keeps it in its group, and deleting a type takes it out.
- These are unsaved changes like any other: the same Save bar, summary, lock in production and warning when leaving. The summary has one line, "Change the menu groups", and it never counts as deleting content.

## The label fix

Content types has a Label for types and fields, but the left menu, lists, entry editors and pickers show the name in code instead. They will show the label, and fall back to the name in words when there is none, as the builder already does. This is its own commit, because it's a bug that exists without groups.

## Keeping it in step

- **Comparing schemas:** a different `menu` is a change that only affects how the admin shows things, like an icon. Items are compared by the types' ids, so renaming a type isn't also a change to the menu.
- **`powcket pull`:** the menu is merged as one piece. If only one side changed it, that side wins. If both did, `pull` stops and shows both, and `--prefer` decides, as for a field. Types that one side deleted are dropped from the result.
- **Other commands:** `check` and `apply` report the change. `types` writes the menu along with the rest, and the SDK ignores it.

## Testing

- Schema package: what is valid, comparing (including a renamed type), and merging with each side changed, both changed, and a deleted type.
- Server: applying and pulling a menu on SQLite and PGlite, writing the file, and no change to content.
- Admin: the menu with and without groups, opening and remembering, the current group, every builder action, and labels in each place that shows them.
- End to end: make a group, save it, see it in the menu, use it with the keyboard. The accessibility check runs on the menu and the panel, light and dark, and both get screenshots for the docs.

## Docs

`docs/schema.md` (the `menu` list), `docs/content-types.md` (the panel), and `CHANGELOG.md`.

## Calls to check

1. **Groups sit above types that have no group.** My earlier sketch had it the other way round. This way the menu you arranged comes first, and a new type shows up below it until you place it.
2. **Groups start closed**, and only the one you're working in opens.
3. **The menu merges as one piece in `powcket pull`.** Two people rearranging it in different places have to pick one version. Merging group by group could put a type in two groups, and this should be rare.
4. **The menu is the same for everyone.** Only which groups are open differs per person.

## Afterwards: the TM R&D project

Once this is built, I'd set up `tmrnd-site` like this, and you can drag it around from there:

| Group | Types |
|---|---|
| Insights | Insights (labelled "All insights"), Insight categories, Insight pages, Videos, Videos page |
| Solutions | Solutions (labelled "All solutions"), Solution areas |
| Centres of Excellence | Centres of excellence (labelled "All centres"), Research centres, Centres page |
| People & careers | People, Jobs, Departments, Careers page |
| Pages | Home page, About page, Sustainability page, Contact page |
| Site | Shared sections, Site settings |

That is 6 rows in place of 20.
