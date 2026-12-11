import type { Producer } from "kafkajs";

import { GenericError } from "@pagopa/hexagonal-core";
import { ResultAsync } from "neverthrow";

import type {
  MessageStatusEvent,
  MessageStatusEventPublisher,
} from "../../../application/ports/message-status-event.js";

export class MessageStatusEventKafkaAdapter
  implements MessageStatusEventPublisher
{
  constructor(private readonly producer: Pick<Producer, "send">) {}

  async publish({ messageId, type }: MessageStatusEvent) {
    return ResultAsync.fromThrowable(
      () =>
        this.producer.send({
          acks: -1,
          messages: [
            {
              key: messageId,
              value: JSON.stringify({ messageId, schemaVersion: 1 }),
            },
          ],
          topic: type,
        }),
      (error) => new GenericError(String(error)),
    )().map(() => undefined);
  }
}
