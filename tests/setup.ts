// No test may call a real service: the test database can hold real keys (a platform AI key, WhatsApp tokens). Tests hand
// the code a fake instead. The database is not affected, as it does not use fetch.
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : String(input);
  throw new Error(`Tests must not make real network calls (to ${new URL(url).host}). Pass a fake.`);
}) as typeof fetch;
