import type { Producer } from "kafkajs";

import { GenericError } from "@pagopa/hexagonal-core";
import { describe, expect, it, vi } from "vitest";

import { MessageCreatedEventKafkaAdapter } from "../message-created-kafka.adapter.js";

const event = {
  defaultAddresses: {},
  messageId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
};

describe("MessageCreatedEventKafkaAdapter", () => {
  it("publishes the versioned event using messageId as the partition key", async () => {
    const send = vi.fn<Producer["send"]>().mockResolvedValue([]);
    const adapter = new MessageCreatedEventKafkaAdapter(
      { send },
      "message-created",
    );

    const result = await adapter.publish(event);

    expect(result.isOk()).toBe(true);
    expect(send).toHaveBeenCalledWith({
      acks: -1,
      messages: [
        {
          key: event.messageId,
          value: JSON.stringify({ ...event, schemaVersion: 1 }),
        },
      ],
      topic: "message-created",
    });
  });

  it("returns a GenericError when Kafka rejects the publish", async () => {
    const send = vi
      .fn<Producer["send"]>()
      .mockRejectedValue(new Error("broker unavailable"));
    const adapter = new MessageCreatedEventKafkaAdapter(
      { send },
      "message-created",
    );

    const result = await adapter.publish(event);

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toContain("broker unavailable");
  });
});
