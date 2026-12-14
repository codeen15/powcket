import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, createRoute, useBlocker, useMatch, useNavigate, useParams } from "@tanstack/react-router"
import type { EntityDef } from "@powcket/schema"
import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/csr/ArrowSquareOut"
import { BrowserIcon } from "@phosphor-icons/react/dist/csr/Browser"
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight"
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack"
import { UploadSimpleIcon } from "@phosphor-icons/react/dist/csr/UploadSimple"
import { lazy, Suspense, useEffect, useId, useRef, useState, type FormEvent } from "react"
import { ApiFailure } from "../api/client.ts"
import { login } from "../api/content.ts"
import { authQuery } from "../api/queries.ts"
import { RELEASES_KEY, addToRelease, releaseRefsQuery, removeFromRelease, type ReleaseAction } from "../api/releases.ts"
import { Confirm } from "../components/Confirm.tsx"
import { EntityIcon } from "../components/EntityIcon.tsx"
import { EntryTitle } from "../components/EntryTitle.tsx"
import { Key } from "../components/Key.tsx"
import { PageBar } from "../components/PageBar.tsx"
import { StatusLabel } from "../components/StatusLabel.tsx"
import { Dialog } from "../components/ui/dialog.tsx"
import { Field, Form, FormError } from "../components/ui/form.tsx"
import { Input } from "../components/ui/input.tsx"
import { useMedia } from "../components/useMedia.ts"
import { onBeforeLogout } from "../editor/beforeLogout.ts"
import { ConflictBanner } from "../editor/ConflictBanner.tsx"
import { DetailsPanel } from "../editor/DetailsPanel.tsx"
import { IssueSummary } from "../editor/IssueSummary.tsx"
import { SaveState } from "../editor/SaveState.tsx"
import { useEntryEditor, type EditorTarget, type EntryEditor } from "../editor/useEntryEditor.ts"
import { LoadBoundary } from "../fields/LoadFailed.tsx"
import { fieldInput, type FieldContext } from "../fields/registry.tsx"
import { pendingUploads } from "../media/uploads.ts"
import { readPreviewOpen, savePreviewOpen } from "../preview/open.ts"
import { openPreview } from "../preview/openPreview.ts"
import { PreviewProblem, type Problem } from "../preview/PreviewProblem.tsx"
import { ReleaseBanner } from "../releases/ReleaseBanner.tsx"
import { ReleasePicker, releaseIdOf, type PickedRelease } from "../releases/ReleasePicker.tsx"
import { labelOf } from "../schema/label.ts"
import { statusOf } from "../schema/status.ts"
import { titleOf } from "../schema/title.ts"
import { useSchema } from "../schema/useSchema.ts"
import { shellRoute } from "./shell.tsx"

const PreviewPane = lazy(() => import("../preview/PreviewPane.tsx"))

/**
 * The three editor addresses share one layout that renders the editor itself, so moving from a new entry's address
 * to its id (after the first save) keeps the same editor, its autosave and the input being typed in.
 */
export const editorRoute = createRoute({ getParentRoute: () => shellRoute, id: "editor", component: EditorLayout })
export const newEntryRoute = createRoute({ getParentRoute: () => editorRoute, path: "/c/$collection/new" })
export const entryRoute = createRoute({ getParentRoute: () => editorRoute, path: "/c/$collection/$id" })
export const singletonRoute = createRoute({ getParentRoute: () => editorRoute, path: "/s/$singleton" })

function EditorLayout() {
  const params = useParams({ strict: false })
  const isNew = useMatch({ from: newEntryRoute.id, shouldThrow: false }) !== undefined
  const schema = useSchema()
  const navigate = useNavigate()
  const keys = useRef({ identity: "", key: "", count: 0, aliases: new Map<string, string>() }).current

  const collection = params.collection ?? ""
  let target: EditorTarget
  let identity: string
  let entity: EntityDef | undefined
  if (params.singleton !== undefined) {
    target = { kind: "singleton", name: params.singleton }
    identity = `s/${params.singleton}`
    entity = schema.singletons?.[params.singleton]
  } else if (isNew) {
    target = { kind: "new", collection }
    identity = `new/${collection}`
    entity = schema.collections[collection]
  } else {
    target = { kind: "collection", name: collection, id: params.id ?? "" }
    identity = `c/${collection}/${params.id ?? ""}`
    entity = schema.collections[collection]
  }
  // Each visit to an address gets its own editor, except the id a new entry was just given: that one keeps it.
  if (keys.identity !== identity) {
    keys.key = keys.aliases.get(identity) ?? `${identity}#${++keys.count}`
    keys.identity = identity
  }
  const key = keys.key

  if (!entity) {
    return (
      <p className="p-pad">
        {target.kind === "singleton" ? `There is no singleton called ${target.name}.` : `There is no collection called ${collection}.`}
      </p>
    )
  }
  return (
    <EntryEditorScreen
      key={key}
      target={target}
      entity={entity}
      onCreated={(id) => {
        keys.aliases.set(`c/${collection}/${id}`, key)
        void navigate({ to: "/c/$collection/$id", params: { collection, id }, replace: true })
      }}
    />
  )
}

function EntryEditorScreen({ target, entity, onCreated }: { target: EditorTarget; entity: EntityDef; onCreated(id: string): void }) {
  const editor = useEntryEditor(target, { onCreated })
  const me = useQuery(authQuery).data?.user?.name
  const navigate = useNavigate()
  const form = useRef<HTMLDivElement>(null)
  const [confirm, setConfirm] = useState<"reload" | "delete" | "publish" | "unpublish" | "release" | null>(null)
  /** Set while logging out waits for the person to choose whether to log out without saving. */
  const [logoutAsk, setLogoutAsk] = useState<((go: boolean) => void) | null>(null)
  const [previewOpen, setPreviewOpen] = useState(readPreviewOpen)
  /** Why a preview in a new tab didn't open. */
  const [previewProblem, setPreviewProblem] = useState<Problem | null>(null)
  const previewKey = useRef<HTMLButtonElement>(null)
  const fitsPreview = useMedia("(min-width: 1100px)")
  const latest = useRef(editor)
  latest.current = editor

  // Logging out sends what is waiting first, and asks only if it could not be saved or a file is still being uploaded.
  useEffect(
    () =>
      onBeforeLogout(async () => {
        const now = latest.current
        if (now.leaving()) return true
        await now.flush()
        if (!latest.current.stuck() && pendingUploads() === 0) return true
        return new Promise<boolean>((resolve) =>
          setLogoutAsk(() => (go: boolean) => {
            setLogoutAsk(null)
            resolve(go)
          }),
        )
      }),
    [],
  )

  const singleton = target.kind === "singleton"
  const collection = target.kind === "new" ? target.collection : target.name

  const queryClient = useQueryClient()
  // Asked again while the editor is open, because someone else may add the entry to a release, or that may go out.
  const refs = useQuery({ ...releaseRefsQuery(collection), refetchInterval: 15_000 })
  const entryId = singleton ? null : editor.id()
  const inRelease = refs.data?.find((ref) => ref.entryId === entryId) ?? null
  const releaseId = inRelease?.release.id
  const lastReleaseId = useRef(releaseId)
  useEffect(() => {
    // It left that release, maybe because the release went out. Then the entry is live, and this page has to say so.
    if (lastReleaseId.current !== undefined && lastReleaseId.current !== releaseId) void editor.refreshPublished()
    lastReleaseId.current = releaseId
    // Only when the release changes: `editor` is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [releaseId])
  const refreshReleases = () => queryClient.invalidateQueries({ queryKey: RELEASES_KEY })
  const add = useMutation({
    mutationFn: async ({ picked, action }: { picked: PickedRelease; action: ReleaseAction }) => {
      await editor.flush()
      const id = editor.id()
      await addToRelease(await releaseIdOf(picked), { type: collection, ...(singleton ? {} : { id }), action })
    },
    onSuccess: () => setConfirm(null),
    onSettled: refreshReleases,
  })
  const leave = useMutation({
    mutationFn: (releaseId: string) => removeFromRelease(releaseId, collection, entryId ?? undefined),
    onSettled: refreshReleases,
  })

  // Leaving for another page sends what is waiting first, and asks only if it could not be saved or a file is still being uploaded.
  const blocker = useBlocker({
    shouldBlockFn: async ({ next }) => {
      if (editor.leaving()) return false
      // The new entry's own move to its id is not leaving.
      if (next.routeId === entryRoute.id && editor.id() !== undefined && (next.params as { id?: string }).id === editor.id()) return false
      await editor.flush()
      return editor.stuck() || pendingUploads() > 0
    },
    enableBeforeUnload: false,
    withResolver: true,
  })

  if (editor.phase === "loading") {
    return (
      <p role="status" className="p-pad text-muted">
        Loading entry
      </p>
    )
  }
  if (editor.phase === "missing") {
    return <p className="p-pad">{`This entry doesn't exist in ${labelOf(collection, editor.entity)}. It may have been deleted.`}</p>
  }
  if (editor.phase === "error") {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-pad">
        <p className="text-danger">{editor.actionError ?? editor.loadError ?? "The entry could not be loaded."}</p>
        <Key disabled={editor.busy !== null} onClick={() => void editor.reload()}>
          Try again
        </Key>
      </div>
    )
  }

  const { entry, values, state, issues } = editor
  const status = entry ? statusOf(entry) : "draft"
  const fields = Object.entries(entity.fields)
  const withIssues = fields.filter(([name]) => (editor.publishIssues[name]?.length ?? 0) > 0)
  const nothingYet = entry === null && state.kind === "saved"
  // While the entry is loaded again, the form waits: anything typed would be replaced by what arrives.
  const loading = editor.busy === "reload"
  const publishNow = () => void editor.publish().then(refreshReleases)
  const unpublishNow = () => void editor.unpublish().then(refreshReleases)
  const publish = {
    label: inRelease ? `Publish now, outside ${inRelease.release.name}` : entry?.publishedVersion != null ? "Publish changes" : "Publish",
    disabled: editor.busy !== null || editor.banner !== null || nothingYet || (status === "published" && state.kind === "saved"),
    onClick: () => (inRelease ? setConfirm("publish") : publishNow()),
  }
  const toRelease = inRelease
    ? null
    : {
        disabled: editor.busy !== null || editor.banner !== null || nothingYet,
        onClick: () => {
          add.reset()
          setConfirm("release")
        },
      }
  const context: FieldContext = {
    entry: values,
    fields: entity.fields,
    published: entry?.publishedVersion != null,
    setFollowing: editor.setFollowing,
    following: editor.following,
  }
  const titleText = singleton ? labelOf(target.name, entity) : (titleOf(entity, values) ?? "Untitled")

  const hasPreview = entity.previewUrl !== undefined
  const showsPreview = hasPreview && previewOpen && fitsPreview

  function togglePreview(open: boolean) {
    setPreviewProblem(null)
    setPreviewOpen(open)
    savePreviewOpen(open)
  }

  async function previewInTab() {
    setPreviewProblem(null)
    setPreviewProblem(
      await openPreview(async () => {
        await editor.flush()
        if (singleton) return { type: target.name }
        const id = editor.id()
        return id === undefined ? null : { type: collection, id }
      }),
    )
  }

  function goToFirstIssue() {
    const first = withIssues[0]?.[0]
    if (!first || !form.current) return
    const wrapper = form.current.querySelector(`[data-field="${CSS.escape(first)}"]`)
    const control = wrapper?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? wrapper?.querySelector<HTMLElement>("input, textarea, select, button, [contenteditable='true']")
    if (!control) return
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
    control.scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" })
    control.focus({ preventScroll: true })
  }

  async function confirmDelete() {
    setConfirm(null)
    if (!(await editor.remove())) return
    void refreshReleases()
    void navigate({ to: "/c/$collection", params: { collection } })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageBar>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-muted">
          {singleton ? (
            <EntityIcon kind="singleton" name={entity.icon} className="size-4 shrink-0" />
          ) : (
            <>
              <Link
                to="/c/$collection"
                params={{ collection }}
                className="flex items-center gap-1.5 rounded-sm hover:text-text focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
              >
                <EntityIcon kind="collection" name={entity.icon} className="size-4 shrink-0" />
                {labelOf(collection, entity)}
              </Link>
              <CaretRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
            </>
          )}
          <h1 className="truncate text-lg font-semibold text-text">{singleton ? labelOf(target.name, entity) : <EntryTitle entity={entity} entry={values} />}</h1>
        </nav>
        <span className="text-sm">
          <StatusLabel status={status} />
        </span>
        <span className="flex-1" />
        <SaveState state={state} idle={nothingYet} loading={loading} onRetry={editor.retry} />
        {!hasPreview ? null : fitsPreview ? (
          <Key ref={previewKey} icon={<BrowserIcon className="size-4" />} aria-pressed={previewOpen} onClick={() => togglePreview(!previewOpen)}>
            Preview
          </Key>
        ) : (
          <Key icon={<ArrowSquareOutIcon className="size-4" />} title="Opens in a new tab" onClick={() => void previewInTab()}>
            Preview
          </Key>
        )}
        {toRelease ? (
          <Key icon={<StackIcon className="size-4" />} {...toRelease}>
            Add to release…
          </Key>
        ) : null}
        <Key variant="primary" className="max-w-80" icon={<UploadSimpleIcon className="size-4" />} disabled={publish.disabled} title={publish.label} onClick={publish.onClick}>
          <span className="min-w-0 truncate">{publish.label}</span>
        </Key>
      </PageBar>
      {inRelease ? <ReleaseBanner of={inRelease} busy={leave.isPending} onRemove={() => leave.mutate(inRelease.release.id)} /> : null}
      {leave.error ? (
        <p role="alert" className="border-b border-solid border-line bg-surface-2 px-pad py-2 text-danger">
          {leave.error.message}
        </p>
      ) : null}
      {editor.banner ? (
        <ConflictBanner
          by={editor.banner.by}
          me={me}
          from={editor.banner.from}
          busy={editor.busy !== null}
          onReload={() => (state.kind === "saved" ? void editor.reload() : setConfirm("reload"))}
          onOverwrite={() => void editor.overwrite()}
        />
      ) : null}
      {editor.dropped.length > 0 ? (
        <p role="status" className="border-b border-solid border-line bg-surface-2 px-pad py-2">
          {`These fields were removed from the content type and weren't saved: ${editor.dropped.join(", ")}`}
        </p>
      ) : null}
      {editor.actionError ? (
        <p role="alert" className="border-b border-solid border-line bg-surface-2 px-pad py-2 text-danger">
          {editor.actionError}
        </p>
      ) : null}
      {previewProblem && !fitsPreview ? (
        <div className="border-b border-solid border-line bg-surface-2 px-pad py-2">
          <PreviewProblem problem={previewProblem} fields={entity.fields} onRetry={() => void previewInTab()} />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div ref={form} inert={loading} aria-busy={loading} className="flex min-w-0 flex-1 flex-col gap-4 px-6 py-5">
          <IssueSummary count={withIssues.length} onGo={goToFirstIssue} />
          <div key={editor.formKey} className="flex flex-col gap-4">
            {fields.map(([name, field]) => {
              const FieldInput = fieldInput(field.type)
              return (
                <div key={name} data-field={name}>
                  <FieldInput
                    name={name}
                    field={field}
                    value={values[name]}
                    onChange={(value: unknown) => editor.change(name, value)}
                    issues={issues[name] ?? []}
                    context={context}
                  />
                </div>
              )
            })}
          </div>
        </div>
        {showsPreview ? (
          // The pixel on the right and below leaves the panel's border visible.
          <aside aria-label="Preview" className="min-w-0 flex-[1.4] border-l border-solid border-line pr-px">
            {/* As high as what is left below the bar above it, and it stays in view while the fields scroll. */}
            <div className="sticky top-2 flex h-[calc(100dvh-70px)] flex-col overflow-hidden rounded-br-md">
              {!singleton && entry === null ? (
                <div className="p-pad">
                  <PreviewProblem problem={{ needs: "entry" }} fields={entity.fields} onRetry={() => {}} />
                </div>
              ) : (
                <LoadBoundary fallback={<PreviewFailed />}>
                  <Suspense fallback={null}>
                    <PreviewPane
                      type={singleton ? target.name : collection}
                      id={singleton ? undefined : entry?.id}
                      version={entry?.version ?? 0}
                      title={titleText}
                      fields={entity.fields}
                      onClose={() => {
                        togglePreview(false)
                        previewKey.current?.focus()
                      }}
                    />
                  </Suspense>
                </LoadBoundary>
              )}
            </div>
          </aside>
        ) : (
          <DetailsPanel
            entry={entry}
            status={status}
            me={me}
            publish={publish}
            addToRelease={toRelease}
            canDelete={!singleton && entry !== null}
            onShowApi={() =>
              void (singleton
                ? navigate({ to: "/s/$singleton/api", params: { singleton: target.name } })
                : navigate({ to: "/c/$collection/api", params: { collection }, search: { entry: entry?.id } }))
            }
            busy={editor.busy !== null}
            onUnpublish={() => (inRelease ? setConfirm("unpublish") : unpublishNow())}
            onDelete={() => setConfirm("delete")}
          />
        )}
      </div>

      {confirm === "reload" ? (
        <Confirm
          title="Discard your unsaved changes?"
          body="Reloading shows the newer version. The changes made here since the last save are lost."
          action="Reload"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null)
            void editor.reload()
          }}
        />
      ) : null}
      {confirm === "delete" ? (
        <Confirm
          title={`Delete ${titleText}? This can't be undone.`}
          body={inRelease ? `It also leaves ${inRelease.release.name}.` : undefined}
          action="Delete"
          danger
          onCancel={() => setConfirm(null)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
      {confirm === "publish" && inRelease ? (
        <Confirm
          title="Publish this entry now?"
          body={`It leaves ${inRelease.release.name}, and visitors see it at once.`}
          action="Publish"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null)
            publishNow()
          }}
        />
      ) : null}
      {confirm === "unpublish" && inRelease ? (
        <Confirm
          title="Unpublish this entry now?"
          body={`It leaves ${inRelease.release.name}.`}
          action="Unpublish"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null)
            unpublishNow()
          }}
        />
      ) : null}
      {confirm === "release" ? (
        <ReleasePicker
          live={entry?.publishedVersion != null}
          busy={add.isPending}
          failure={add.error}
          onPick={(picked, action) => add.mutate({ picked, action })}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
      {blocker.status === "blocked" ? (
        <Confirm
          {...leaving(editor.stuck(), "Leave")}
          action="Leave"
          cancel="Stay"
          danger
          onCancel={() => blocker.reset()}
          onConfirm={() => blocker.proceed()}
        />
      ) : null}
      {logoutAsk ? (
        <Confirm
          {...leaving(editor.stuck(), "Log out")}
          action="Log out"
          cancel="Stay"
          danger
          onCancel={() => logoutAsk(false)}
          onConfirm={() => logoutAsk(true)}
        />
      ) : null}
      {editor.sessionEnded || state.kind === "loggedOut" ? <SessionEnded editor={editor} /> : null}
    </div>
  )
}

/** The preview's own code is gone, as after an update of powcket. */
const PreviewFailed = () => (
  <div role="alert" className="flex flex-col items-start gap-2 p-pad">
    <p>The preview couldn't load. Reload the page to try again.</p>
    <Key onClick={() => window.location.reload()}>Reload</Key>
  </div>
)

/** What is lost by leaving now. */
const leaving = (stuck: boolean, action: string) =>
  stuck
    ? { title: `${action} without saving?`, body: "Your latest changes couldn't be saved." }
    : { title: `${action} during the upload?`, body: "A file isn't uploaded yet. If you leave now, it won't be added to this entry." }

/** The session ended with changes waiting. Logging in again here keeps them and saves them. */
function SessionEnded({ editor }: { editor: EntryEditor }) {
  const id = useId()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setError(null)
    try {
      editor.loggedIn(await login(String(data.get("email")), String(data.get("password"))))
    } catch (failure) {
      setError(failure instanceof ApiFailure ? failure.message : "Could not log in")
      setBusy(false)
    }
  }

  return (
    // It stays until the person logs in: closing it would leave the changes with nowhere to go.
    <Dialog labelledBy={id} onClose={() => {}}>
      <h2 id={id} className="text-lg font-semibold">
        Your session ended. Log in again to keep editing; your changes are kept.
      </h2>
      <Form onSubmit={submit}>
        <FormError>{error}</FormError>
        <Field label="Email">
          <Input name="email" type="email" autoComplete="username" required data-autofocus />
        </Field>
        <Field label="Password">
          <Input name="password" type="password" autoComplete="current-password" required />
        </Field>
        <Key type="submit" variant="primary" disabled={busy}>
          Log in
        </Key>
      </Form>
    </Dialog>
  )
}
