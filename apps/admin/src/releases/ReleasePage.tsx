import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useParams } from "@tanstack/react-router"
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight"
import { UploadSimpleIcon } from "@phosphor-icons/react/dist/csr/UploadSimple"
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning"
import { useState } from "react"
import { ApiFailure } from "../api/client.ts"
import {
  RELEASES_KEY,
  deleteRelease,
  publishRelease,
  releaseQuery,
  removeFromRelease,
  renameRelease,
  scheduleRelease,
  unscheduleRelease,
  type Release,
  type ReleaseItem,
} from "../api/releases.ts"
import { Confirm } from "../components/Confirm.tsx"
import { Key } from "../components/Key.tsx"
import { PageBar } from "../components/PageBar.tsx"
import { typeLabel } from "../schema/label.ts"
import { useSchema } from "../schema/useSchema.ts"
import { NameDialog } from "./NameDialog.tsx"
import { ScheduleDialog } from "./ScheduleDialog.tsx"
import { formatScheduled } from "./time.ts"
import { EntryLink, ReleaseStatusLabel, issueWords, nameOf } from "./words.tsx"

const headCell = "border-b border-solid border-line px-cell py-1.5 text-left text-sm font-medium text-muted first:pl-pad"
const cell = "h-row border-b border-solid border-line-soft px-cell py-1 first:pl-pad"

/** One release: what it changes, and publishing or scheduling it. */
export function ReleasePage() {
  const { id = "" } = useParams({ strict: false })
  const release = useQuery(releaseQuery(id))
  if (release.error instanceof ApiFailure && release.error.code === "not_found") return <p className="p-pad">This release doesn't exist. It may have been deleted.</p>
  if (release.data) return <Loaded key={id} release={release.data} now={release.dataUpdatedAt} />
  if (release.isError)
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-pad">
        <p className="text-danger">{release.error.message}</p>
        <Key onClick={() => void release.refetch()}>Try again</Key>
      </div>
    )
  return (
    <p role="status" className="p-pad text-muted">
      Loading release
    </p>
  )
}

/** `now` is when the release was read, so each answer is judged by its own time. */
function Loaded({ release, now }: { release: Release; now: number }) {
  const schema = useSchema()
  const { id, name, status, list } = release
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [asking, setAsking] = useState<"publish" | "schedule" | "rename" | "delete" | null>(null)

  // Someone else may have changed it, or it went out meanwhile.
  const refresh = () => void queryClient.invalidateQueries({ queryKey: RELEASES_KEY })
  /** Shows the answer at once, and asks again for what else it changed. */
  const changed = (next: Release) => {
    queryClient.setQueryData(releaseQuery(id).queryKey, next)
    setAsking(null)
    refresh()
  }
  const publish = useMutation({
    mutationFn: () => publishRelease(id),
    onSuccess: (next) => {
      changed(next)
      void queryClient.invalidateQueries({ queryKey: ["list"] })
    },
    onError: () => {
      setAsking(null)
      refresh()
    },
  })
  const schedule = useMutation({ mutationFn: (at: string) => scheduleRelease(id, at), onSuccess: changed, onError: refresh })
  const unschedule = useMutation({ mutationFn: () => unscheduleRelease(id), onSuccess: changed, onError: refresh })
  const rename = useMutation({ mutationFn: (next: string) => renameRelease(id, next), onSuccess: changed })
  const removeItem = useMutation({
    mutationFn: (item: ReleaseItem) => removeFromRelease(id, item.type ?? "", item.entryId ?? undefined),
    onSuccess: changed,
    onError: refresh,
  })
  const remove = useMutation({
    mutationFn: () => deleteRelease(id),
    onSuccess: async () => {
      await navigate({ to: "/releases" })
      queryClient.removeQueries({ queryKey: releaseQuery(id).queryKey })
      refresh()
    },
    onError: () => {
      setAsking(null)
      refresh()
    },
  })
  const all = [publish, schedule, unschedule, rename, removeItem, remove]
  const busy = all.some(({ isPending }) => isPending)
  /** What failed before is about something else now. */
  const forget = () => {
    for (const each of all) each.reset()
  }
  const ask = (what: typeof asking) => {
    forget()
    setAsking(what)
  }
  const failure = publish.error ?? unschedule.error ?? removeItem.error ?? remove.error

  const canChange = status === "open" || status === "scheduled" || status === "failed"
  const empty = list.length === 0
  return (
    <div className="flex flex-1 flex-col">
      <PageBar>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-muted">
          <Link to="/releases" className="rounded-sm hover:text-text focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus">
            Releases
          </Link>
          <CaretRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <h1 className="truncate text-lg font-semibold text-text">{name}</h1>
        </nav>
        <span className="text-sm whitespace-nowrap">
          <ReleaseStatusLabel status={status} />
        </span>
        <span className="flex-1" />
        {canChange ? (
          <>
            {status === "scheduled" ? (
              <Key
                disabled={busy}
                onClick={() => {
                  forget()
                  unschedule.mutate()
                }}
              >
                Unschedule
              </Key>
            ) : null}
            <Key disabled={busy || empty} onClick={() => ask("schedule")}>
              {status === "scheduled" ? "Change time…" : "Schedule…"}
            </Key>
            <Key variant="primary" icon={<UploadSimpleIcon className="size-4" />} disabled={busy || empty} onClick={() => ask("publish")}>
              Publish now
            </Key>
          </>
        ) : null}
      </PageBar>
      {failure ? (
        <p role="alert" className="border-b border-solid border-line bg-surface-2 px-pad py-2 text-danger">
          {failure.message}
        </p>
      ) : null}
      {status === "failed" ? <Problems release={release} /> : null}
      <p className="px-pad py-3 text-muted">{about(release, now)}</p>
      {empty ? (
        <p className="px-pad pb-3">This release has no entries. Add entries from the editor, or select some in a list.</p>
      ) : (
        <table className="w-full border-separate border-spacing-0">
          <thead>
            <tr>
              {["Type", "Entry", "Change", "Notes"].map((each) => (
                <th key={each} scope="col" className={headCell}>
                  {each}
                </th>
              ))}
              {canChange ? (
                <th scope="col" className={headCell}>
                  <span className="sr-only">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {list.map((item) => (
              <tr key={`${item.type}/${item.entryId}`}>
                <td className={`${cell} text-muted`}>{item.type === null ? "Deleted type" : typeLabel(schema, item.type)}</td>
                <td className={cell}>
                  {item.type === null || item.notes.includes("gone") ? nameOf(schema, item) : <EntryLink type={item.type} entryId={item.entryId} title={item.title} />}
                </td>
                <td className={cell}>{item.action === "publish" ? "Publish" : "Unpublish"}</td>
                <td className={cell}>
                  <Notes item={item} published={status === "published"} />
                </td>
                {canChange ? (
                  <td className={`${cell} text-right`}>
                    {item.type === null ? null : (
                      <Key
                        size="sm"
                        aria-label={`Remove ${nameOf(schema, item)}`}
                        disabled={busy}
                        onClick={() => {
                          forget()
                          removeItem.mutate(item)
                        }}
                      >
                        Remove
                      </Key>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canChange ? (
        <div className="mt-auto flex gap-2 p-pad">
          <Key disabled={busy} onClick={() => ask("rename")}>
            Rename
          </Key>
          <Key variant="danger" disabled={busy} onClick={() => ask("delete")}>
            Delete release
          </Key>
        </div>
      ) : null}

      {asking === "publish" ? (
        <Confirm
          title={list.length === 1 ? "Publish 1 change now?" : `Publish ${list.length} changes now?`}
          body={list.length === 1 ? "Visitors see it at once." : "Visitors see them at once."}
          action="Publish"
          busy={publish.isPending}
          onConfirm={() => publish.mutate()}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      {asking === "schedule" ? (
        <ScheduleDialog
          publishAt={status === "scheduled" ? release.publishAt : null}
          busy={schedule.isPending}
          failure={schedule.error}
          onSubmit={(at) => schedule.mutate(at)}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      {asking === "rename" ? (
        <NameDialog
          title="Rename this release"
          action="Save"
          name={name}
          busy={rename.isPending}
          failure={rename.error}
          onSubmit={(next) => rename.mutate(next)}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      {asking === "delete" ? (
        <Confirm
          title={`Delete ${name}?`}
          body={`${status === "scheduled" ? "It won't go out any more. " : ""}The drafts of its entries stay as they are.`}
          action="Delete"
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate()}
          onCancel={() => setAsking(null)}
        />
      ) : null}
    </div>
  )
}

/** How long after its time a release may still be about to go out. The server looks every 15 seconds. */
const OVERDUE = 60_000

/** Where a release stands, in a sentence. */
function about({ status, publishAt, publishedAt, scheduledBy, publishedBy, late }: Release, now: number): string {
  const by = (who: Release["publishedBy"]) => (who ? ` by ${who.name}` : "")
  if (status === "publishing") return "This release is being published."
  if (status === "published" && publishedAt !== null) {
    const when = formatScheduled(publishedAt)
    if (publishAt === null) return `Published${by(publishedBy)} on ${when}.`
    if (late) return `Scheduled${by(scheduledBy)} for ${formatScheduled(publishAt)}, and published late, at ${when}, because powcket wasn't running or ran into an error.`
    return `Scheduled${by(scheduledBy)}, and published on ${when}.`
  }
  if (status === "scheduled" && publishAt !== null) {
    const scheduled = `Scheduled${by(scheduledBy)} for ${formatScheduled(publishAt)}`
    if (now - Date.parse(publishAt) > OVERDUE) return `${scheduled}, but it couldn't be published yet. powcket keeps trying, and its log says what went wrong.`
    return `${scheduled}. Each entry goes live as its latest draft at that time.`
  }
  return "Each entry goes live as its latest draft when this release is published."
}

/** Why nothing went out, with a way to each entry. */
function Problems({ release: { problems, publishAt } }: { release: Release }) {
  const schema = useSchema()
  return (
    <div role="alert" className="flex gap-3 border-b border-solid border-line bg-surface-2 px-pad py-2">
      <WarningIcon aria-hidden="true" weight="bold" className="mt-0.5 size-4 shrink-0 text-danger" />
      <div>
        <p className="font-semibold text-danger">
          {`${publishAt === null ? "Nothing was published." : `Nothing was published at ${formatScheduled(publishAt)}.`} Fix this, then publish or schedule it again:`}
        </p>
        <ul className="list-disc pl-5">
          {problems.map(({ type, entryId, title, path, message }, n) => (
            <li key={n}>
              {type === null ? null : (
                <>
                  <EntryLink type={type} entryId={entryId} title={title} />
                  {": "}
                </>
              )}
              {path === undefined ? message : issueWords({ path, message }, schema, type)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** What there is to know about an entry before publishing, or what became of it. */
function Notes({ item, published }: { item: ReleaseItem; published: boolean }) {
  const schema = useSchema()
  const lines = item.notes.flatMap((note): { text: string; warn?: boolean }[] => {
    if (note === "gone") return [{ text: published ? "Deleted before publishing" : "No longer exists" }]
    if (note === "changed") return [{ text: "Changed since added" }]
    if (note === "needs_value") return item.issues.map((issue) => ({ text: issueWords(issue, schema, item.type), warn: true }))
    return [{ text: item.action === "publish" ? "Nothing to publish" : "Already unpublished" }]
  })
  return (
    <ul className="flex flex-col">
      {lines.map(({ text, warn }) => (
        <li key={text} className={warn ? "flex items-center gap-1 text-danger" : "text-muted"}>
          {warn ? <WarningIcon aria-hidden="true" weight="bold" className="size-3.5 shrink-0" /> : null}
          {text}
        </li>
      ))}
    </ul>
  )
}
