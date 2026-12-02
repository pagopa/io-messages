import type { Consumer, EachMessagePayload } from "kafkajs";

import { GenericError } from "@pagopa/hexagonal-core";
import { err, ok } from "neverthrow";
import { describe, expect, it, vi } from "vitest";

import { runMessageCreatedConsumer } from "../message-created.consumer.js";

const topic = "message-created";
const messageId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const record: EachMessagePayload = {
  heartbeat: async () => {},
  message: {
    attributes: 0,
    headers: {},
    key: Buffer.from(messageId),
    offset: "9007199254740993",
    timestamp: "0",
    value: Buffer.from(
      JSON.stringify({ defaultAddresses: {}, messageId, schemaVersion: 1 }),
    ),
  },
  partition: 1,
  pause: () => () => {},
  topic,
};

const setup = async () => {
  const consumer = {
    commitOffsets: vi.fn<Consumer["commitOffsets"]>().mockResolvedValue(),
    run: vi.fn<Consumer["run"]>().mockResolvedValue(),
    subscribe: vi.fn<Consumer["subscribe"]>().mockResolvedValue(),
  };
  const publish = vi.fn().mockResolvedValue(ok(undefined));
  await runMessageCreatedConsumer(consumer, topic, { publish });

  const options = consumer.run.mock.calls[0]?.[0];
  if (!options?.eachMessage) {
    throw new Error("Missing Kafka message handler");
  }
  return {
    autoCommit: options.autoCommit,
    consumer,
    eachMessage: options.eachMessage,
    publish,
  };
};

describe("message-created Kafka bridge", () => {
  it("forwards the existing queue payload before committing the next offset", async () => {
    const { autoCommit, consumer, eachMessage, publish } = await setup();
    publish.mockImplementationOnce(async () => {
      expect(consumer.commitOffsets).not.toHaveBeenCalled();
      return ok(undefined);
    });

    await eachMessage(record);

    expect(consumer.subscribe).toHaveBeenCalledWith({
      fromBeginning: true,
      topics: [topic],
    });
    expect(autoCommit).toBe(false);
    expect(publish).toHaveBeenCalledWith({ defaultAddresses: {}, messageId });
    expect(consumer.commitOffsets).toHaveBeenCalledWith([
      { offset: "9007199254740994", partition: 1, topic },
    ]);
  });

  it("does not commit when the queue rejects the message", async () => {
    const { consumer, eachMessage, publish } = await setup();
    const error = new GenericError("queue unavailable");
    publish.mockResolvedValueOnce(err(error));

    await expect(eachMessage(record)).rejects.toBe(error);
    expect(consumer.commitOffsets).not.toHaveBeenCalled();
  });

  it("does not enqueue or commit an unsupported Kafka event version", async () => {
    const { consumer, eachMessage, publish } = await setup();

    await expect(
      eachMessage({
        ...record,
        message: {
          ...record.message,
          value: Buffer.from(JSON.stringify({ messageId, schemaVersion: 2 })),
        },
      }),
    ).rejects.toThrow("schemaVersion");
    expect(publish).not.toHaveBeenCalled();
    expect(consumer.commitOffsets).not.toHaveBeenCalled();
  });
});
