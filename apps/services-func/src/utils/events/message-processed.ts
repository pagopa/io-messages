import type { InvocationContext } from "@azure/functions";
import type { RejectionReason } from "@pagopa/io-functions-commons/dist/generated/definitions/v2/RejectionReason";
import type { Kafka } from "kafkajs";

import type { ProcessedMessageEvent } from "./message";

type NotificationPayload = ReturnType<typeof ProcessedMessageEvent.encode>;

type MessageProcessedEvent = {
  readonly messageId: string;
} & (
  | {
      readonly notificationPayload: NotificationPayload;
      readonly outcome: "PROCESSED";
    }
  | { readonly outcome: "FAILED" }
  | { readonly outcome: "REJECTED"; readonly rejectionReason: RejectionReason }
);

export type MessageProcessedPublisher = (
  event: MessageProcessedEvent,
) => Promise<void>;

export const makeMessageProcessedPublisher = (
  kafka: Kafka,
  storeNotificationPayload: (
    blobName: string,
    payload: NotificationPayload,
  ) => Promise<unknown>,
): MessageProcessedPublisher => {
  const producer = kafka.producer({ allowAutoTopicCreation: false });
  let connection: Promise<void> | undefined;

  return async (event) => {
    const { messageId } = event;
    let payload;
    if (event.outcome === "PROCESSED") {
      const notificationPayloadRef = `notifications/${messageId}.json`;
      await storeNotificationPayload(
        notificationPayloadRef,
        event.notificationPayload,
      );
      payload = { messageId, notificationPayloadRef, outcome: event.outcome };
    } else {
      payload = event;
    }

    await (connection ??= producer.connect().catch((error) => {
      connection = undefined;
      throw error;
    }));
    await producer.send({
      acks: -1,
      messages: [
        {
          key: messageId,
          value: JSON.stringify({ ...payload, schemaVersion: 2 }),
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
    // A failed handoff must not replay Azure processing after state was persisted.
    context.error("MessageProcessed.publish.failed", {
      error: String(error),
      messageId: event.messageId,
      outcome: event.outcome,
    });
  }
};
