import type { Consumer } from "kafkajs";

import { messageIDSchema } from "io-messages-common/domain/message";
import z from "zod";

const phaseTwoEventSchema = z.object({
  messageId: messageIDSchema,
  outcome: z.enum(["FAILED", "PROCESSED", "REJECTED"]),
  schemaVersion: z.literal(1),
});

const phaseThreeEventSchema = z
  .object({
    messageId: messageIDSchema,
    schemaVersion: z.literal(2),
  })
  .and(
    z.discriminatedUnion("outcome", [
      z.object({ outcome: z.literal("FAILED") }),
      z.object({
        notificationPayloadRef: z.string(),
        outcome: z.literal("PROCESSED"),
      }),
      z.object({
        outcome: z.literal("REJECTED"),
        rejectionReason: z.string().min(1),
      }),
    ]),
  )
  .refine(
    (event) =>
      event.outcome !== "PROCESSED" ||
      event.notificationPayloadRef === `notifications/${event.messageId}.json`,
    {
      message: "Invalid notification payload reference",
      path: ["notificationPayloadRef"],
    },
  );

const kafkaMessageProcessedSchema = z.union([
  phaseTwoEventSchema,
  phaseThreeEventSchema,
]);

export const runMessageProcessedConsumer = async (
  consumer: Pick<Consumer, "commitOffsets" | "run" | "subscribe">,
  forwardToQueue: (notificationPayloadRef: string) => Promise<void>,
): Promise<void> => {
  await consumer.subscribe({
    fromBeginning: true,
    topics: ["message-processed"],
  });
  await consumer.run({
    autoCommit: false,
    eachMessage: async ({ message, partition, topic }) => {
      if (message.value === null) {
        throw new Error(
          `Missing message-processed value at ${topic}:${partition}:${message.offset}`,
        );
      }

      const event = kafkaMessageProcessedSchema.parse(
        JSON.parse(message.value.toString("utf8")),
      );
      if (event.schemaVersion === 2 && event.outcome === "PROCESSED") {
        await forwardToQueue(event.notificationPayloadRef);
      }

      await consumer.commitOffsets([
        { offset: (BigInt(message.offset) + 1n).toString(), partition, topic },
      ]);
    },
  });
};
