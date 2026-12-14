import { useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { MonitorIcon } from "@phosphor-icons/react/dist/csr/Monitor"
import { MoonIcon } from "@phosphor-icons/react/dist/csr/Moon"
import { SignOutIcon } from "@phosphor-icons/react/dist/csr/SignOut"
import { SunIcon } from "@phosphor-icons/react/dist/csr/Sun"
import { logout, type User } from "../api/content.ts"
import { beforeLogout } from "../editor/beforeLogout.ts"
import { applyTheme, darkQuery, readTheme, saveTheme, type ThemeChoice } from "../theme.ts"
import { Key } from "./Key.tsx"

const themes: { value: ThemeChoice; label: string; icon: ReactNode }[] = [
  { value: "system", label: "System", icon: <MonitorIcon className="size-4" /> },
  { value: "light", label: "Light", icon: <SunIcon className="size-4" /> },
  { value: "dark", label: "Dark", icon: <MoonIcon className="size-4" /> },
]

const roles: Record<User["role"], string> = { owner: "Owner", editor: "Editor" }

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("")

/** Who is logged in, with the theme choice and Log out. A button that opens a panel: Escape closes it and returns focus. */
export function AccountMenu({ user }: { user: User }) {
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useState<ThemeChoice>(readTheme)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useId()
  const router = useRouter()
  const queryClient = useQueryClient()

  // A click anywhere else closes the panel. Focus stays where the click put it.
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", close)
    return () => document.removeEventListener("mousedown", close)
  }, [open])

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && open) {
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
  }

  function choose(choice: ThemeChoice) {
    setTheme(choice)
    saveTheme(choice)
    applyTheme(choice, window.matchMedia(darkQuery).matches)
  }

  async function logOut() {
    setBusy(true)
    setFailed(false)
    // An open editor sends what is waiting first, while the session still works. If that can't be saved, it asks;
    // choosing to stay keeps the person here and logged in.
    if (!(await beforeLogout())) {
      setBusy(false)
      return
    }
    try {
      await logout()
    } catch {
      setFailed(true)
      setBusy(false)
      return
    }
    // Everything cached belongs to this person: who they are, their lists and the schema. The next person on this tab fetches their own.
    queryClient.clear()
    // Nothing more can be saved now, so an open editor doesn't hold the way out.
    await router.navigate({ to: "/login", replace: true, ignoreBlocker: true })
  }

  return (
    <div ref={root} onKeyDown={onKeyDown} className="relative mt-2 border-t border-solid border-line pt-2">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded-sm p-2 text-left hover:bg-surface-2 focus-visible:outline-solid focus-visible:outline-(length:--focus-w) focus-visible:outline-focus"
      >
        <span
          aria-hidden="true"
          className="grid size-6.5 shrink-0 place-items-center rounded-full border border-solid border-line bg-surface-2 text-sm font-bold"
        >
          {initials(user.name)}
        </span>
        <span className="min-w-0">
          <span className="block truncate">{user.name}</span>
          <small className="block text-sm leading-tight text-muted">{roles[user.role]}</small>
        </span>
      </button>
      {open ? (
        <div
          id={panel}
          className="absolute right-0 bottom-full left-0 mb-1 flex flex-col gap-2 rounded-md border border-solid border-line bg-surface p-2 shadow-key"
        >
          <p className="truncate text-sm text-muted">{user.email}</p>
          <div role="group" aria-label="Theme" className="flex flex-col gap-1">
            <span className="text-sm text-muted">Theme</span>
            <div className="flex gap-1">
              {themes.map(({ value, label, icon }) => (
                <Key
                  key={value}
                  size="sm"
                  variant={theme === value ? "primary" : "default"}
                  icon={icon}
                  aria-label={label}
                  title={label}
                  aria-pressed={theme === value}
                  onClick={() => choose(value)}
                  className="flex-1"
                />
              ))}
            </div>
          </div>
          {failed ? <p role="alert" className="text-sm text-danger">Could not log out. Try again.</p> : null}
          <Key
            icon={<SignOutIcon className="size-4" />}
            disabled={busy}
            onClick={() => void logOut()}
            className="enabled:hover:border-danger enabled:hover:text-danger"
          >
            Log out
          </Key>
        </div>
      ) : null}
    </div>
  )
}
