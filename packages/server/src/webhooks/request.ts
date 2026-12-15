import dns, { type LookupAddress } from "node:dns"
import http from "node:http"
import https from "node:https"
import { BlockList, isIP } from "node:net"

/**
 * Where an address is: on the internet, on the server's own network (this computer or a private network, where a
 * website can run next to powcket), or never called, such as 169.254.169.254, where a cloud keeps a server's secrets.
 */
export type Place = "outside" | "inside" | "never"

const NEVER = new BlockList()
NEVER.addSubnet("0.0.0.0", 8, "ipv4") // connecting to 0.0.0.0 reaches this computer
NEVER.addSubnet("169.254.0.0", 16, "ipv4")
NEVER.addAddress("::", "ipv6")
NEVER.addSubnet("fe80::", 10, "ipv6")
const INSIDE = new BlockList()
for (const [network, prefix] of [["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10]] as const)
  INSIDE.addSubnet(network, prefix, "ipv4")
INSIDE.addAddress("::1", "ipv6")
INSIDE.addSubnet("fc00::", 7, "ipv6")

/** IPv4 addresses written as IPv6, such as ::ffff:a9fe:a9fe, count as the IPv4 address they are. */
export function placeOf(address: string): Place {
  const family = isIP(address) === 6 ? "ipv6" : "ipv4"
  if (NEVER.check(address, family)) return "never"
  return INSIDE.check(address, family) ? "inside" : "outside"
}

/** Refused before connecting, because the address is one that is never called. */
export class NeverCalled extends Error {
  override name = "NeverCalled"
}

/** What a POST got back, and where it went. A failure has `place` on the error. */
export type Posted = { status: number; place: Place }

/**
 * Posts `body` to `url`. The address a name resolves to is checked as the connection is made, so a name can't first
 * resolve to the internet and then, for the request, to an address that is never called.
 */
export function postTo(url: string, init: { headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<Posted> {
  const target = new URL(url)
  const literal = target.hostname.replace(/^\[(.*)\]$/, "$1")
  let place: Place = isIP(literal) ? placeOf(literal) : "outside"
  if (place === "never") return Promise.reject(Object.assign(new NeverCalled(), { place }))

  const lookup = ((hostname: string, options: dns.LookupOptions, callback: (...args: any[]) => void) =>
    dns.lookup(hostname, options, (error, address: string | LookupAddress[], family?: number) => {
      if (error) return callback(error)
      const places = (Array.isArray(address) ? address : [{ address }]).map((one) => placeOf(one.address))
      if (places.includes("never")) return callback(new NeverCalled())
      if (places.includes("inside")) place = "inside"
      callback(null, address, family)
    })) as unknown as http.RequestOptions["lookup"]

  return new Promise((resolve, reject) => {
    const send = target.protocol === "https:" ? https.request : http.request
    const request = send(target, { method: "POST", headers: init.headers, lookup, signal: init.signal }, (response) => {
      response.resume() // what the website answered isn't read
      resolve({ status: response.statusCode ?? 0, place })
    })
    request.on("error", (error) => reject(Object.assign(error, { place: error instanceof NeverCalled ? "never" : place })))
    request.end(init.body)
  })
}
