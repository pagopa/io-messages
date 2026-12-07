import type { ContainerClient } from "@azure/storage-blob";

export const makeProcessedMessageQueueForwarder =
  (
    container: Pick<ContainerClient, "getBlobClient">,
    queue: { sendMessage: (messageText: string) => Promise<unknown> },
  ) =>
  async (notificationPayloadRef: string): Promise<void> => {
    const payload = await container
      .getBlobClient(notificationPayloadRef)
      .downloadToBuffer();
    await queue.sendMessage(payload.toString("base64"));
  };
