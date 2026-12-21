const senderServiceId = "01JR0QRJ8MX1PD06DE6X5FWXS5";
const otherServiceId = "01JR0QRJ8MX1PD06DE6X5FWXS6";

const webhooks = [
  {
    id: "5f0f2a3e-91b4-4a52-b6c1-0d7e2c8a4b11",
    webhookId: "b741336c-e238-4f86-bd23-a7837e571842",
    senderServiceId,
    callbackUrl: "https://webhook.callbacl.url.example/events",
  },
  {
    id: "5f0f2a3e-91b4-4a52-b6c1-0d7e2c8a4b12",
    webhookId: "b741336c-e238-4f86-bd23-a7837e571845",
    senderServiceId: otherServiceId,
    callbackUrl: "https://notifiche.altro-ente.example.org/io/events",
  },
].map((webhook) => ({
  ...webhook,
  secret: "whsec_local_fixture_not_a_real_secret",
  status: "active",
  createdAt: "2026-10-01T10:00:00.000Z",
  updatedAt: "2026-10-15T09:18:00.000Z",
}));

// The most recent attempt (2026-10-16, HTTP 500) is deliberately not the last
// one listed, so the GET can only return it by ordering on deliveryAttemptedAt.
const webhookBlocks = [
  {
    id: "c3a1d7e4-2b6f-4e90-8a35-1f4b9d6c7e21",
    blockId: "9c5e62a9-4d94-4f67-92fc-9bb7de4f2010",
    deliveryAttemptedAt: "2026-10-15T09:18:00.000Z",
    responseStatus: 204,
    deliveryOutcome: "accepted",
  },
  {
    id: "c3a1d7e4-2b6f-4e90-8a35-1f4b9d6c7e22",
    blockId: "9c5e62a9-4d94-4f67-92fc-9bb7de4f2012",
    deliveryAttemptedAt: "2026-10-16T08:30:00.000Z",
    responseStatus: 500,
    deliveryOutcome: "http_error",
  },
  {
    id: "c3a1d7e4-2b6f-4e90-8a35-1f4b9d6c7e23",
    blockId: "9c5e62a9-4d94-4f67-92fc-9bb7de4f2011",
    deliveryAttemptedAt: "2026-10-14T07:00:00.000Z",
    responseStatus: null,
    deliveryOutcome: "timeout",
  },
].map((block) => ({
  ...block,
  senderServiceId,
  webhookId: "b741336c-e238-4f86-bd23-a7837e571842",
  eventType: "message.status.processed",
  messageId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  messageStatus: "PROCESSED",
  messageIsRead: false,
}));

module.exports = { webhooks, webhookBlocks };
