import { Link, Outlet, createRoute, lazyRouteComponent, redirect } from "@tanstack/react-router"
import { Key } from "../components/Key.tsx"
import { shellRoute } from "./shell.tsx"

const item =
  "flex h-nav items-center rounded-sm px-2 hover:bg-surface-2 " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
// The current page stands out by weight and a ring, so it does not rely on colour.
const current = "bg-surface font-semibold ring-1 ring-inset ring-line hover:bg-surface"

export const settingsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/settings",
  component: function Settings() {
    const { auth } = settingsRoute.useRouteContext()
    const owner = auth.user?.role === "owner"
    type Screen = "account" | "team" | "invites" | "tokens" | "files" | "preview" | "webhooks"
    const link = (to: `/settings/${Screen}`, label: string) => (
      <Link to={to} className={item} activeProps={{ className: `${item} ${current}` }}>
        {label}
      </Link>
    )
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="border-b border-solid border-line px-pad py-3">
          <h1 className="text-xl font-bold">Settings</h1>
        </header>
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Settings" className="flex w-48 shrink-0 flex-col gap-0.5 border-r border-solid border-line p-3">
            {link("/settings/account", "Your account")}
            {owner ? (
              <>
                {link("/settings/team", "Team")}
                {link("/settings/invites", "Invites")}
                {link("/settings/tokens", "Tokens")}
                {link("/settings/files", "Files")}
                {link("/settings/preview", "Preview")}
                {link("/settings/webhooks", "Webhooks")}
              </>
            ) : null}
          </nav>
          <div className="min-w-0 flex-1 p-pad">
            <Outlet />
          </div>
        </div>
      </div>
    )
  },
})

/** `/settings` on its own opens the first screen the person can use. */
const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/",
  beforeLoad: ({ context }) => {
    throw redirect({ to: context.auth.user?.role === "owner" ? "/settings/team" : "/settings/account", replace: true })
  },
})

// Only owners manage the team, invites, tokens, the files domain, the website and webhooks. The server decides again for every request.
const ownersOnly = ({ context }: { context: { auth: { user: { role: string } | null } } }) => {
  if (context.auth.user?.role !== "owner") throw redirect({ to: "/", replace: true })
}

const failed = () => (
  <div role="alert" className="flex flex-col items-start gap-2">
    <p>This page couldn't load. Reload the page to try again.</p>
    <Key onClick={() => window.location.reload()}>Reload</Key>
  </div>
)

// Each screen is fetched only when it is opened.
export const accountRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/account",
  component: lazyRouteComponent(() => import("../settings/AccountSettings.tsx"), "AccountSettings"),
  errorComponent: failed,
})

export const teamRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/team",
  beforeLoad: ownersOnly,
  component: lazyRouteComponent(() => import("../settings/TeamSettings.tsx"), "TeamSettings"),
  errorComponent: failed,
})

export const invitesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/invites",
  beforeLoad: ownersOnly,
  component: lazyRouteComponent(() => import("../settings/InviteSettings.tsx"), "InviteSettings"),
  errorComponent: failed,
})

export const tokensRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/tokens",
  beforeLoad: ownersOnly,
  component: lazyRouteComponent(() => import("../settings/TokenSettings.tsx"), "TokenSettings"),
  errorComponent: failed,
})

export const filesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/files",
  beforeLoad: ownersOnly,
  component: lazyRouteComponent(() => import("../settings/FileSettings.tsx"), "FileSettings"),
  errorComponent: failed,
})

export const previewRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/preview",
  beforeLoad: ownersOnly,
  component: lazyRouteComponent(() => import("../settings/PreviewSettings.tsx"), "PreviewSettings"),
  errorComponent: failed,
})

export const webhooksRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/webhooks",
  beforeLoad: ownersOnly,
  component: lazyRouteComponent(() => import("../settings/WebhookSettings.tsx"), "WebhookSettings"),
  errorComponent: failed,
})

export const settingsRoutes = settingsRoute.addChildren([settingsIndexRoute, accountRoute, teamRoute, invitesRoute, tokensRoute, filesRoute, previewRoute, webhooksRoute])
