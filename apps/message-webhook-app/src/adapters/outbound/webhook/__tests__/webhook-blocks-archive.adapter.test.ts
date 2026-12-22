import type { Logger } from "@pagopa/hexagonal-core";

import { CosmosClient, CosmosDiagnostics, FeedResponse } from "@azure/cosmos";
import { GenericError } from "@pagopa/hexagonal-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WebhookBlocksArchiveCosmosAdapter } from "../webhook-blocks-archive.adapter.js";

const serviceId = "01JR0QRJ8MX1PD06DE6X5FWXS5";
const webhookId = "b741336c-e238-4f86-bd23-a7837e571842";
const delivery = {
  blockId: "9c5e62a9-4d94-4f67-92fc-9bb7de4f2010",
  deliveryAttemptedAt: "2026-10-15T09:18:00.000Z",
  deliveryOutcome: "accepted",
  id: "9c5e62a9-4d94-4f67-92fc-9bb7de4f2010",
  responseStatus: 204,
  senderServiceId: serviceId,
  webhookId,
};
const logger: Logger = {
  debug: vi.fn(),
  error: vi.fn(),
  flush: vi.fn().mockResolvedValue(undefined),
  info: vi.fn(),
  trackEvent: vi.fn(),
  trackException: vi.fn(),
  warn: vi.fn(),
  with: vi.fn(),
};

const client = new CosmosClient({
  endpoint: "https://fake.documents.azure.com",
  key: "Zm9v",
});
const database = client.database("db");
const archiveContainer = database.container("webhook-blocks-archive");
vi.spyOn(client, "database").mockReturnValue(database);
vi.spyOn(database, "container").mockReturnValue(archiveContainer);
const iterator = archiveContainer.items.query<unknown>("SELECT * FROM c");
const queryMock = vi
  .spyOn(archiveContainer.items, "query")
  .mockReturnValue(iterator);
const fetchAllMock = vi.spyOn(iterator, "fetchAll");
const archiveAdapter = new WebhookBlocksArchiveCosmosAdapter(
  client,
  "db",
  "webhook-blocks-archive",
  logger,
);
const feedResponse = (documents: unknown[]) =>
  new FeedResponse(documents, {}, false, new CosmosDiagnostics());

beforeEach(() => {
  vi.clearAllMocks();
  fetchAllMock.mockReset().mockResolvedValue(feedResponse([delivery]));
});

describe("WebhookBlocksArchiveCosmosAdapter", () => {
  it("queries only the requested webhook partition and service, newest attempt first", async () => {
    const result = await archiveAdapter.getLatestDelivery(serviceId, webhookId);

    expect(queryMock).toHaveBeenCalledWith(
      {
        parameters: [
          { name: "@serviceId", value: serviceId },
          { name: "@webhookId", value: webhookId },
        ],
        query:
          "SELECT TOP 1 * FROM c WHERE c.senderServiceId = @serviceId AND c.webhookId = @webhookId ORDER BY c.deliveryAttemptedAt DESC",
      },
      { partitionKey: webhookId },
    );
    expect(result._unsafeUnwrap()).toEqual({
      deliveryAttemptedAt: delivery.deliveryAttemptedAt,
      deliveryOutcome: "accepted",
      responseStatus: 204,
    });
  });

  it("returns null when the archive has no deliveries", async () => {
    fetchAllMock.mockResolvedValueOnce(feedResponse([]));

    expect(
      (
        await archiveAdapter.getLatestDelivery(serviceId, webhookId)
      )._unsafeUnwrap(),
    ).toBeNull();
  });

  it.each([
    { deliveryOutcome: "http_error", responseStatus: 202 },
    { deliveryOutcome: "http_error", responseStatus: 500 },
    { deliveryOutcome: "timeout", responseStatus: null },
    { deliveryOutcome: "network_error", responseStatus: null },
  ])(
    "preserves $deliveryOutcome with status $responseStatus",
    async ({ deliveryOutcome, responseStatus }) => {
      fetchAllMock.mockResolvedValueOnce(
        feedResponse([{ ...delivery, deliveryOutcome, responseStatus }]),
      );

      expect(
        (
          await archiveAdapter.getLatestDelivery(serviceId, webhookId)
        )._unsafeUnwrap(),
      ).toMatchObject({ deliveryOutcome, responseStatus });
    },
  );

  it.each([
    { responseStatus: "204" },
    { responseStatus: 199 },
    { deliveryAttemptedAt: "invalid" },
    { senderServiceId: "01JR0QRJ8MX1PD06DE6X5FWXS6" },
    { webhookId: "b741336c-e238-4f86-bd23-a7837e571845" },
  ])("does not hide malformed diagnostics: %j", async (changes) => {
    fetchAllMock.mockResolvedValueOnce(
      feedResponse([{ ...delivery, ...changes }]),
    );

    const result = await archiveAdapter.getLatestDelivery(serviceId, webhookId);

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(logger.trackEvent).toHaveBeenCalledWith({
      name: "WebhookBlocksArchiveCosmosAdapter.getLatestDelivery.failed.parse",
      properties: { serviceId, webhookId },
    });
  });

  it("returns and logs an error if the archive query fails", async () => {
    fetchAllMock.mockRejectedValueOnce(new Error("Cosmos failed"));

    expect(
      (
        await archiveAdapter.getLatestDelivery(serviceId, webhookId)
      )._unsafeUnwrapErr(),
    ).toBeInstanceOf(GenericError);
    expect(logger.trackEvent).toHaveBeenCalledWith({
      name: "WebhookBlocksArchiveCosmosAdapter.getLatestDelivery.failed.query",
      properties: { serviceId, webhookId },
    });
  });
});
