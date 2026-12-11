import type { Producer } from "kafkajs";

import { describe, expect, it, vi } from "vitest";

import { MessageStatusEventKafkaAdapter } from "../message-status-kafka.adapter.js";

const messageId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

describe("MessageStatusEventKafkaAdapter", () => {
  it.each(["message-read", "message-archived"] as const)(
    "publishes the minimal payload to %s",
    async (type) => {
      const send = vi.fn<Producer["send"]>().mockResolvedValue([]);
      const publisher = new MessageStatusEventKafkaAdapter({ send });

      expect((await publisher.publish({ messageId, type })).isOk()).toBe(true);
      expect(send).toHaveBeenCalledExactlyOnceWith({
        acks: -1,
        messages: [
          {
            key: messageId,
            value: JSON.stringify({ messageId, schemaVersion: 1 }),
          },
        ],
        topic: type,
      });
    },
  );
});
