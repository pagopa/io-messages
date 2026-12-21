import type { Container, CosmosClient, SqlQuerySpec } from "@azure/cosmos";
import type { Logger } from "@pagopa/hexagonal-core";

import { GenericError, NotFoundError } from "@pagopa/hexagonal-core";
import { ResultAsync, err, ok } from "neverthrow";
import z from "zod";

import type { WebhookRepository } from "../../../application/ports/webhook.js";

const cosmosWebhookSchema = z.object({
  callbackUrl: z.url({ protocol: /^https$/ }),
  id: z.uuid(),
  senderServiceId: z.string().min(1),
  webhookId: z.uuid(),
});

export class WebhookCosmosAdapter implements WebhookRepository {
  #container: Container;

  constructor(
    cosmosClient: CosmosClient,
    databaseName: string,
    containerName: string,
    private logger: Logger,
  ) {
    this.#container = cosmosClient
      .database(databaseName)
      .container(containerName);
  }

  async getWebhook(serviceId: string, webhookId: string) {
    const query: SqlQuerySpec = {
      parameters: [{ name: "@webhookId", value: webhookId }],
      query: "SELECT TOP 1 * FROM c WHERE c.webhookId = @webhookId",
    };
    const queryResult = await ResultAsync.fromPromise(
      this.#container.items
        .query<unknown>(query, { partitionKey: serviceId })
        .fetchAll(),
      () => {
        this.logger.trackEvent({
          name: "WebhookCosmosAdapter.getWebhook.failed.query",
          properties: { serviceId, webhookId },
        });
        return new GenericError("Unable to retrieve webhook configuration");
      },
    );
    if (queryResult.isErr()) {
      return err(queryResult.error);
    }
    const [resource] = queryResult.value.resources;
    if (!resource) {
      return err(new NotFoundError("webhook", "Webhook not found"));
    }

    const parsed = cosmosWebhookSchema.safeParse(resource);
    if (
      !parsed.success ||
      parsed.data.senderServiceId !== serviceId ||
      parsed.data.webhookId !== webhookId
    ) {
      this.logger.trackEvent({
        name: "WebhookCosmosAdapter.getWebhook.failed.parse",
        properties: { serviceId, webhookId },
      });
      return err(new GenericError("Invalid webhook configuration"));
    }

    return ok({
      callbackUrl: parsed.data.callbackUrl,
      senderServiceId: parsed.data.senderServiceId,
      webhookId: parsed.data.webhookId,
    });
  }
}
