import { GenericError, NotFoundError } from "@pagopa/hexagonal-core";
import { err, ok } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Webhook } from "../../ports/webhook.js";
import type { WebhookDelivery } from "../../ports/webhook-blocks-archive.js";

import { makeGetWebhookUseCase } from "../get-webhook.use-case.js";

const webhook: Webhook = {
  callbackUrl: "https://notifiche.ente.example.org/io/events",
  senderServiceId: "01JR0QRJ8MX1PD06DE6X5FWXS5",
  webhookId: "b741336c-e238-4f86-bd23-a7837e571842",
};
const input = {
  serviceId: webhook.senderServiceId,
  webhookId: webhook.webhookId,
};
const delivery: WebhookDelivery = {
  deliveryAttemptedAt: "2026-10-15T09:18:00.000Z",
  deliveryOutcome: "accepted",
  responseStatus: 204,
};
const getWebhook = vi.fn();
const getLatestDelivery = vi.fn();
const useCase = makeGetWebhookUseCase({ getWebhook }, { getLatestDelivery });

describe("makeGetWebhookUseCase", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getWebhook.mockResolvedValue(ok(webhook));
    getLatestDelivery.mockResolvedValue(ok(delivery));
  });

  it("combines configuration and latest delivery for the requested service and webhook", async () => {
    const result = await useCase(input);

    expect(result._unsafeUnwrap()).toEqual({
      callbackUrl: webhook.callbackUrl,
      lastDeliveryAt: delivery.deliveryAttemptedAt,
      lastDeliveryOutcome: "accepted",
      lastDeliveryStatusCode: 204,
      webhookId: webhook.webhookId,
    });
    expect(getWebhook).toHaveBeenCalledWith(input.serviceId, input.webhookId);
    expect(getLatestDelivery).toHaveBeenCalledWith(
      input.serviceId,
      input.webhookId,
    );
  });

  it("returns all diagnostic fields as null before the first delivery", async () => {
    getLatestDelivery.mockResolvedValue(ok(null));

    expect((await useCase(input))._unsafeUnwrap()).toEqual({
      callbackUrl: webhook.callbackUrl,
      lastDeliveryAt: null,
      lastDeliveryOutcome: null,
      lastDeliveryStatusCode: null,
      webhookId: webhook.webhookId,
    });
  });

  it.each(["timeout", "network_error"] as const)(
    "preserves %s diagnostics without an HTTP response",
    async (deliveryOutcome) => {
      getLatestDelivery.mockResolvedValue(
        ok({ ...delivery, deliveryOutcome, responseStatus: null }),
      );

      expect((await useCase(input))._unsafeUnwrap()).toMatchObject({
        lastDeliveryAt: delivery.deliveryAttemptedAt,
        lastDeliveryOutcome: deliveryOutcome,
        lastDeliveryStatusCode: null,
      });
    },
  );

  it.each([
    new NotFoundError("webhook", "Webhook not found"),
    new GenericError("Cosmos read failed"),
  ])(
    "propagates configuration errors without querying the archive",
    async (error) => {
      getWebhook.mockResolvedValue(err(error));

      expect((await useCase(input))._unsafeUnwrapErr()).toBe(error);
      expect(getLatestDelivery).not.toHaveBeenCalled();
    },
  );

  it("does not turn archive failures into a response without delivery", async () => {
    const error = new GenericError("Cosmos query failed");
    getLatestDelivery.mockResolvedValue(err(error));

    expect((await useCase(input))._unsafeUnwrapErr()).toBe(error);
  });
});
