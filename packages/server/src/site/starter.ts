/** What `powcket site init` writes into site/: paths and contents. It uses no content types, because it can't know them. */
export const STARTER_SITE: Record<string, string> = {
  "site.json": `{
  "name": "My website",
  "url": "https://www.example.com",
  "language": "en",
  "timezone": "UTC"
}
`,

  "styles.css": `/* The website's classes. Colours, fonts and spacing are variables, so changing them here changes every page. */
:root {
  --colour-text: #1d232b;
  --colour-muted: #5a6573;
  --colour-background: #ffffff;
  --colour-surface: #f3f5f8;
  --colour-accent: #0b5fff;
  --font-body: system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-heading: Georgia, "Times New Roman", serif;
  --space-s: 0.5rem;
  --space-m: 1rem;
  --space-l: 2rem;
  --space-xl: 4rem;
  --width: 64rem;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  font-family: var(--font-body);
  color: var(--colour-text);
  background: var(--colour-background);
  line-height: 1.6;
}

h1, h2, h3 { font-family: var(--font-heading); line-height: 1.2; }

a { color: var(--colour-accent); }

.container { max-width: var(--width); margin: 0 auto; padding: 0 var(--space-m); }

.site-header { border-bottom: 1px solid var(--colour-surface); padding: var(--space-m) 0; }
.site-header .container { display: flex; gap: var(--space-l); align-items: center; }
.site-name { font-weight: 700; color: var(--colour-text); text-decoration: none; }

.hero { padding: var(--space-xl) 0; }
.hero p { color: var(--colour-muted); max-width: 40rem; }

.example { background: var(--colour-surface); padding: var(--space-m); border-radius: 0.5rem; overflow-x: auto; }

.site-footer { margin-top: var(--space-xl); padding: var(--space-l) 0; color: var(--colour-muted); }
`,

  "layouts/main.html": `<header class="site-header">
  <div class="container">
    <a class="site-name" href="/">{site.name}</a>
  </div>
</header>

<main class="container">
  <pw-slot></pw-slot>
</main>

<footer class="site-footer">
  <div class="container">{site.name}</div>
</footer>
`,

  "pages/index.html": `<pw-page title="{site.name}" description="The home page of {site.name}.">
  <section class="hero">
    <h1>{site.name}</h1>
    <p>This page is site/pages/index.html. Change it, save, and the page in your browser shows it at once.</p>
  </section>

  <h2>Show your content</h2>
  <p>A path between braces shows a value. The name of this website comes from site/site.json, and the same works for
    your content. For a collection called posts with a title and a date:</p>
  <pre class="example">&lt;article pw-each="post in posts" pw-sort="-publishedAt" pw-limit="3"&gt;
  &lt;h3&gt;\\{post.title}&lt;/h3&gt;
  &lt;p&gt;\\{post.publishedAt | long}&lt;/p&gt;
&lt;/article&gt;</pre>
  <p>A page for each post is a file called site/pages/posts/[slug].html, with &lt;pw-page each="post in posts"&gt;.</p>
</pw-page>
`,

  "pages/404.html": `<pw-page title="Page not found">
  <section class="hero">
    <h1>This page doesn't exist</h1>
    <p><a href="/">Go to the home page</a></p>
  </section>
</pw-page>
`,
}
