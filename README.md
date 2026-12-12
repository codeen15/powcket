# powcket

A small, self-hosted headless CMS with a fully typed SDK. Early development, not ready for use.

## Development

Needs Node 24 or newer and pnpm.

```
pnpm install
pnpm check                          # types and tests
node examples/quickstart/main.ts    # create, publish and query content through the SDK
```

Tests run on SQLite and on an in-process Postgres. Set `TEST_DATABASE_URL` to also use a real Postgres server.

The server has no authentication yet, so it only accepts connections from your own computer.

## License

The server and admin are licensed under [AGPL-3.0](LICENSE). The packages you import into your own
projects, `@powcket/sdk` and `@powcket/schema`, are MIT licensed.
