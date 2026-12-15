# Hosting

powcket only listens to your own computer unless you change that. To let others reach it, put it behind a
proxy that handles HTTPS, such as Caddy or nginx:

```
powcket start --public-url https://cms.example.com --trust-proxy
```

- `--public-url` is the address people use. powcket needs a domain of its own, not a path on another one.
- `--trust-proxy` tells visitors apart by the address your proxy adds to `X-Forwarded-For`. Without it, all
  visitors look like one, and someone guessing passwords can block everyone from logging in for 15 minutes.
  Caddy adds that address by itself. nginx needs
  `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, or visitors can make one up.
- `--host 0.0.0.0` is only needed if the proxy runs on another computer or in another container. Make sure
  that only the proxy can reach powcket's port, because anyone else could make up their address too.
- **Limit connections in the proxy.** powcket ends a connection on which nothing arrives for a minute, or whose
  visitor stops reading an answer for 10 minutes, but it doesn't limit how many connections one visitor opens.
  Behind a proxy, every connection comes from the proxy, so the proxy is where that limit can tell visitors apart.

These can also be set as `POWCKET_HOST`, `POWCKET_PUBLIC_URL` and `POWCKET_TRUST_PROXY=1`.

## Settings

Every setting can be given as an option or as an environment variable. An option wins.

| Option | Environment variable | Default |
|---|---|---|
| `--database` | `DATABASE_URL` | A SQLite file at `./powcket-data/data.db`. A `postgres://` address uses PostgreSQL |
| `--port` | | 4400 |
| `--host` | `POWCKET_HOST` | `127.0.0.1` |
| `--public-url` | `POWCKET_PUBLIC_URL` | Not set |
| `--trust-proxy` | `POWCKET_TRUST_PROXY=1` | Off |
| `--files` | `POWCKET_FILES` | Next to the database, see [Files](files.md#where-files-are-kept) |
| `--max-upload` | `POWCKET_MAX_UPLOAD` | 50, in MB |

## Deploying

1. Commit `powcket.schema.ts` with the rest of your project, and add `powcket` to it with `npm install powcket`, so
   every deploy runs the version you chose.
2. In CI, run `npx powcket check`. It fails if applying the schema file would be refused, and changes nothing.
3. On the server, run `npx powcket start` with the options above. It applies the schema file to the database, then runs
   the server. It is safe to run on every deploy, because it refuses a change that would delete content.

A website made with [the website builder](website.md) is deployed on its own, to any host for static websites. See
[Build](website.md#build).
4. Back up the database, and the files too if they are on disk: neither is complete without the other. See
   [Files](files.md#where-files-are-kept).
5. If owners change content types in production, run `powcket pull` before the next deploy. See
   [Changing content types](content-types.md#in-production).

`/api/health` answers `{"data":"ok"}` without a token, which is what a health check needs. Several copies of the server can
share one PostgreSQL database, but they need [S3 or a folder they share](files.md#where-files-are-kept) for files.

To move to a newer version of powcket, see [Upgrading](upgrading.md).
