import type { FastifyInstance } from "fastify";

import { GenericError, NotFoundError } from "@pagopa/hexagonal-core";
import fastify from "fastify";
import { err, ok } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GetWebhookUseCase } from "../../../../application/use-cases/get-webhook.use-case.js";

import { mountGetWebhookHandler } from "../get-webhook.handler.js";

const serviceId = "01JR0QRJ8MX1PD06DE6X5FWXS5";
const webhookId = "b741336c-e238-4f86-bd23-a7837e571842";
const url = `/api/v1/${serviceId}/webhooks/${webhookId}`;
const output = {
  callbackUrl: "https://notifiche.ente.example.org/io/events",
  lastDeliveryAt: "2026-10-15T09:18:00.000Z",
  lastDeliveryOutcome: "accepted" as const,
  lastDeliveryStatusCode: 204,
  webhookId,
};

describe("mountGetWebhookHandler", () => {
  let server: FastifyInstance;
  const useCase = vi.fn<GetWebhookUseCase>();

  beforeEach(() => {
    useCase.mockReset().mockResolvedValue(ok(output));
    server = fastify();
    mountGetWebhookHandler(server, useCase);
  });

  afterEach(async () => {
    await server.close();
  });

  it("maps the route parameters and only returns the public fields", async () => {
    useCase.mockResolvedValue(
      ok({
        ...output,
        secret: "must-not-be-returned",
        senderServiceId: serviceId,
      }),
    );

    const response = await server.inject({ method: "GET", url });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(output);
    expect(useCase).toHaveBeenCalledWith({ serviceId, webhookId });
  });

  it("includes the three last fields as null without deliveries", async () => {
    const withoutDelivery = {
      ...output,
      lastDeliveryAt: null,
      lastDeliveryOutcome: null,
      lastDeliveryStatusCode: null,
    };
    useCase.mockResolvedValue(ok(withoutDelivery));

    const response = await server.inject({ method: "GET", url });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(withoutDelivery);
  });

  it.each([
    `/api/v1/invalid/webhooks/${webhookId}`,
    `/api/v1/${serviceId}/webhooks/invalid`,
  ])("rejects invalid identifiers: %s", async (invalidUrl) => {
    const response = await server.inject({ method: "GET", url: invalidUrl });

    expect(response.statusCode).toBe(400);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
    expect(useCase).not.toHaveBeenCalled();
  });

  it.each([
    { error: new NotFoundError("webhook", "Webhook not found"), status: 404 },
    { error: new GenericError("Cosmos failed"), status: 500 },
  ])("returns $status as Problem Details", async ({ error, status }) => {
    useCase.mockResolvedValue(err(error));

    const response = await server.inject({ method: "GET", url });

    expect(response.statusCode).toBe(status);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
    expect(response.json()).toMatchObject({ status });
  });
});
