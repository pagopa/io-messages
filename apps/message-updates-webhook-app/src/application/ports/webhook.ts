import type { GenericError, NotFoundError } from "@pagopa/hexagonal-core";
import type { Result } from "neverthrow";

import z from "zod";

export const webhookSchema = z.object({
  callbackUrl: z.url({ protocol: /^https$/ }),
  senderServiceId: z.string().min(1),
  webhookId: z.uuid(),
});
export type Webhook = z.infer<typeof webhookSchema>;

export interface WebhookRepository {
  getWebhook(
    serviceId: string,
    webhookId: string,
  ): Promise<Result<Webhook, GenericError | NotFoundError>>;
}
