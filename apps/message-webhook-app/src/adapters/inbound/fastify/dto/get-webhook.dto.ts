import z from "zod";

import type { GetWebhookOutput } from "../../../../application/use-cases/get-webhook.use-case.js";

export const GetWebhookResponseSchema = z.object({
  callbackUrl: z.url({ protocol: /^https$/ }),
  lastDeliveryAt: z.iso.datetime().nullable(),
  lastDeliveryOutcome: z
    .enum(["accepted", "http_error", "timeout", "network_error"])
    .nullable(),
  lastDeliveryStatusCode: z.int().min(100).max(599).nullable(),
  webhookId: z.uuid(),
});
type GetWebhookResponse = z.infer<typeof GetWebhookResponseSchema>;

export const toGetWebhookResponse = (
  output: GetWebhookOutput,
): GetWebhookResponse => ({
  callbackUrl: output.callbackUrl,
  lastDeliveryAt: output.lastDeliveryAt,
  lastDeliveryOutcome: output.lastDeliveryOutcome,
  lastDeliveryStatusCode: output.lastDeliveryStatusCode,
  webhookId: output.webhookId,
});
