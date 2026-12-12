import assert from "node:assert/strict";
import test from "node:test";
import { waitForServer } from "../app/src/state/online.ts";

function fakeClient(connected: boolean) {
  let listener: ((s: { isWebSocketConnected: boolean }) => void) | null = null;
  let unsubscribed = false;
  return {
    client: {
      connectionState: () => ({ isWebSocketConnected: connected }),
      subscribeToConnectionState: (
        cb: (s: { isWebSocketConnected: boolean }) => void,
      ) => {
        listener = cb;
        return () => {
          unsubscribed = true;
        };
      },
    },
    connect: () => listener?.({ isWebSocketConnected: true }),
    unsubscribed: () => unsubscribed,
  };
}

test("waitForServer: connected socket resolves at once", async () => {
  assert.equal(await waitForServer(fakeClient(true).client, 10), true);
});

test('waitForServer: offline gives up instead of hanging (free alarm "Saving…" forever on the emulator)', async () => {
  const fake = fakeClient(false);
  assert.equal(await waitForServer(fake.client, 20), false);
  assert.equal(fake.unsubscribed(), true);
});

test("waitForServer: a connection that arrives in time counts", async () => {
  const fake = fakeClient(false);
  const pending = waitForServer(fake.client, 1000);
  fake.connect();
  assert.equal(await pending, true);
  assert.equal(fake.unsubscribed(), true);
});
