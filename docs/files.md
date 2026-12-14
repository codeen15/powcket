# Files

Owners and editors manage images, videos and documents under Media. Upload them with the button, or drop them on the
page. In an entry, a media field lets you choose a file from the library or upload one right there. Write an alt text
for every image: it describes the image to people who can't see it.

**Anyone who has a file's link can open it**, also before the entry that uses it is published. Links contain a long
random id, so they can't be guessed, but don't upload anything that has to stay secret.

Deleting a file that is used shows which entries use it first. Those entries are left without it.

## On your website

A media field holds only the file's id. Ask for the rest with `include`:

```ts
const [post] = await cms.posts.find({ include: { cover: true } })
if (post.cover) console.log(post.cover.url, post.cover.alt, post.cover.width, post.cover.height)
```

An included file can always be `null`, even if the field is required, because the file may have been deleted. In a
blocks field, `include: { body: true }` also brings in the files inside its blocks. powcket doesn't resize images.

Scripts can upload with a `write` token, by sending the file itself:

```
curl "https://cms.example.com/api/files?name=photo.jpg" -H "Authorization: Bearer $TOKEN" --data-binary @photo.jpg \
  -H "Content-Type: application/octet-stream"
```

## Where files are kept

| `--files` or `POWCKET_FILES` | Files are kept in |
|---|---|
| Not set | A `files` folder next to the SQLite database, or in `./powcket-data` with Postgres |
| `/srv/media` | A `files` folder inside that folder |
| `s3://bucket/folder` | Amazon S3, or anything that works like it, such as Cloudflare R2 or MinIO. The folder is optional |

S3 takes its keys from `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Amazon also needs `AWS_REGION`. Others need
their address in `AWS_ENDPOINT_URL_S3` instead. The bucket can stay private, because powcket passes the files on.

- **Back up the files as well as the database.** Neither is complete without the other.
- **Several copies of the server** need S3 or a folder they share.
- **Moving** to another place is copying everything in `files/` there, then changing `--files`.
- **The largest upload** is 50 MB. Change it with `--max-upload` or `POWCKET_MAX_UPLOAD`, in MB. A proxy can have a
  lower limit of its own: nginx refuses more than 1 MB unless you set `client_max_body_size`.

## A domain for files

Files can have their own domain, such as `https://assets.example.com`. An owner sets it under Settings, then Files,
without restarting anything. Each powcket has its own, so each of your sites can use a different one.

1. Point the domain at your server, and let your proxy send it to powcket, just like the main one.
2. Fill it in under Settings, then Files, and choose Check and save. powcket checks that it answers there.

With Caddy, one entry is enough for both, and Caddy gets the HTTPS certificates:

```
cms.example.com, assets.example.com {
  reverse_proxy 127.0.0.1:4400
}
```

With nginx, add the domain to `server_name` and to your certificate, and pass on the name that was asked for:

```
server {
  server_name cms.example.com assets.example.com;
  client_max_body_size 50m;
  location / {
    proxy_pass http://127.0.0.1:4400;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}
```

On the files domain, powcket only answers for files: the admin and the API aren't there. It recognises the domain by
the `Host` header, so the proxy has to pass that on.

Links are put together when content is read, so new ones use the new domain at once. Links that were already handed out
keep working as long as their domain points to powcket. Static websites need a rebuild. A CDN in front of the domain
works well, because a file never changes: replacing one makes a new link. A deleted file can stay in a CDN or a browser
until that forgets it.

You can also point the domain straight at a public bucket, because the paths are the same (if `--files` names a folder
in the bucket, the domain has to lead to that folder). Two things are then up to you: the check can't succeed, so
choose Save anyway, and SVG and HTML files should be sent as downloads, because they can contain scripts.
