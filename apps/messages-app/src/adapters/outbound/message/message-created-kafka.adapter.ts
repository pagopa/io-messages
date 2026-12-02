import type { Producer } from "kafkajs";

import { GenericError } from "@pagopa/hexagonal-core";
import { ResultAsync } from "neverthrow";

import type {
  MessageCreatedEvent,
  MessageCreatedEventPublisher,
} from "../../../application/ports/message-created-event.js";

export class MessageCreatedEventKafkaAdapter
  implements MessageCreatedEventPublisher
{
  constructor(
    private readonly producer: Pick<Producer, "send">,
    private readonly topic: string,
  ) {}

  async publish(event: MessageCreatedEvent) {
    return ResultAsync.fromPromise(
      this.producer.send({
        acks: -1,
        messages: [
          {
            key: event.messageId,
            value: JSON.stringify({ ...event, schemaVersion: 1 }),
          },
        ],
        topic: this.topic,
      }),
      (error) =>
        new GenericError(
          `error publishing created event for message ${event.messageId}: ${String(error)}`,
        ),
    ).map(() => undefined);
  }
}
