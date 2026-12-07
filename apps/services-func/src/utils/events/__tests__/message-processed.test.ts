import { Kafka } from "kafkajs";
import { describe, expect, it, vi } from "vitest";

import {
  aNewMessageWithoutContent,
  aRetrievedProfile,
} from "../../../__mocks__/mocks";
import { ProcessedMessageEvent } from "../message";
import { makeMessageProcessedPublisher } from "../message-processed";

const messageId = aNewMessageWithoutContent.id;
const notificationPayload = ProcessedMessageEvent.encode({
  blockedInboxOrChannels: [],
  messageId,
  profile: aRetrievedProfile,
});
const processed = {
  messageId,
  notificationPayload,
  outcome: "PROCESSED",
} as const;

const setup = () => {
  const kafka = new Kafka({ brokers: ["localhost:9092"] });
  const producer = kafka.producer();
  vi.spyOn(kafka, "producer").mockReturnValue(producer);
  vi.spyOn(producer, "connect").mockResolvedValue();
  const send = vi.spyOn(producer, "send").mockResolvedValue([]);
  const store = vi.fn().mockResolvedValue(undefined);
  return { publish: makeMessageProcessedPublisher(kafka, store), send, store };
};

describe("message-processed publisher", () => {
  it("stores the notification payload before publishing only its reference", async () => {
    const { publish, send, store } = setup();
    const notificationPayloadRef = `notifications/${messageId}.json`;
    await publish(processed);

    expect(store).toHaveBeenCalledExactlyOnceWith(
      notificationPayloadRef,
      notificationPayload,
    );
    expect(store).toHaveBeenCalledBefore(send);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        messages: [
          {
            key: messageId,
            value: JSON.stringify({
              messageId,
              notificationPayloadRef,
              outcome: "PROCESSED",
              schemaVersion: 2,
            }),
          },
        ],
        topic: "message-processed",
      }),
    );
  });

  it("does not publish a reference if saving its blob fails", async () => {
    const { publish, send, store } = setup();
    const error = new Error("storage unavailable");
    store.mockRejectedValueOnce(error);

    await expect(publish(processed)).rejects.toBe(error);
    expect(send).not.toHaveBeenCalled();
  });

  it("publishes failure without writing a notification blob", async () => {
    const { publish, send, store } = setup();
    await publish({ messageId, outcome: "FAILED" });

    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        messages: [
          {
            key: messageId,
            value: JSON.stringify({
              messageId,
              outcome: "FAILED",
              schemaVersion: 2,
            }),
          },
        ],
      }),
    );
    expect(store).not.toHaveBeenCalled();
  });
});
