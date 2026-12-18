import type { Container, CosmosClient } from "@azure/cosmos";
import type { Logger } from "@pagopa/hexagonal-core";

import { ErrorResponse, RestError } from "@azure/cosmos";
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
    const readResult = await ResultAsync.fromPromise(
      this.#container.item(webhookId, serviceId).read(),
      (error) => {
        const statusCode =
          error instanceof ErrorResponse
            ? Number(error.code)
            : error instanceof RestError
              ? error.statusCode
              : undefined;
        if (statusCode === 404) {
          return new NotFoundError("webhook", "Webhook not found");
        }
        this.logger.trackEvent({
          name: "WebhookCosmosAdapter.getWebhook.failed.read",
          properties: { serviceId, webhookId },
        });
        return new GenericError("Unable to retrieve webhook configuration");
      },
    );
    if (readResult.isErr()) {
      return err(readResult.error);
    }
    if (!readResult.value.resource) {
      return err(new NotFoundError("webhook", "Webhook not found"));
    }

    const parsed = cosmosWebhookSchema.safeParse(readResult.value.resource);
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
