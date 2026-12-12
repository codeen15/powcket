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

## Proposed budgets

Not agreed yet. They leave room for the admin, which adds static files but little memory.

- Ready in under 1 second
- Under 128 MB of memory when idle

Install size has no budget yet, because nothing is packaged until milestone 8.
