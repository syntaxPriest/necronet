// Test-only preload: hostnames ending in .necronet-test resolve to 127.0.0.1.
// The SDK (rightly) skips localhost and private IPs when scanning, so the test serves
// its fixtures from a made-up public-looking hostname that loops back to this machine.
import dns from "node:dns";

const original = dns.lookup;
dns.lookup = function lookup(hostname, options, callback) {
  if (typeof options === "function") [callback, options] = [options, {}];
  if (typeof hostname === "string" && hostname.endsWith(".necronet-test")) {
    const opts = typeof options === "number" ? { family: options } : options ?? {};
    const addr = { address: "127.0.0.1", family: 4 };
    return process.nextTick(() => (opts.all ? callback(null, [addr]) : callback(null, addr.address, addr.family)));
  }
  return original.call(this, hostname, options, callback);
};
