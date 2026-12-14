import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { GearSixIcon } from "@phosphor-icons/react/dist/csr/GearSix"
import { ImagesIcon } from "@phosphor-icons/react/dist/csr/Images"
import { ShapesIcon } from "@phosphor-icons/react/dist/csr/Shapes"
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack"
import type { EntityDef } from "@powcket/schema"
import type { ReactNode } from "react"
import type { User } from "../api/content.ts"
import { releasesQuery } from "../api/releases.ts"
import { labelOf } from "../schema/label.ts"
import { useSchema } from "../schema/useSchema.ts"
import { AccountMenu } from "./AccountMenu.tsx"
import { EntityIcon } from "./EntityIcon.tsx"
import { Mark } from "./Mark.tsx"

const item =
  "flex h-nav items-center gap-2 rounded-sm px-2 hover:bg-surface-2 " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
// The current page stands out by weight and a ring, so it does not rely on colour.
const current = "bg-surface font-semibold ring-1 ring-inset ring-line hover:bg-surface"

function Group({ children }: { children: ReactNode }) {
  return <h2 className="px-2 pt-3 pb-1 text-sm font-normal text-muted">{children}</h2>
}

/** The sidebar and the page beside it. Every page for a logged-in person sits inside it. */
export function Shell({ user, children }: { user: User; children: ReactNode }) {
  const schema = useSchema()
  const collections = Object.entries(schema.collections)
  const singletons = Object.entries(schema.singletons ?? {})
  const failed = useQuery(releasesQuery).data?.filter(({ status }) => status === "failed").length ?? 0
  const entity = (kind: "collection" | "singleton", name: string, def: EntityDef) => (
    <Link
      key={name}
      {...(kind === "collection" ? { to: "/c/$collection", params: { collection: name } } : { to: "/s/$singleton", params: { singleton: name } })}
      className={item}
      activeProps={{ className: `${item} ${current}` }}
    >
      {({ isActive }) => (
        <>
          <EntityIcon kind={kind} name={def.icon} filled={isActive} />
          {/* A long name stays on one line. The whole of it shows on hover. */}
          <span className="truncate" title={labelOf(name)}>
            {labelOf(name)}
          </span>
        </>
      )}
    </Link>
  )

  return (
    <div className="grid min-h-screen grid-cols-[var(--side)_1fr] bg-body text-text">
      <aside className="flex flex-col p-pad px-3">
        <div className="flex items-center gap-2 px-2 pb-3 text-lg font-semibold">
          <Mark className="size-5.5" />
          powcket
        </div>
        <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5">
          {collections.length > 0 ? <Group>Collections</Group> : null}
          {collections.map(([name, def]) => entity("collection", name, def))}
          {singletons.length > 0 ? <Group>Singletons</Group> : null}
          {singletons.map(([name, def]) => entity("singleton", name, def))}
          <div className="min-h-6 flex-1" />
          <Link to="/media" className={item} activeProps={{ className: `${item} ${current}` }}>
            {({ isActive }) => (
              <>
                <ImagesIcon aria-hidden="true" weight={isActive ? "fill" : "regular"} className="size-4 shrink-0" />
                Media
              </>
            )}
          </Link>
          {user.role === "owner" ? (
            <Link to="/content-types" className={item} activeProps={{ className: `${item} ${current}` }}>
              {({ isActive }) => (
                <>
                  <ShapesIcon aria-hidden="true" weight={isActive ? "fill" : "regular"} className="size-4 shrink-0" />
                  Content types
                </>
              )}
            </Link>
          ) : null}
          <Link to="/releases" className={item} activeProps={{ className: `${item} ${current}` }}>
            {({ isActive }) => (
              <>
                <StackIcon aria-hidden="true" weight={isActive ? "fill" : "regular"} className="size-4 shrink-0" />
                Releases
                {failed > 0 ? (
                  <>
                    {" "}
                    <span className="ml-auto rounded-sm border border-solid border-danger bg-surface px-1 text-xs font-semibold text-danger">{failed} failed</span>
                  </>
                ) : null}
              </>
            )}
          </Link>
          <Link to="/settings" className={item} activeProps={{ className: `${item} ${current}` }}>
            {({ isActive }) => (
              <>
                <GearSixIcon aria-hidden="true" weight={isActive ? "fill" : "regular"} className="size-4 shrink-0" />
                Settings
              </>
            )}
          </Link>
        </nav>
        <AccountMenu user={user} />
      </aside>
      <main className="m-2 ml-0 flex min-w-0 flex-col rounded-md bg-surface ring-1 ring-inset ring-line">{children}</main>
    </div>
  )
}
