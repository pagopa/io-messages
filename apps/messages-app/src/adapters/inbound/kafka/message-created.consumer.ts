import type { Consumer } from "kafkajs";

import { messageIDSchema } from "io-messages-common/domain/message";
import z from "zod";

import type { MessageCreatedEventPublisher } from "../../../application/ports/message-created-event.js";

const kafkaMessageCreatedSchema = z.object({
  defaultAddresses: z.object({ email: z.email().optional() }).optional(),
  messageId: messageIDSchema,
  schemaVersion: z.literal(1),
});

export const runMessageCreatedConsumer = async (
  consumer: Pick<Consumer, "commitOffsets" | "run" | "subscribe">,
  topic: string,
  queuePublisher: MessageCreatedEventPublisher,
): Promise<void> => {
  await consumer.subscribe({ fromBeginning: true, topics: [topic] });
  await consumer.run({
    autoCommit: false,
    eachMessage: async ({ message, partition, topic }) => {
      if (message.value === null) {
        throw new Error(
          `Missing message-created value at ${topic}:${partition}:${message.offset}`,
        );
      }

      const { defaultAddresses, messageId } = kafkaMessageCreatedSchema.parse(
        JSON.parse(message.value.toString("utf8")),
      );
      const result = await queuePublisher.publish({
        defaultAddresses,
        messageId,
      });
      if (result.isErr()) {
        throw result.error;
      }

      await consumer.commitOffsets([
        { offset: (BigInt(message.offset) + 1n).toString(), partition, topic },
      ]);
    },
  });
};
