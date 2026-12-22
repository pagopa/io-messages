import type { Container, CosmosClient, SqlQuerySpec } from "@azure/cosmos";
import type { Logger } from "@pagopa/hexagonal-core";
import type { Result } from "neverthrow";

import { GenericError } from "@pagopa/hexagonal-core";
import { ResultAsync, err, ok } from "neverthrow";
import z from "zod";

import type {
  WebhookBlocksArchiveRepository,
  WebhookDelivery,
} from "../../../application/ports/webhook-blocks-archive.js";

const cosmosWebhookDeliverySchema = z.object({
  blockId: z.uuid(),
  deliveryAttemptedAt: z.iso.datetime(),
  deliveryOutcome: z.enum([
    "accepted",
    "http_error",
    "timeout",
    "network_error",
  ]),
  id: z.uuid(),
  responseStatus: z.int().min(200).max(599).nullable(),
  senderServiceId: z.string().min(1),
  webhookId: z.uuid(),
});

export class WebhookBlocksArchiveCosmosAdapter
  implements WebhookBlocksArchiveRepository
{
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

  async getLatestDelivery(
    serviceId: string,
    webhookId: string,
  ): Promise<Result<WebhookDelivery | null, GenericError>> {
    const query: SqlQuerySpec = {
      parameters: [
        { name: "@serviceId", value: serviceId },
        { name: "@webhookId", value: webhookId },
      ],
      query:
        "SELECT TOP 1 * FROM c WHERE c.senderServiceId = @serviceId AND c.webhookId = @webhookId ORDER BY c.deliveryAttemptedAt DESC",
    };
    const queryResult = await ResultAsync.fromPromise(
      this.#container.items
        .query<unknown>(query, { partitionKey: webhookId })
        .fetchAll(),
      () => {
        this.logger.trackEvent({
          name: "WebhookBlocksArchiveCosmosAdapter.getLatestDelivery.failed.query",
          properties: { serviceId, webhookId },
        });
        return new GenericError("Unable to retrieve webhook delivery");
      },
    );
    if (queryResult.isErr()) {
      return err(queryResult.error);
    }
    if (queryResult.value.resources.length === 0) {
      return ok(null);
    }

    const parsed = cosmosWebhookDeliverySchema.safeParse(
      queryResult.value.resources[0],
    );
    if (
      !parsed.success ||
      parsed.data.senderServiceId !== serviceId ||
      parsed.data.webhookId !== webhookId
    ) {
      this.logger.trackEvent({
        name: "WebhookBlocksArchiveCosmosAdapter.getLatestDelivery.failed.parse",
        properties: { serviceId, webhookId },
      });
      return err(new GenericError("Invalid webhook delivery"));
    }

    return ok({
      deliveryAttemptedAt: parsed.data.deliveryAttemptedAt,
      deliveryOutcome: parsed.data.deliveryOutcome,
      responseStatus: parsed.data.responseStatus,
    });
  }
}
