import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import { useState } from "react"
import { RELEASES_KEY, createRelease, releasesQuery, type ReleaseSummary } from "../api/releases.ts"
import { Key } from "../components/Key.tsx"
import { PageBar } from "../components/PageBar.tsx"
import { NameDialog } from "./NameDialog.tsx"
import { formatScheduled } from "./time.ts"
import { ReleaseStatusLabel, entriesIn, failedWords } from "./words.tsx"

const headCell = "border-b border-solid border-line px-cell py-1.5 text-left text-sm font-medium text-muted first:pl-pad"
const cell = "h-row border-b border-solid border-line-soft px-cell whitespace-nowrap first:pl-pad"

function details({ status, publishAt, publishedAt, publishedBy, scheduledBy, late, problems }: ReleaseSummary): string {
  if (status === "failed") return failedWords(problems)
  if (status === "published" && publishedAt !== null) {
    const how = late ? ", late" : publishAt !== null ? ", on schedule" : publishedBy ? ` by ${publishedBy.name}` : ""
    return formatScheduled(publishedAt) + how
  }
  if (publishAt === null) return ""
  return formatScheduled(publishAt) + (scheduledBy ? ` by ${scheduledBy.name}` : "")
}

/** Every release: those that can still go out first, then those that did. */
export function ReleaseList() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const releases = useQuery({ ...releasesQuery, refetchInterval: 10_000 })
  const [adding, setAdding] = useState(false)
  const create = useMutation({
    mutationFn: createRelease,
    onSuccess: ({ id }) => {
      void queryClient.invalidateQueries({ queryKey: RELEASES_KEY })
      void navigate({ to: "/releases/$id", params: { id } })
    },
  })

  return (
    <div className="flex flex-1 flex-col">
      <PageBar>
        <h1 className="text-xl font-bold">Releases</h1>
        <span className="flex-1" />
        <Key variant="primary" icon={<PlusIcon className="size-4" />} onClick={() => setAdding(true)}>
          New release
        </Key>
      </PageBar>
      {releases.data ? (
        releases.data.length === 0 ? (
          <div className="flex flex-col gap-1 p-pad">
            <p className="font-semibold">No releases yet</p>
            <p className="text-muted">A release publishes many entries at the same moment, right away or at a time you choose.</p>
          </div>
        ) : (
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                {["Name", "Status", "Details", "Entries"].map((name) => (
                  <th key={name} scope="col" className={headCell}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {releases.data.map((release) => (
                <tr key={release.id}>
                  <td className={cell}>
                    <Link
                      to="/releases/$id"
                      params={{ id: release.id }}
                      className="rounded-sm font-medium hover:underline focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
                    >
                      {release.name}
                    </Link>
                  </td>
                  <td className={cell}>
                    <ReleaseStatusLabel status={release.status} />
                  </td>
                  <td className={`${cell} ${release.status === "failed" ? "text-danger" : "text-muted"}`}>{details(release)}</td>
                  <td className={cell}>{entriesIn(release.items)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : releases.isError ? (
        <div role="alert" className="flex flex-col items-start gap-2 p-pad">
          <p className="text-danger">{releases.error.message}</p>
          <Key onClick={() => void releases.refetch()}>Try again</Key>
        </div>
      ) : (
        <p role="status" className="p-pad text-muted">
          Loading releases
        </p>
      )}
      {adding ? (
        <NameDialog
          title="New release"
          action="Create"
          busy={create.isPending}
          failure={create.error}
          onSubmit={(name) => create.mutate(name)}
          onCancel={() => {
            create.reset()
            setAdding(false)
          }}
        />
      ) : null}
    </div>
  )
}
