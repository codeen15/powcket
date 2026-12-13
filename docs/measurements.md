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

## Proposed budgets

Not agreed yet. They leave room for the admin, which adds static files but little memory.

- Ready in under 1 second
- Under 128 MB of memory when idle

Install size has no budget yet, because nothing is packaged until milestone 8.
