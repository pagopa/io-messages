import type { GenericError } from "@pagopa/hexagonal-core";
import type { Result } from "neverthrow";

import z from "zod";

export const webhookDeliverySchema = z.object({
  deliveryAttemptedAt: z.iso.datetime(),
  deliveryOutcome: z.enum([
    "accepted",
    "http_error",
    "timeout",
    "network_error",
  ]),
  responseStatus: z.int().min(200).max(599).nullable(),
});
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;

export interface WebhookBlocksArchiveRepository {
  getLatestDelivery(
    serviceId: string,
    webhookId: string,
  ): Promise<Result<WebhookDelivery | null, GenericError>>;
}
