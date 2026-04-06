import { expect, test } from "bun:test";
import { Readable } from "node:stream";

// https://github.com/oven-sh/bun/issues/28928
// `new Request(input, init)` must inherit input's body when init does not
// provide its own. Previously Bun hung forever reading the cloned body
// because the inherited stream was dropped.

function streamRequest(payload: string) {
  return new Request("http://localhost/test", {
    method: "POST",
    body: Readable.toWeb(Readable.from([Buffer.from(payload)])),
    duplex: "half",
  });
}

// Per the Fetch spec init.body must "exist and be non-null" to override,
// so missing / `undefined` / explicit `null` all inherit the input body.
test.each([
  ["{ body: undefined }", { body: undefined }],
  ["{}", {}],
  ["{ body: null }", { body: null }],
  ["{ method: 'POST' }", { method: "POST" }],
  ["undefined", undefined],
])("new Request(original, %s) inherits the source body", async (_label, init) => {
  const cloned = new Request(streamRequest("hello"), init as RequestInit | undefined);
  expect(await cloned.text()).toBe("hello");
});

test("new Request(original, init) preserves inherited headers alongside inherited body", async () => {
  const original = new Request("http://localhost/test", {
    method: "POST",
    body: Readable.toWeb(Readable.from([Buffer.from("payload")])),
    headers: { "x-custom": "value", "content-type": "application/json" },
    duplex: "half",
  });
  const cloned = new Request(original, { body: undefined });
  expect(cloned.headers.get("x-custom")).toBe("value");
  expect(cloned.headers.get("content-type")).toBe("application/json");
  expect(await cloned.text()).toBe("payload");
});

test("cloning via the constructor marks the source body unusable (matches Node)", async () => {
  // Teeing the input stream locks the source — undici throws "Body is
  // unusable" on subsequent reads, so reading `original` after the clone
  // must reject (and not hang).
  const original = streamRequest("locked after clone");
  const cloned = new Request(original, { body: undefined });
  expect(await cloned.text()).toBe("locked after clone");
  expect(async () => await original.text()).toThrow();
});

test("new Request(responseWithStream, init) inherits the Response body (Bun extension)", async () => {
  // Bun accepts a Response as the first argument to the Request constructor;
  // the same tee-via-js.gc.stream path needs to be taken so the clone does not
  // hang forever on a never-populated empty ByteStream.
  const response = new Response(Readable.toWeb(Readable.from([Buffer.from("from response")])));
  // Touching `.body` forces the Response to materialise its JS wrapper, which
  // moves the stream into `js.gc.stream` via `checkBodyStreamRef`.
  expect(response.body).toBeInstanceOf(ReadableStream);
  const req = new Request(response, { url: "http://localhost/from-response" });
  expect(await req.text()).toBe("from response");
});
