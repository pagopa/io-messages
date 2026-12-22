import type {
  GenericError,
  NotFoundError,
  UseCase,
} from "@pagopa/hexagonal-core";

import { err, ok } from "neverthrow";

import type { WebhookRepository } from "../ports/webhook.js";
import type {
  WebhookBlocksArchiveRepository,
  WebhookDelivery,
} from "../ports/webhook-blocks-archive.js";

export interface GetWebhookInput {
  readonly serviceId: string;
  readonly webhookId: string;
}

export interface GetWebhookOutput {
  readonly callbackUrl: string;
  readonly lastDeliveryAt: null | string;
  readonly lastDeliveryOutcome: WebhookDelivery["deliveryOutcome"] | null;
  readonly lastDeliveryStatusCode: null | number;
  readonly webhookId: string;
}

export type GetWebhookUseCase = UseCase<
  GetWebhookInput,
  GetWebhookOutput,
  GenericError | NotFoundError
>;

export const makeGetWebhookUseCase =
  (
    webhookRepository: WebhookRepository,
    archiveRepository: WebhookBlocksArchiveRepository,
  ): GetWebhookUseCase =>
  async ({ serviceId, webhookId }) => {
    const webhookResult = await webhookRepository.getWebhook(
      serviceId,
      webhookId,
    );
    if (webhookResult.isErr()) {
      return err(webhookResult.error);
    }

    const deliveryResult = await archiveRepository.getLatestDelivery(
      serviceId,
      webhookId,
    );
    if (deliveryResult.isErr()) {
      return err(deliveryResult.error);
    }

    const webhook = webhookResult.value;
    const delivery = deliveryResult.value;
    return ok({
      callbackUrl: webhook.callbackUrl,
      lastDeliveryAt: delivery?.deliveryAttemptedAt ?? null,
      lastDeliveryOutcome: delivery?.deliveryOutcome ?? null,
      lastDeliveryStatusCode: delivery?.responseStatus ?? null,
      webhookId: webhook.webhookId,
    });
  };
