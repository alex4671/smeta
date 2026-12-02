import { expect, test } from "@playwright/test";

const WEBHOOK = "/api/webhooks/yookassa";
const ALLOWED_IP = "77.75.156.11";

/**
 * The endpoint exists on the real server and enforces its method, address and
 * payload rules without touching the provider: none of these requests gets as
 * far as a network call.
 */
test("answers GET with 405 and an Allow header", async ({ request }) => {
  const response = await request.get(WEBHOOK);

  expect(response.status()).toBe(405);
  expect(response.headers()["allow"]).toBe("POST");
});

test("rejects a notification from outside the published ranges", async ({
  request,
}) => {
  const response = await request.post(WEBHOOK, {
    headers: { "x-forwarded-for": "203.0.113.9" },
    data: {
      type: "notification",
      event: "payment.succeeded",
      object: { id: "unknown-object" },
    },
  });

  expect(response.status()).toBe(403);
});

test("rejects a malformed payload from an allowed address", async ({
  request,
}) => {
  const response = await request.post(WEBHOOK, {
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ALLOWED_IP,
    },
    data: "{not json",
  });

  expect(response.status()).toBe(400);
});

test("accepts and ignores an unknown event from an allowed address", async ({
  request,
}) => {
  const response = await request.post(WEBHOOK, {
    headers: { "x-forwarded-for": ALLOWED_IP },
    data: {
      type: "notification",
      event: "refund.created",
      object: { id: "unknown-object" },
    },
  });

  expect(response.status()).toBe(200);
});
