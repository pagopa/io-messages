import type { GenericError } from "@pagopa/hexagonal-core";
import type { Result } from "neverthrow";

export interface MessageStatusEvent {
  readonly messageId: string;
  readonly type: "message-archived" | "message-read";
}

export interface MessageStatusEventPublisher {
  publish(event: MessageStatusEvent): Promise<Result<void, GenericError>>;
}
