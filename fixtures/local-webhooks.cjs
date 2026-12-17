const senderServiceId = "01JR0QRJ8MX1PD06DE6X5FWXS5";
const otherServiceId = "01JR0QRJ8MX1PD06DE6X5FWXS6";

const webhooks = [
  {
    id: "b741336c-e238-4f86-bd23-a7837e571842",
    senderServiceId,
    callbackUrl: "https://notifiche.ente.example.org/io/events",
  },
  {
    id: "b741336c-e238-4f86-bd23-a7837e571845",
    senderServiceId: otherServiceId,
    callbackUrl: "https://notifiche.altro-ente.example.org/io/events",
  },
].map((webhook) => ({
  ...webhook,
  webhookId: webhook.id,
  secret: "whsec_local_fixture_not_a_real_secret",
  status: "active",
  createdAt: "2026-10-01T10:00:00.000Z",
  updatedAt: "2026-10-15T09:18:00.000Z",
}));

const webhookEvents = [
  {
    eventId: "9c5e62a9-4d94-4f67-92fc-9bb7de4f2010",
    senderServiceId,
    webhookId: "b741336c-e238-4f86-bd23-a7837e571842",
    deliveryAttemptedAt: "2026-10-15T09:18:00.000Z",
    responseStatus: "204",
    deliveryOutcome: "accepted",
  },
].map((event) => ({
  ...event,
  id: event.eventId,
  eventType: "message.status.processed",
  messageId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  messageStatus: "PROCESSED",
  messageIsRead: false,
}));

module.exports = { webhooks, webhookEvents };
