import { useQuery } from "@tanstack/react-query"
import { Link, useParams } from "@tanstack/react-router"
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight"
import { GearSixIcon } from "@phosphor-icons/react/dist/csr/GearSix"
import { ImagesIcon } from "@phosphor-icons/react/dist/csr/Images"
import { ShapesIcon } from "@phosphor-icons/react/dist/csr/Shapes"
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack"
import { useId, useState, type ReactNode } from "react"
import type { User } from "../api/content.ts"
import { releasesQuery } from "../api/releases.ts"
import { labelOf } from "../schema/label.ts"
import { menuSections, type MenuSections, type MenuType } from "../schema/menu.ts"
import { useSchema } from "../schema/useSchema.ts"
import { AccountMenu } from "./AccountMenu.tsx"
import { EntityIcon } from "./EntityIcon.tsx"
import { Mark } from "./Mark.tsx"
import { readOpenGroups, saveOpenGroup } from "./openGroups.ts"

const item =
  "flex h-nav items-center gap-2 rounded-sm px-2 hover:bg-surface-2 " +
  "focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
// The current page stands out by weight and a ring, so it does not rely on colour.
const current = "bg-surface font-semibold ring-1 ring-inset ring-line hover:bg-surface"

function Heading({ children }: { children: ReactNode }) {
  return <h2 className="px-2 pt-3 pb-1 text-sm font-normal text-muted">{children}</h2>
}

/** A long name stays on one line. The whole of it shows on hover. */
function Name({ children }: { children: string }) {
  return (
    <span className="truncate" title={children}>
      {children}
    </span>
  )
}

function TypeLink({ type: { kind, name, def } }: { type: MenuType }) {
  return (
    <Link
      {...(kind === "collection" ? { to: "/c/$collection", params: { collection: name } } : { to: "/s/$singleton", params: { singleton: name } })}
      className={item}
      activeProps={{ className: `${item} ${current}` }}
    >
      {({ isActive }) => (
        <>
          <EntityIcon kind={kind} name={def.icon} filled={isActive} />
          <Name>{labelOf(name, def)}</Name>
        </>
      )}
    </Link>
  )
}

/**
 * The groups of the left menu, each a button that shows and hides its types. Going to a type opens its group, so the
 * current page can be found, and it stays open while the admin does. The groups a person opens and closes themselves are
 * remembered in the browser.
 */
function MenuGroups({ groups }: { groups: MenuSections["groups"] }) {
  const uid = useId()
  const params = useParams({ strict: false })
  const page = params.collection ?? params.singleton
  const here = groups.find(({ types }) => types.some(({ name }) => name === page))?.label
  const [open, setOpen] = useState(readOpenGroups)

  const place = here === undefined ? null : `${here}/${page}`
  const [seen, setSeen] = useState<string | null>(null)
  if (place !== seen) {
    setSeen(place)
    if (here !== undefined && !open.includes(here)) setOpen([...open, here])
  }

  function toggle(label: string) {
    const opens = !open.includes(label)
    setOpen(opens ? [...open, label] : open.filter((each) => each !== label))
    saveOpenGroup(label, opens, (each) => groups.some((group) => group.label === each))
  }

  return groups.map(({ label, icon, types }, at) => {
    const isOpen = open.includes(label)
    const holdsPage = !isOpen && label === here
    const [buttonId, listId] = [`${uid}-${at}`, `${uid}-${at}-types`]
    return (
      <div key={label} className="flex flex-col gap-0.5">
        <button
          id={buttonId}
          type="button"
          aria-expanded={isOpen}
          aria-controls={isOpen ? listId : undefined}
          aria-current={holdsPage || undefined}
          onClick={() => toggle(label)}
          className={`${item} text-left select-none ${holdsPage ? current : ""}`}
        >
          <EntityIcon kind="group" name={icon} filled={holdsPage} />
          <Name>{label}</Name>
          <CaretRightIcon
            aria-hidden="true"
            className={`ml-auto size-3 shrink-0 text-muted transition-transform duration-(--press) motion-reduce:transition-none ${isOpen ? "rotate-90" : ""}`}
          />
        </button>
        {isOpen ? (
          <div id={listId} role="group" aria-labelledby={buttonId} className="flex flex-col gap-0.5 pl-4">
            {types.map((type) => (
              <TypeLink key={type.name} type={type} />
            ))}
          </div>
        ) : null}
      </div>
    )
  })
}

/** The sidebar and the page beside it. Every page for a logged-in person sits inside it. */
export function Shell({ user, children }: { user: User; children: ReactNode }) {
  const schema = useSchema()
  const { groups, collections, singletons } = menuSections(schema)
  const failed = useQuery(releasesQuery).data?.filter(({ status }) => status === "failed").length ?? 0

  return (
    <div className="grid min-h-screen grid-cols-[var(--side)_1fr] bg-body text-text">
      {/* As high as the window, and it stays there while the page scrolls. In a window too short for even the fixed
          parts, all of it scrolls. */}
      <aside className="sticky top-0 flex h-dvh flex-col overflow-y-auto p-pad px-3">
        <div className="flex items-center gap-2 px-2 pb-3 text-lg font-semibold">
          <Mark className="size-5.5" />
          powcket
        </div>
        <nav aria-label="Main" className="flex flex-[1_0_auto] flex-col gap-0.5">
          {/* Only the types scroll when they don't all fit, so what is below stays in view. The padding leaves room for
              the focus outline. */}
          <div className="-mx-1 -mt-1 mb-2 flex min-h-24 flex-[1_1_0px] flex-col gap-0.5 overflow-y-auto p-1 *:shrink-0">
            <MenuGroups groups={groups.filter(({ types }) => types.length > 0)} />
            {collections.length > 0 ? <Heading>Collections</Heading> : null}
            {collections.map((type) => (
              <TypeLink key={type.name} type={type} />
            ))}
            {singletons.length > 0 ? <Heading>Singletons</Heading> : null}
            {singletons.map((type) => (
              <TypeLink key={type.name} type={type} />
            ))}
          </div>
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
