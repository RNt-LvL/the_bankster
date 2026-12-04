import test from "node:test";
import assert from "node:assert/strict";
import { isSameOriginRequest } from "../lib/request-origin.ts";

test("accepts a matching HTTPS Origin using the forwarded public host and protocol", () => {
  const request = new Request("http://internal:3000/api/b2b/customers", {
    headers: {
      origin: "https://bankster.example",
      "x-forwarded-host": "bankster.example, internal:3000",
      "x-forwarded-proto": "https, http",
      "sec-fetch-site": "same-origin"
    }
  });

  assert.equal(isSameOriginRequest(request), true);
});

test("uses the Host header when forwarded host is absent", () => {
  const request = new Request("http://internal:3000/api/b2b/customers", {
    headers: {
      host: "bankster.example",
      origin: "https://bankster.example"
    }
  });

  assert.equal(isSameOriginRequest(request), true);
});

test("uses the request URL when no host headers are present", () => {
  const request = new Request("https://bankster.example/api/b2b/customers", {
    headers: { origin: "https://bankster.example" }
  });

  assert.equal(isSameOriginRequest(request), true);
});

test("rejects a missing or malformed Origin", () => {
  assert.equal(
    isSameOriginRequest(new Request("https://bankster.example/api/b2b/customers")),
    false
  );

  const malformed = new Request("https://bankster.example/api/b2b/customers", {
    headers: { origin: "not-an-origin" }
  });
  assert.equal(isSameOriginRequest(malformed), false);
});

test("rejects a different origin even when the request host is trusted", () => {
  const request = new Request("https://bankster.example/api/b2b/customers", {
    headers: { host: "bankster.example", origin: "https://attacker.example" }
  });

  assert.equal(isSameOriginRequest(request), false);
});

test("rejects cross-site and same-site fetch metadata", () => {
  for (const fetchSite of ["cross-site", "same-site"]) {
    const request = new Request("https://bankster.example/api/b2b/customers", {
      headers: {
        host: "bankster.example",
        origin: "https://bankster.example",
        "sec-fetch-site": fetchSite
      }
    });

    assert.equal(isSameOriginRequest(request), false, fetchSite);
  }
});

test("accepts same-origin and none fetch metadata", () => {
  for (const fetchSite of ["same-origin", "none"]) {
    const request = new Request("https://bankster.example/api/b2b/customers", {
      headers: {
        host: "bankster.example",
        origin: "https://bankster.example",
        "sec-fetch-site": fetchSite
      }
    });

    assert.equal(isSameOriginRequest(request), true, fetchSite);
  }
});
