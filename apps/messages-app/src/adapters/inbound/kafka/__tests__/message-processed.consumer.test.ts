import type { Consumer, EachMessagePayload } from "kafkajs";

import { ContainerClient } from "@azure/storage-blob";
import { describe, expect, it, vi } from "vitest";

import { makeProcessedMessageQueueForwarder } from "../../../outbound/message/processed-message-queue.adapter.js";
import { runMessageProcessedConsumer } from "../message-processed.consumer.js";

const topic = "message-processed";
const messageId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const notificationPayloadRef = `notifications/${messageId}.json`;
const processed = {
  messageId,
  notificationPayloadRef,
  outcome: "PROCESSED",
  schemaVersion: 2,
};

const record = (event: unknown): EachMessagePayload => ({
  heartbeat: async () => {},
  message: {
    attributes: 0,
    headers: {},
    key: Buffer.from(messageId),
    offset: "9007199254740993",
    timestamp: "0",
    value: Buffer.from(JSON.stringify(event)),
  },
  partition: 1,
  pause: () => () => {},
  topic,
});

const notificationJson = JSON.stringify({
  blockedInboxOrChannels: [],
  messageId,
  profile: { isEmailEnabled: false },
});
const setup = async () => {
  const consumer = {
    commitOffsets: vi.fn<Consumer["commitOffsets"]>().mockResolvedValue(),
    run: vi.fn<Consumer["run"]>().mockResolvedValue(),
    subscribe: vi.fn<Consumer["subscribe"]>().mockResolvedValue(),
  };
  const container = new ContainerClient(
    "https://example.test/processing-message",
  );
  const blob = container.getBlobClient(notificationPayloadRef);
  const readBlob = vi.spyOn(container, "getBlobClient").mockReturnValue(blob);
  const download = vi
    .spyOn(blob, "downloadToBuffer")
    .mockResolvedValue(Buffer.from(notificationJson));
  const enqueue = vi
    .fn<(messageText: string) => Promise<unknown>>()
    .mockResolvedValue(undefined);
  await runMessageProcessedConsumer(
    consumer,
    makeProcessedMessageQueueForwarder(container, { sendMessage: enqueue }),
  );
  const options = consumer.run.mock.calls[0]?.[0];
  if (!options?.eachMessage) {
    throw new Error("Missing Kafka message handler");
  }
  return {
    autoCommit: options.autoCommit,
    consumer,
    download,
    eachMessage: options.eachMessage,
    enqueue,
    readBlob,
  };
};

describe("message-processed Kafka bridge", () => {
  it("forwards the unchanged notification payload before committing", async () => {
    const { autoCommit, consumer, download, eachMessage, enqueue, readBlob } =
      await setup();
    enqueue.mockImplementationOnce(async () => {
      expect(consumer.commitOffsets).not.toHaveBeenCalled();
    });

    await eachMessage(record(processed));

    expect(consumer.subscribe).toHaveBeenCalledWith({
      fromBeginning: true,
      topics: [topic],
    });
    expect(autoCommit).toBe(false);
    expect(readBlob).toHaveBeenCalledExactlyOnceWith(notificationPayloadRef);
    expect(download).toHaveBeenCalledBefore(enqueue);
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(
      Buffer.from(notificationJson).toString("base64"),
    );
    expect(consumer.commitOffsets).toHaveBeenCalledExactlyOnceWith([
      { offset: "9007199254740994", partition: 1, topic },
    ]);
  });

  it.each([
    { outcome: "PROCESSED", schemaVersion: 1 },
    {
      outcome: "REJECTED",
      rejectionReason: "USER_NOT_FOUND",
      schemaVersion: 2,
    },
    { outcome: "FAILED", schemaVersion: 2 },
  ])("commits skipped records: %o", async (event) => {
    const { consumer, eachMessage, enqueue, readBlob } = await setup();
    await eachMessage(record({ messageId, ...event }));
    expect(readBlob).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(consumer.commitOffsets).toHaveBeenCalledOnce();
  });

  it.each(["download", "enqueue"] as const)(
    "does not commit when %s fails",
    async (step) => {
      const setupResult = await setup();
      const error = new Error("storage unavailable");
      setupResult[step].mockRejectedValueOnce(error);

      await expect(setupResult.eachMessage(record(processed))).rejects.toBe(
        error,
      );
      expect(setupResult.consumer.commitOffsets).not.toHaveBeenCalled();
    },
  );

  it("rejects a blob reference for another message without committing", async () => {
    const { consumer, eachMessage, readBlob } = await setup();
    await expect(
      eachMessage(
        record({
          ...processed,
          notificationPayloadRef: "notifications/other.json",
        }),
      ),
    ).rejects.toThrow("Invalid notification payload reference");
    expect(readBlob).not.toHaveBeenCalled();
    expect(consumer.commitOffsets).not.toHaveBeenCalled();
  });
});
