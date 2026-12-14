# Upgrading

`powcket`, `@powcket/sdk` and `@powcket/schema` share one version, and each release is all three. Move them together.

1. **Back up.** Copy the database, and the files too if they are kept on disk (see
   [Files](files.md#where-files-are-kept)). For SQLite, that is the `data.db` file in `powcket-data`, with the server
   stopped. For PostgreSQL, use your usual dump.
2. **Read the [changelog](../CHANGELOG.md)** for the versions between yours and the new one. It says what changed and what
   you have to do.
3. **Install the new version,** of all three packages you use:

   ```
   npm install powcket@latest @powcket/sdk@latest @powcket/schema@latest
   ```

   Leave out the ones your project doesn't use. A server that only runs powcket needs just `powcket`.
4. **Pull live edits.** If owners changed content types in production, run `powcket pull` and commit the file first, or
   `start`, `apply` and `check` stop and ask you to. See [Changing content types](content-types.md#in-production).
5. **Check.** Run `powcket check`. It shows what applying your schema file would do with the new version, without changing
   anything, and fails if it would be refused. It fits in CI.
6. **Apply.** Run `powcket apply`, or deploy with `powcket start`, which applies the file before it runs the server. A
   change that would delete content is refused unless you run `powcket apply --allow-destructive`.
7. **Type-check your website.** If the new version changed the SDK's types, TypeScript shows what to update.

While a new version of your deployment starts, an older one still running on the same database can fail on fields that
were renamed or deleted. If you run several copies, replace them close together.

To go back to an older version, restore the backup you made in step 1.
