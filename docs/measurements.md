# Measurements

"Tiny to run" is a core promise, so these numbers are tracked from the first milestone.

## 2026-12-12, milestone 1

`startServer` with the quickstart schema and a new SQLite file, run from source. Three runs each, on an
Intel i5-9300H with 12 GB of memory, Windows 11.

| Node | From process start to ready | Memory (RSS) after 3 idle seconds |
|---|---|---|
| 24.24.0 | 522 to 688 ms | 85 to 86 MB |
| 26.13.1 | 504 to 704 ms | 94 to 95 MB |

## 2026-12-12, milestone 2

The same method and computer, now with migrations, revisions and the deploy guard.

| Node | From process start to ready | Memory (RSS) after 3 idle seconds |
|---|---|---|
| 24.24.0 | 640 to 838 ms | 90 to 91 MB |
| 26.13.1 | 561 to 678 ms | 99 to 100 MB |

Both are about 5 MB higher than before. Node 24 also starts slower, but still within the proposed budget.

## 2026-12-13, milestone 3

The same method and computer, now with accounts and tokens.

| Node | From process start to ready | Memory (RSS) after 3 idle seconds | Highest during 10 logins at once | 3 seconds later |
|---|---|---|---|---|
| 24.24.0 | 560 to 652 ms | 85 to 90 MB | 162 to 167 MB | 91 to 96 MB |
| 26.13.1 | 543 to 578 ms | 96 to 97 MB | 171 to 172 MB | 103 MB |

Nothing grew when idle. Each password takes 16 MB to check and Node checks four at a time, so more logins at
once take longer instead of more memory. Ten took about 0.7 seconds. The process that was measured also sent the requests.

## 2026-12-13, milestone 4

### The built admin

`pnpm build` writes the admin to `packages/server/admin`: 18 files, 6.3 MB in all. Sizes gzipped with Node's zlib
at its default level, as a server would send them.

| What | When it's loaded | Size | Gzipped |
|---|---|---|---|
| Main JavaScript | Every visit | 591 kB | 177 kB |
| CSS | Every visit | 28 kB | 6.6 kB |
| Rich text editor | The first rich text field | 409 kB | 128 kB |
| Block editor | The first blocks field | 60 kB | 19 kB |
| Two small icon files | With the editors | 20 kB | 4.8 kB |
| All other icons | Only for an icon the admin doesn't include | 4.9 MB | 1.0 MB |
| Fonts (9 files, already compressed) | As text needs them | 297 kB | 297 kB |

All JavaScript together is 6.0 MB, 1.4 MB gzipped. Most of that is the full icon set, which is only fetched when a
schema names an icon outside the ones the admin includes. A first visit to a list loads 184 kB of gzipped
JavaScript and CSS, plus fonts.

### The server

The same method as before: `startServer` with the quickstart schema and a new SQLite file, run from source, three
runs each. This was measured on a different computer from the sections above, an Intel i7-1255U with Linux under
WSL2 on Windows, so its numbers can't be compared with theirs. Only Node 24.22.2 was measured, because Node 26 isn't
installed there. To compare like with like, the server ran with and without the built admin in place.

| Admin | From process start to ready | Memory (RSS) after 3 idle seconds |
|---|---|---|
| Not built | 259 to 290 ms | 120 to 124 MB |
| Built, not opened | 264 to 269 ms | 121 to 123 MB |
| Built, every file requested once | 265 to 279 ms | 121 MB before, 173 to 175 MB 3 seconds after |

The admin adds nothing to starting or idling: the server only reads its files when a browser asks for them. Serving
every file once, the 4.9 MB icon file included, raised memory by about 53 MB, which Node had not given back 3
seconds later. Idle memory here is about 30 MB higher than in the Windows measurements above, even without the
admin, so the 128 MB budget below should be measured again on one computer before it's agreed.

### After reading less per request

The server used to read `index.html` on every admin request and copy each file once more before sending it. Now it
reads `index.html` only for pages and sends the file as read. Measured the same way, on the same computer (Intel
i7-1255U, Linux under WSL2, Node 24.22.2), with the request script in the same process as the server:

| Server | RSS after 3 idle seconds | Every file requested once, 3 seconds later |
|---|---|---|
| Before (three runs) | 119 to 122 MB | 172 to 176 MB |
| After (six runs) | 122 to 125 MB | 143 to 168 MB |

The rise is smaller and varies more, because it depends on when V8 collects. It is garbage, not a leak: after the
fix, requesting every file ten times over climbs for the first two or three rounds and then stays level (168 MB and
196 MB in two runs), and a forced collection 3 seconds later doesn't lower RSS, because Node keeps the freed memory
for reuse instead of giving it back to the system.

## 2026-12-14, milestone 5

### The built admin

`pnpm build` now writes 31 files, 6.4 MB in all. Sizes gzipped with Node's zlib at its default level, as before. To
compare like with like, the milestone 4 code (commit `0632bab`) was built and measured the same way on the same day.

| What | When it's loaded | Size | Gzipped | Milestone 4, gzipped |
|---|---|---|---|---|
| Main JavaScript | Every visit | 511 kB | 154 kB | 178 kB |
| CSS | Every visit | 32 kB | 7.2 kB | 6.6 kB |
| Content type builder, with the schema parser and zod | Opening Content types | 142 kB | 42 kB | |
| Builder with what it shares | Opening Content types the first time | 219 kB | 65 kB | |
| All four settings screens, with what they share | Each as it's opened | 19 kB | 7.7 kB | |
| Rich text editor | The first rich text field | 409 kB | 128 kB | 128 kB |
| Block editor, with the sortable list it now shares with the builder | The first blocks field | 60 kB | 20 kB | 19 kB |
| All other icons | Only for an icon the admin doesn't include | 4.9 MB | 1.0 MB | 1.0 MB |

The builder and the settings screens are lazy chunks. The main chunk is 24 kB gzipped smaller than milestone 4's (and
26 kB smaller than the 180 kB it was earlier in this milestone): the slug fields imported `slugify` from
`@powcket/schema/validate`, which brought the schema parser and zod with it. `slugify` now comes from
`@powcket/schema/slug`, which has no zod, so the parser and zod (91 kB, 26 kB gzipped) load with the builder, the only
screen that parses a schema. The builder's 65 kB is its own 16 kB, the parser and zod, the sortable list (15 kB, which
the block editor also uses), the lock icons (4.4 kB) and three small shared files. Settings screens are 1 to 2 kB
each. A first visit to a list loads 162 kB of gzipped JavaScript and CSS, plus fonts.

### The server

The same method as before: `startServer` with the quickstart schema and a new SQLite file, run from source, three
runs each. This was measured on a different computer from the sections above, an Intel i7-1255U with Linux under
WSL2 on Windows, so its numbers can't be compared with theirs. Only Node 24.22.2 was measured, because Node 26 isn't
installed there. To compare like with like, the server ran with and without the built admin in place.

| Admin | From process start to ready | Memory (RSS) after 3 idle seconds |
|---|---|---|
| Not built | 259 to 290 ms | 120 to 124 MB |
| Built, not opened | 264 to 269 ms | 121 to 123 MB |
| Built, every file requested once | 265 to 279 ms | 121 MB before, 173 to 175 MB 3 seconds after |

The admin adds nothing to starting or idling: the server only reads its files when a browser asks for them. Serving
every file once, the 4.9 MB icon file included, raised memory by about 53 MB, which Node had not given back 3
seconds later. Idle memory here is about 30 MB higher than in the Windows measurements above, even without the
admin, so the 128 MB budget below should be measured again on one computer before it's agreed.

### After reading less per request

The server used to read `index.html` on every admin request and copy each file once more before sending it. Now it
reads `index.html` only for pages and sends the file as read. Measured the same way, on the same computer (Intel
i7-1255U, Linux under WSL2, Node 24.22.2), with the request script in the same process as the server:

| Server | RSS after 3 idle seconds | Every file requested once, 3 seconds later |
|---|---|---|
| Before (three runs) | 119 to 122 MB | 172 to 176 MB |
| After (six runs) | 122 to 125 MB | 143 to 168 MB |

The rise is smaller and varies more, because it depends on when V8 collects. It is garbage, not a leak: after the
fix, requesting every file ten times over climbs for the first two or three rounds and then stays level (168 MB and
196 MB in two runs), and a forced collection 3 seconds later doesn't lower RSS, because Node keeps the freed memory
for reuse instead of giving it back to the system.

## 2026-12-14, milestone 5

### The built admin

`pnpm build` now writes 31 files, 6.4 MB in all. Sizes gzipped with Node's zlib at its default level, as before. To
compare like with like, the milestone 4 code (commit `0632bab`) was built and measured the same way on the same day.

| What | When it's loaded | Size | Gzipped | Milestone 4, gzipped |
|---|---|---|---|---|
| Main JavaScript | Every visit | 511 kB | 154 kB | 178 kB |
| CSS | Every visit | 32 kB | 7.2 kB | 6.6 kB |
| Content type builder, with the schema parser and zod | Opening Content types | 142 kB | 42 kB | |
| Builder with what it shares | Opening Content types the first time | 219 kB | 65 kB | |
| All four settings screens, with what they share | Each as it's opened | 19 kB | 7.7 kB | |
| Rich text editor | The first rich text field | 409 kB | 128 kB | 128 kB |
| Block editor, with the sortable list it now shares with the builder | The first blocks field | 60 kB | 20 kB | 19 kB |
| All other icons | Only for an icon the admin doesn't include | 4.9 MB | 1.0 MB | 1.0 MB |

The builder and the settings screens are lazy chunks, so the main chunk only grew by 7 kB (2 kB gzipped), for the
routes and the Settings item. The builder's 39 kB is its own 16 kB, the sortable list (15 kB, which the block
editor also uses), the lock icons (4.4 kB) and three small shared files. Settings screens are 1 to 2 kB each. A first
visit to a list loads 188 kB of gzipped JavaScript and CSS, plus fonts.

### The server

The same method as milestone 4: `startServer` with the quickstart schema and a new SQLite file, run from source, on
the same computer (Intel i7-1255U, Linux under WSL2, Node 24.22.2), with the admin built. Runs of the milestone 4
code and this one took turns, four each. MB here is 1,000,000 bytes of RSS.

| Code | From process start to ready | RSS after 3 idle seconds | Every file requested once, 3 seconds later |
|---|---|---|---|
| Milestone 4 | 289 to 452 ms | 127 to 132 MB | 163 to 178 MB |
| Milestone 5 | 288 to 400 ms | 125 to 129 MB | 174 to 178 MB |

Six more runs of milestone 5 alone gave the same picture (ready in 290 to 480 ms, idle 125 to 131 MB). Following
other copies of the server (a check every 3 seconds in production) and the lock add nothing measurable when idle.
Both are a few MB above milestone 4's own section, measured on another day; the side by side runs show that this
comes from the computer, not the code.

## Proposed budgets

Not agreed yet. The admin adds static files and nothing to starting or idle memory. Serving its files raises
memory for a while: after a browser loads every file once, RSS stayed 20 to 45 MB above idle 3 seconds later on the
WSL2 computer above. That memory is reused for later requests rather than growing with them.

- Ready in under 1 second
- Under 128 MB of memory when idle

Install size has no budget yet, because nothing is packaged until milestone 8.
