import type { Logger } from "@pagopa/hexagonal-core";

import {
  CosmosClient,
  CosmosDiagnostics,
  ErrorResponse,
  ItemResponse,
  RestError,
} from "@azure/cosmos";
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
  id: webhookId,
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
const item = configContainer.item(webhookId, serviceId);
const itemMock = vi.spyOn(configContainer, "item").mockReturnValue(item);
const readMock = vi.spyOn(item, "read");
const configAdapter = new WebhookCosmosAdapter(client, "db", "webhook", logger);
const itemResponse = (document = webhook) =>
  new ItemResponse(document, {}, 200, 0, item, new CosmosDiagnostics());

beforeEach(() => {
  vi.clearAllMocks();
  readMock.mockReset().mockResolvedValue(itemResponse());
});

describe("WebhookCosmosAdapter", () => {
  it("performs a partitioned point read and strips the secret and Cosmos metadata", async () => {
    const result = await configAdapter.getWebhook(serviceId, webhookId);

    expect(itemMock).toHaveBeenCalledWith(webhookId, serviceId);
    expect(result._unsafeUnwrap()).toEqual({
      callbackUrl: webhook.callbackUrl,
      senderServiceId: serviceId,
      webhookId,
    });
  });

  it.each(["sdk", "transport"])(
    "maps a %s 404 to NotFoundError",
    async (kind) => {
      const error = new ErrorResponse("missing");
      error.code = 404;
      readMock.mockRejectedValueOnce(
        kind === "sdk" ? error : new RestError("missing", { statusCode: 404 }),
      );

      const result = await configAdapter.getWebhook(serviceId, webhookId);

      expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError);
    },
  );

  it.each([
    { callbackUrl: "http://insecure.example.org" },
    { senderServiceId: "01JR0QRJ8MX1PD06DE6X5FWXS6" },
  ])("rejects malformed or mismatched configuration: %j", async (changes) => {
    readMock.mockResolvedValueOnce(itemResponse({ ...webhook, ...changes }));

    const result = await configAdapter.getWebhook(serviceId, webhookId);

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(logger.trackEvent).toHaveBeenCalledWith({
      name: "WebhookCosmosAdapter.getWebhook.failed.parse",
      properties: { serviceId, webhookId },
    });
  });

  it("logs dependency failures without including document contents", async () => {
    readMock.mockRejectedValueOnce(new Error("dependency failed"));

    const result = await configAdapter.getWebhook(serviceId, webhookId);

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(logger.trackEvent).toHaveBeenCalledWith({
      name: "WebhookCosmosAdapter.getWebhook.failed.read",
      properties: { serviceId, webhookId },
    });
  });
});
