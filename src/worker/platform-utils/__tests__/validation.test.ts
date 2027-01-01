import { expect, test } from "bun:test";
import { isLocalhost, isPrivateIP } from "../validation.ts";

test("isLocalhost - returns true for localhost", () => {
  expect(isLocalhost("localhost")).toEqual(true);
});
test("isLocalhost - returns true for 127.0.0.1", () => {
  expect(isLocalhost("127.0.0.1")).toEqual(true);
});
test("isLocalhost - returns true for ::1", () => {
  expect(isLocalhost("::1")).toEqual(true);
});
test("isLocalhost - returns true for .localhost suffix", () => {
  expect(isLocalhost("app.localhost")).toEqual(true);
});
test("isLocalhost - returns false for public hostnames", () => {
  expect(isLocalhost("example.com")).toEqual(false);
});

test("isPrivateIP - returns true for 10.x.x.x", () => {
  expect(isPrivateIP("10.0.0.1")).toEqual(true);
});
test("isPrivateIP - returns true for 192.168.x.x", () => {
  expect(isPrivateIP("192.168.1.1")).toEqual(true);
});
test("isPrivateIP - returns true for 172.16-31.x.x", () => {
  expect(isPrivateIP("172.16.0.1")).toEqual(true);
});
test("isPrivateIP - returns false for public IPs", () => {
  expect(isPrivateIP("8.8.8.8")).toEqual(false);
});

// The classifier is now the union of the previously-drifted in-repo copies
// (worker validation.ts + git host-blocklist.ts). These cases were missed by
// at least one copy before the collapse; lock in the stronger classification.
test("isPrivateIP - blocks special-use IPv4 ranges", () => {
  for (
    const ip of [
      "169.254.169.254", // link-local cloud metadata
      "100.64.0.1", // carrier-grade NAT
      "192.0.0.1", // IETF protocol assignments
      "192.0.2.5", // TEST-NET-1
      "198.18.0.1", // benchmarking
      "198.51.100.7", // TEST-NET-2
      "203.0.113.9", // TEST-NET-3
      "224.0.0.1", // multicast
      "255.255.255.255", // limited broadcast
    ]
  ) {
    expect(isPrivateIP(ip)).toEqual(true);
  }
});

test("isPrivateIP - canonicalizes equivalent IPv6 loopback forms", () => {
  for (
    const ip of [
      "::1",
      "0:0:0:0:0:0:0:1",
      "0000:0000:0000:0000:0000:0000:0000:0001",
      "[::1]",
    ]
  ) {
    expect(isPrivateIP(ip)).toEqual(true);
  }
});

test("isPrivateIP - blocks IPv6 multicast / unique-local / link-local", () => {
  for (const ip of ["ff02::1", "fc00::1", "fd00::1", "fe80::1", "::"]) {
    expect(isPrivateIP(ip)).toEqual(true);
  }
});

test("isPrivateIP - blocks IPv4-embedding IPv6 forms wrapping metadata", () => {
  for (
    const ip of [
      "::ffff:169.254.169.254", // IPv4-mapped
      "::ffff:c0a8:0101", // IPv4-mapped (hex) 192.168.1.1
      "64:ff9b::169.254.169.254", // NAT64 (dotted)
      "64:ff9b::a9fe:a9fe", // NAT64 (hex)
      "2002:a9fe:a9fe::1", // 6to4 wrapping 169.254.169.254
      "::a9fe:a9fe", // deprecated IPv4-compatible
    ]
  ) {
    expect(isPrivateIP(ip)).toEqual(true);
  }
});

// IANA special-purpose registries: what they do not call globally reachable is
// refused, with the first and last address of each block.
test("isPrivateIP - blocks the deprecated 6to4 relay range", () => {
  for (const ip of ["192.88.99.0", "192.88.99.255", "::ffff:192.88.99.1"]) {
    expect([ip, isPrivateIP(ip)]).toEqual([ip, true]);
  }
  for (const ip of ["192.88.98.255", "192.88.100.0"]) {
    expect([ip, isPrivateIP(ip)]).toEqual([ip, false]);
  }
});

test("isPrivateIP - blocks special-use IPv6 ranges", () => {
  for (
    const ip of [
      "64:ff9b:1::", // local-use NAT64
      "64:ff9b:1:ffff:ffff:ffff:808:808",
      "100::", // discard-only
      "100::ffff:ffff:ffff:ffff",
      "100:0:0:1::1", // dummy prefix
      "fec0::1", // deprecated site-local
      "feff:ffff::1",
      "2001:db8::1", // documentation
      "2001:db8:ffff::1",
      "3fff::1", // documentation
      "3fff:fff:ffff::1",
      "2001::1", // IETF protocol assignments: Teredo
      "2001:2::1", // benchmarking
      "2001:1ff:ffff::1",
      "5f00::1", // segment routing
      "::ffff:0:8.8.8.8", // IPv4-translated
      "4000::1", // not allocated
      "1fff::1",
    ]
  ) {
    expect([ip, isPrivateIP(ip)]).toEqual([ip, true]);
  }
});

test("isPrivateIP - does not over-block public IPv6", () => {
  for (
    const ip of [
      "2001:4860:4860::8888",
      "::1234:5678",
      "2001:200::1", // first block after the IETF assignments
      "2001:db7::1",
      "2001:db9::1",
      "2606:4700:4700::1111",
      "2a00:1450:4001::1",
      "3ffe::1",
      "3fff:1000::1",
      "::ffff:8.8.8.8", // public IPv4 inside IPv6
      "64:ff9b::8.8.8.8",
      "2002:808:808::1",
    ]
  ) {
    expect([ip, isPrivateIP(ip)]).toEqual([ip, false]);
  }
});
