/** The address where someone creates their account with a setup code or an invite. */
export function joinLink(base: string, code: string): string {
  return `${base}/admin/join?code=${encodeURIComponent(code)}`
}
