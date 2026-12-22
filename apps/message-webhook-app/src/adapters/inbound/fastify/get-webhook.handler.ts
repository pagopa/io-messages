import type { FastifyInstance } from "fastify";

import { ProblemDetailsSchema, defineRoute } from "@pagopa/hexagonal-core";
import { mountFastifyRoute } from "@pagopa/hexagonal-fastify";
import z from "zod";

import type { GetWebhookUseCase } from "../../../application/use-cases/get-webhook.use-case.js";

import {
  GetWebhookResponseSchema,
  toGetWebhookResponse,
} from "./dto/get-webhook.dto.js";

const getWebhookContract = defineRoute({
  method: "get",
  path: "/api/v1/{serviceId}/webhooks/{webhook_id}",
  request: {
    path: z.object({
      serviceId: z.ulid(),
      webhook_id: z.uuid(),
    }),
  },
  response: {
    200: GetWebhookResponseSchema,
    400: ProblemDetailsSchema,
    404: ProblemDetailsSchema,
    500: ProblemDetailsSchema,
  },
});

export const mountGetWebhookHandler = (
  server: FastifyInstance,
  useCase: GetWebhookUseCase,
): void => {
  mountFastifyRoute(server, {
    contract: getWebhookContract,
    inputMapper: (request) => ({
      serviceId: request.path.serviceId,
      webhookId: request.path.webhook_id,
    }),
    outputMapper: toGetWebhookResponse,
    useCase,
  });
};
