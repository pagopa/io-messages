import type { InvocationContext } from "@azure/functions";
import type { RejectionReason } from "@pagopa/io-functions-commons/dist/generated/definitions/v2/RejectionReason";
import type { Kafka } from "kafkajs";

type MessageProcessedEvent = {
  readonly messageId: string;
} & (
  | { readonly outcome: "FAILED" | "PROCESSED" }
  | { readonly outcome: "REJECTED"; readonly rejectionReason: RejectionReason }
);

export type MessageProcessedPublisher = (
  event: MessageProcessedEvent,
) => Promise<void>;

export const makeMessageProcessedPublisher = (
  kafka: Kafka,
): MessageProcessedPublisher => {
  const producer = kafka.producer({ allowAutoTopicCreation: false });
  let connection: Promise<void> | undefined;

  return async (event) => {
    await (connection ??= producer.connect().catch((error) => {
      connection = undefined;
      throw error;
    }));
    await producer.send({
      acks: -1,
      messages: [
        {
          key: event.messageId,
          value: JSON.stringify({ ...event, schemaVersion: 1 }),
        },
      ],
      timeout: 5000,
      topic: "message-processed",
    });
  };
};

export const publishMessageProcessed = async (
  context: InvocationContext,
  publish: MessageProcessedPublisher | undefined,
  event: MessageProcessedEvent,
): Promise<void> => {
  if (!publish) {
    return;
  }

  try {
    await publish(event);
  } catch (error) {
    // A Kafka failure must not replay Azure processing after state was persisted.
    context.error("MessageProcessed.publish.failed", {
      error: String(error),
      messageId: event.messageId,
      outcome: event.outcome,
    });
  }
};
