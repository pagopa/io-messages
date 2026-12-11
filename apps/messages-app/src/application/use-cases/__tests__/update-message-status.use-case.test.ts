import {
  ConflictError,
  FiscalCodeSchema,
  ForbiddenError,
  GenericError,
  NotFoundError,
  TooManyRequestsError,
} from "@pagopa/hexagonal-core";
import { err, ok } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  MessageStatus,
  MessageStatusRepository,
} from "../../ports/message-status.js";

import { MalformedEntityError } from "../../ports/error.js";
import { makeUpdateMessageStatusUseCase } from "../update-message-status.use-case.js";

const messageId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const fiscalCode = FiscalCodeSchema.parse("RSSMRA80A01H501U");
const updatedAt = new Date("2024-02-03T04:05:06.000Z");
const latestStatus: MessageStatus = {
  fiscalCode,
  id: `${messageId}-0000000000000000`,
  isArchived: true,
  isRead: false,
  messageId,
  status: "PROCESSED",
  updatedAt: "2023-01-01T00:00:00.000Z",
  version: 0,
};

const makeRepository = (): MessageStatusRepository => ({
  createMessageStatus: vi.fn().mockResolvedValue(ok(latestStatus)),
  getLatestMessageStatusById: vi.fn().mockResolvedValue(ok(latestStatus)),
  getLatestMessagesStatusByIds: vi.fn().mockResolvedValue(ok([latestStatus])),
});

describe("message status events", () => {
  it.each([
    [{ isRead: true }, ["message-read"]],
    [{ isArchived: true }, ["message-archived"]],
    [{ isArchived: true, isRead: true }, ["message-read", "message-archived"]],
  ] as const)("publishes only new transitions for %o", async (flags, types) => {
    const repository = makeRepository();
    vi.mocked(repository.getLatestMessageStatusById).mockResolvedValue(
      ok({ ...latestStatus, isArchived: false }),
    );
    vi.mocked(repository.createMessageStatus).mockImplementation(
      async (status) => ok(status),
    );
    const publish = vi.fn().mockResolvedValue(ok(undefined));
    const useCase = makeUpdateMessageStatusUseCase(repository, {
      logger: { trackEvent: vi.fn() },
      publisher: { publish },
    });

    const result = await useCase({ ...flags, fiscalCode, messageId });

    expect(repository.createMessageStatus).toHaveBeenCalledBefore(publish);
    expect(publish.mock.calls).toEqual(
      types.map((type) => [{ messageId, type }]),
    );

    publish.mockClear();
    vi.mocked(repository.getLatestMessageStatusById).mockResolvedValue(
      ok(result._unsafeUnwrap()),
    );
    await useCase({ ...flags, fiscalCode, messageId });
    await useCase({ fiscalCode, isArchived: false, isRead: false, messageId });
    expect(publish).not.toHaveBeenCalled();
  });

  it("logs a failed publication without failing the saved update or skipping the other event", async () => {
    const repository = makeRepository();
    vi.mocked(repository.getLatestMessageStatusById).mockResolvedValue(
      ok({ ...latestStatus, isArchived: false }),
    );
    vi.mocked(repository.createMessageStatus).mockImplementation(
      async (status) => ok(status),
    );
    const publish = vi.fn().mockResolvedValue(ok(undefined));
    publish.mockResolvedValueOnce(err(new GenericError("Kafka unavailable")));
    const trackEvent = vi.fn();
    const useCase = makeUpdateMessageStatusUseCase(repository, {
      logger: { trackEvent },
      publisher: { publish },
    });

    const result = await useCase({
      fiscalCode,
      isArchived: true,
      isRead: true,
      messageId,
    });

    expect(result.isOk()).toBe(true);
    expect(publish).toHaveBeenCalledWith({
      messageId,
      type: "message-archived",
    });
    expect(trackEvent).toHaveBeenCalledWith({
      name: "UpdateMessageStatusUseCase.publishStatusEvent.failed",
      properties: {
        error: expect.stringContaining("Kafka unavailable"),
        messageId,
        type: "message-read",
      },
    });
  });
});

describe("makeUpdateMessageStatusUseCase", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(updatedAt);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates the next immutable version with the requested flags", async () => {
    const repository = makeRepository();
    const expectedStatus: MessageStatus = {
      ...latestStatus,
      id: `${messageId}-0000000000000001`,
      isArchived: false,
      isRead: true,
      updatedAt: updatedAt.toISOString(),
      version: 1,
    };
    vi.mocked(repository.createMessageStatus).mockResolvedValue(
      ok(expectedStatus),
    );
    const useCase = makeUpdateMessageStatusUseCase(repository);

    const result = await useCase({
      fiscalCode,
      isArchived: false,
      isRead: true,
      messageId,
    });

    expect(result._unsafeUnwrap()).toEqual(expectedStatus);
    expect(repository.getLatestMessageStatusById).toHaveBeenCalledWith(
      messageId,
    );
    expect(repository.createMessageStatus).toHaveBeenCalledWith(expectedStatus);
    expect(latestStatus).toEqual({
      fiscalCode,
      id: `${messageId}-0000000000000000`,
      isArchived: true,
      isRead: false,
      messageId,
      status: "PROCESSED",
      updatedAt: "2023-01-01T00:00:00.000Z",
      version: 0,
    });
  });

  it.each([
    [
      { fiscalCode, isArchived: false, messageId },
      { isArchived: false, isRead: false },
    ],
    [
      { fiscalCode, isRead: true, messageId },
      { isArchived: true, isRead: true },
    ],
  ])("updates only the provided flag", async (input, expectedFlags) => {
    const repository = makeRepository();
    const useCase = makeUpdateMessageStatusUseCase(repository);

    await useCase(input);

    expect(repository.createMessageStatus).toHaveBeenCalledWith(
      expect.objectContaining(expectedFlags),
    );
  });

  it("returns forbidden without writing when the status belongs to another user", async () => {
    const repository = makeRepository();
    const useCase = makeUpdateMessageStatusUseCase(repository);

    const result = await useCase({
      fiscalCode: FiscalCodeSchema.parse("FRMTTR76M06B715E"),
      isRead: true,
      messageId,
    });

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(ForbiddenError);
    expect(repository.createMessageStatus).not.toHaveBeenCalled();
  });

  it("returns forbidden without writing when the legacy status has no owner", async () => {
    const repository = makeRepository();
    vi.mocked(repository.getLatestMessageStatusById).mockResolvedValue(
      ok({ ...latestStatus, fiscalCode: undefined }),
    );
    const useCase = makeUpdateMessageStatusUseCase(repository);

    const result = await useCase({ fiscalCode, isRead: true, messageId });

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(ForbiddenError);
    expect(repository.createMessageStatus).not.toHaveBeenCalled();
  });

  it.each([
    [new GenericError("read failed"), GenericError],
    [new MalformedEntityError("invalid status"), GenericError],
    [new NotFoundError("message status", "missing"), NotFoundError],
    [new TooManyRequestsError(), TooManyRequestsError],
  ])("preserves actionable latest-status errors", async (error, kind) => {
    const repository = makeRepository();
    vi.mocked(repository.getLatestMessageStatusById).mockResolvedValue(
      err(error),
    );
    const useCase = makeUpdateMessageStatusUseCase(repository);

    const result = await useCase({ fiscalCode, isRead: true, messageId });

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(kind);
    expect(repository.createMessageStatus).not.toHaveBeenCalled();
  });

  it.each([
    [new GenericError("create failed"), GenericError],
    [new ConflictError(messageId), GenericError],
    [new TooManyRequestsError(), TooManyRequestsError],
  ])(
    "maps create errors (conflicts become generic errors)",
    async (error, kind) => {
      const repository = makeRepository();
      vi.mocked(repository.createMessageStatus).mockResolvedValue(err(error));
      const publish = vi.fn();
      const useCase = makeUpdateMessageStatusUseCase(repository, {
        logger: { trackEvent: vi.fn() },
        publisher: { publish },
      });

      const result = await useCase({
        fiscalCode,
        isArchived: false,
        isRead: true,
        messageId,
      });

      expect(result._unsafeUnwrapErr()).toBeInstanceOf(kind);
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it("preserves the rejection reason in the next status version", async () => {
    const repository = makeRepository();
    vi.mocked(repository.getLatestMessageStatusById).mockResolvedValue(
      ok({
        ...latestStatus,
        rejectionReason: "USER_NOT_FOUND",
        status: "REJECTED",
      }),
    );
    vi.mocked(repository.createMessageStatus).mockImplementation(
      async (status) => ok(status),
    );
    const useCase = makeUpdateMessageStatusUseCase(repository);

    const result = await useCase({ fiscalCode, isRead: true, messageId });

    expect(repository.createMessageStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        rejectionReason: "USER_NOT_FOUND",
        status: "REJECTED",
        version: 1,
      }),
    );
    expect(result._unsafeUnwrap()).toMatchObject({
      rejectionReason: "USER_NOT_FOUND",
      status: "REJECTED",
    });
  });
});
