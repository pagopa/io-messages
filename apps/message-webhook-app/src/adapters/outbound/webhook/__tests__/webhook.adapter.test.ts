import type { Logger } from "@pagopa/hexagonal-core";

import { CosmosClient, CosmosDiagnostics, FeedResponse } from "@azure/cosmos";
import { GenericError, NotFoundError } from "@pagopa/hexagonal-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WebhookCosmosAdapter } from "../webhook.adapter.js";

const serviceId = "01JR0QRJ8MX1PD06DE6X5FWXS5";
const webhookId = "b741336c-e238-4f86-bd23-a7837e571842";
const webhook = {
  _etag: "etag",
  _rid: "rid",
  _self: "self",
  _ts: 1,
  callbackUrl: "https://notifiche.ente.example.org/io/events",
  id: "5f0f2a3e-91b4-4a52-b6c1-0d7e2c8a4b11",
  secret: "must-not-be-returned",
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
const configContainer = database.container("webhook");
vi.spyOn(client, "database").mockReturnValue(database);
vi.spyOn(database, "container").mockReturnValue(configContainer);
const iterator = configContainer.items.query<unknown>("SELECT * FROM c");
const queryMock = vi
  .spyOn(configContainer.items, "query")
  .mockReturnValue(iterator);
const fetchAllMock = vi.spyOn(iterator, "fetchAll");
const configAdapter = new WebhookCosmosAdapter(client, "db", "webhook", logger);
const feedResponse = (documents: unknown[]) =>
  new FeedResponse(documents, {}, false, new CosmosDiagnostics());

beforeEach(() => {
  vi.clearAllMocks();
  fetchAllMock.mockReset().mockResolvedValue(feedResponse([webhook]));
});

describe("WebhookCosmosAdapter", () => {
  it("queries by webhookId within the service partition and strips the secret and Cosmos metadata", async () => {
    const result = await configAdapter.getWebhook(serviceId, webhookId);

    expect(queryMock).toHaveBeenCalledWith(
      {
        parameters: [{ name: "@webhookId", value: webhookId }],
        query: "SELECT TOP 1 * FROM c WHERE c.webhookId = @webhookId",
      },
      { partitionKey: serviceId },
    );
    expect(result._unsafeUnwrap()).toEqual({
      callbackUrl: webhook.callbackUrl,
      senderServiceId: serviceId,
      webhookId,
    });
  });

  it("returns NotFoundError when no configuration matches", async () => {
    fetchAllMock.mockResolvedValueOnce(feedResponse([]));

    const result = await configAdapter.getWebhook(serviceId, webhookId);

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError);
  });

  it.each([
    { callbackUrl: "http://insecure.example.org" },
    { senderServiceId: "01JR0QRJ8MX1PD06DE6X5FWXS6" },
    { webhookId: "b741336c-e238-4f86-bd23-a7837e571845" },
  ])("rejects malformed or mismatched configuration: %j", async (changes) => {
    fetchAllMock.mockResolvedValueOnce(
      feedResponse([{ ...webhook, ...changes }]),
    );

    const result = await configAdapter.getWebhook(serviceId, webhookId);

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(logger.trackEvent).toHaveBeenCalledWith({
      name: "WebhookCosmosAdapter.getWebhook.failed.parse",
      properties: { serviceId, webhookId },
    });
  });

  it("logs dependency failures without including document contents", async () => {
    fetchAllMock.mockRejectedValueOnce(new Error("dependency failed"));

    const result = await configAdapter.getWebhook(serviceId, webhookId);

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(logger.trackEvent).toHaveBeenCalledWith({
      name: "WebhookCosmosAdapter.getWebhook.failed.query",
      properties: { serviceId, webhookId },
    });
  });
});
