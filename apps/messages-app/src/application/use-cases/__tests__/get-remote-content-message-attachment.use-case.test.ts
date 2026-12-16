import {
  FiscalCodeSchema,
  GenericError,
  NotFoundError,
} from "@pagopa/hexagonal-core";
import { anAssertionRef } from "io-messages-common/adapters/lollipop/__mocks__/lollipop";
import { lollipopHeadersSchema } from "io-messages-common/adapters/lollipop/definitions/lollipop-headers";
import { fiscalCodeSchema as remoteFiscalCodeSchema } from "io-messages-common/domain/fiscal-code";
import { err, ok } from "neverthrow";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageContentRepository } from "../../ports/message-content.js";
import type { MessageMetadataRepository } from "../../ports/message-metadata.js";
import type { RCConfiguration } from "../../ports/rc-configuration.js";
import type { RemoteContentProxy } from "../../ports/remote-content-proxy.js";
import type { BuildLollipopHeadersUseCase } from "../build-lollipop-headers.use-case.js";

import { RCConfigurationRepository } from "../../ports/rc-configuration.js";
import {
  RemoteContentAttachmentUnsupportedMediaTypeError,
  RemoteContentServiceUnavailableError,
} from "../../ports/remote-content-message-attachment.js";
import { makeGetRemoteContentMessageAttachmentUseCase } from "../get-remote-content-message-attachment.use-case.js";

const messageId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const fiscalCode = FiscalCodeSchema.parse("LVTEST00A00A197X");
const remoteFiscalCode = remoteFiscalCodeSchema.parse("LVTEST00A00A197X");
const senderServiceId = "01JHYBR5JZCS6K0DT7M1EV8N2F";
const pnServiceId = "pn-service-id";
const configurationId = "01HAQ4HYBR5JZCS6K0DT7M1EV8";
const attachmentUrl =
  "delivery/notifications/received/IUN/attachments/documents/0?download=true";
const sendAttachmentUrl =
  "delivery/notifications/received/send-iun/attachments/payment/F24/?attachmentIdx=2";
const attachment = Buffer.from("%PDF-1.7 attachment bytes");
const lollipopRequestHeaders = {
  signature: "sig1=:YQ==:",
  "signature-input":
    'sig1=("x-pagopa-lollipop-original-method" "x-pagopa-lollipop-original-url");created=1;keyid="sha256-thumbprint"',
  "x-pagopa-lollipop-original-method": "GET",
  "x-pagopa-lollipop-original-url": "https://api.example.com/attachment",
};
const fullLollipopHeaders = lollipopHeadersSchema.parse({
  ...lollipopRequestHeaders,
  "x-pagopa-lollipop-assertion-ref": "sha256-thumbprint",
  "x-pagopa-lollipop-assertion-type": "OIDC",
  "x-pagopa-lollipop-auth-jwt": "lc-auth-token",
  "x-pagopa-lollipop-public-key": "public-key",
  "x-pagopa-lollipop-user-id": remoteFiscalCode,
});

const metadataRepository = {
  getMessageMetadata: vi.fn(),
} as unknown as MessageMetadataRepository;
const contentRepository = {
  getMessageContentById: vi.fn(),
} as unknown as MessageContentRepository;
const getRemoteContentConfiguration = vi.fn();
const remoteContentProxy = {
  getRemoteContentMessage: vi.fn(),
  getRemoteContentMessageAttachment: vi.fn(),
} as unknown as RemoteContentProxy;
const buildLollipopHeaders = vi.fn<BuildLollipopHeadersUseCase>();
const serviceToRCMap = new Map<string, string>();

const makeMetadata = (serviceId = senderServiceId) => ({
  createdAt: "2024-01-01T00:00:00.000Z",
  featureLevelType: "STANDARD" as const,
  fiscalCode: remoteFiscalCode,
  id: messageId,
  indexedId: messageId,
  isPending: false,
  senderServiceId: serviceId,
  senderUserId: "sender",
  timeToLiveSeconds: 3600,
});

const makeContent = (thirdPartyMessageId = "third-party-message-id") => ({
  markdown: "a".repeat(80),
  subject: "a valid subject",
  third_party_data: {
    configuration_id: configurationId,
    has_attachments: true,
    has_remote_content: true,
    id: thirdPartyMessageId,
  },
});

const anRCConfiguration = (
  overrides: Partial<RCConfiguration> = {},
): RCConfiguration => ({
  configurationId,
  description: "description",
  disableLollipopFor: [],
  hasPrecondition: "NEVER",
  id: configurationId,
  isLollipopEnabled: false,
  name: "configuration",
  prodEnvironment: {
    baseUrl: "https://remote-content.example/",
    detailsAuthentication: {
      headerKeyName: "x-api-key",
      key: "api-key",
      type: "API_KEY",
    },
  },
  testEnvironment: {
    baseUrl: "https://remote-content-test.example/",
    detailsAuthentication: {
      headerKeyName: "x-api-key",
      key: "test-api-key",
      type: "API_KEY",
    },
    testUsers: [remoteFiscalCode],
  },
  userId: "user-id",
  ...overrides,
});

const makeUseCase = () =>
  makeGetRemoteContentMessageAttachmentUseCase(
    metadataRepository,
    contentRepository,
    { getRemoteContentConfiguration } as unknown as RCConfigurationRepository,
    remoteContentProxy,
    buildLollipopHeaders,
    pnServiceId,
    serviceToRCMap,
  );

beforeEach(() => {
  vi.clearAllMocks();
  serviceToRCMap.clear();
  vi.mocked(metadataRepository.getMessageMetadata).mockResolvedValue(
    ok(makeMetadata()),
  );
  vi.mocked(contentRepository.getMessageContentById).mockResolvedValue(
    ok(makeContent()),
  );
  vi.mocked(getRemoteContentConfiguration).mockResolvedValue(
    ok(anRCConfiguration()),
  );
  vi.mocked(remoteContentProxy.getRemoteContentMessage).mockResolvedValue(
    ok({ attachments: [{ id: "document", url: `/${attachmentUrl}` }] }),
  );
  vi.mocked(
    remoteContentProxy.getRemoteContentMessageAttachment,
  ).mockResolvedValue(ok(attachment));
  vi.mocked(buildLollipopHeaders).mockResolvedValue(ok(fullLollipopHeaders));
});

describe("makeGetRemoteContentMessageAttachmentUseCase - authorization", () => {
  it("fetches the message details before downloading the provider-issued reference", async () => {
    const result = await makeUseCase()({
      attachmentUrl,
      fiscalCode,
      messageId,
    });

    expect(result.isOk()).toBe(true);
    expect(metadataRepository.getMessageMetadata).toHaveBeenCalledWith(
      fiscalCode,
      messageId,
    );
    expect(contentRepository.getMessageContentById).toHaveBeenCalledWith(
      messageId,
    );
    const remoteMessageRequest = {
      fiscalCode,
      lollipopHeaders: undefined,
      rcConfiguration: anRCConfiguration(),
      senderServiceId,
      thirdPartyMessageId: "third-party-message-id",
    };
    expect(
      remoteContentProxy.getRemoteContentMessage,
    ).toHaveBeenCalledExactlyOnceWith(remoteMessageRequest);
    expect(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).toHaveBeenCalledWith({
      ...remoteMessageRequest,
      attachmentUrl,
    });
    expect(remoteContentProxy.getRemoteContentMessage).toHaveBeenCalledBefore(
      vi.mocked(remoteContentProxy.getRemoteContentMessageAttachment),
    );
  });

  it("authorizes a SEND payment against the notification details", async () => {
    vi.mocked(metadataRepository.getMessageMetadata).mockResolvedValueOnce(
      ok(makeMetadata(pnServiceId)),
    );
    vi.mocked(contentRepository.getMessageContentById).mockResolvedValueOnce(
      ok(makeContent("send-iun")),
    );
    vi.mocked(remoteContentProxy.getRemoteContentMessage).mockResolvedValueOnce(
      ok({ attachments: [{ id: "payment", url: `/${sendAttachmentUrl}` }] }),
    );

    const result = await makeUseCase()({
      attachmentUrl: sendAttachmentUrl,
      fiscalCode,
      messageId,
    });

    expect(result.isOk()).toBe(true);
    expect(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        attachmentUrl: sendAttachmentUrl,
        senderServiceId: pnServiceId,
        thirdPartyMessageId: "send-iun",
      }),
    );
  });

  it("uses the provider's encoding when Fastify has decoded the attachment path", async () => {
    const url = "documents/a%20file.pdf?name=a%20file&tag=b&tag=a";
    vi.mocked(remoteContentProxy.getRemoteContentMessage).mockResolvedValueOnce(
      ok({ attachments: [{ id: "document", url }] }),
    );

    const result = await makeUseCase()({
      attachmentUrl: "documents/a file.pdf?name=a%20file&tag=b&tag=a",
      fiscalCode,
      messageId,
    });

    expect(result.isOk()).toBe(true);
    expect(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).toHaveBeenCalledWith(expect.objectContaining({ attachmentUrl: url }));
  });

  it.each([
    "documents/another.pdf",
    attachmentUrl.replace("download=true", "download=false"),
  ])(
    "returns not found without downloading an unlisted reference: %s",
    async (url) => {
      const result = await makeUseCase()({
        attachmentUrl: url,
        fiscalCode,
        messageId,
      });

      expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError);
      expect(
        remoteContentProxy.getRemoteContentMessageAttachment,
      ).not.toHaveBeenCalled();
    },
  );

  it("does not download when the provider could not return the message details", async () => {
    const error = new GenericError("Could not fetch message details");
    vi.mocked(remoteContentProxy.getRemoteContentMessage).mockResolvedValueOnce(
      err(error),
    );

    const result = await makeUseCase()({
      attachmentUrl,
      fiscalCode,
      messageId,
    });

    expect(result._unsafeUnwrapErr()).toBe(error);
    expect(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).not.toHaveBeenCalled();
  });

  it("does not download when the provider did not declare attachments", async () => {
    vi.mocked(remoteContentProxy.getRemoteContentMessage).mockResolvedValueOnce(
      ok({}),
    );

    const result = await makeUseCase()({
      attachmentUrl,
      fiscalCode,
      messageId,
    });

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError);
    expect(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).not.toHaveBeenCalled();
  });

  it("does not contact the provider when the message cannot be found for the caller", async () => {
    const error = new NotFoundError("message", messageId);
    vi.mocked(metadataRepository.getMessageMetadata).mockResolvedValueOnce(
      err(error),
    );

    const result = await makeUseCase()({
      attachmentUrl,
      fiscalCode,
      messageId,
    });

    expect(result._unsafeUnwrapErr()).toBe(error);
    expect(remoteContentProxy.getRemoteContentMessage).not.toHaveBeenCalled();
    expect(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).not.toHaveBeenCalled();
  });
});

describe("makeGetRemoteContentMessageAttachmentUseCase - provider responses", () => {
  it("builds Lollipop headers only when required", async () => {
    vi.mocked(getRemoteContentConfiguration).mockResolvedValueOnce(
      ok(anRCConfiguration({ isLollipopEnabled: true })),
    );

    const result = await makeUseCase()({
      assertionRef: anAssertionRef,
      attachmentUrl,
      fiscalCode,
      lollipopRequestHeaders,
      messageId,
    });

    expect(result.isOk()).toBe(true);
    expect(buildLollipopHeaders).toHaveBeenCalledExactlyOnceWith({
      assertionRef: anAssertionRef,
      fiscalCode: remoteFiscalCode,
      requestHeaders: lollipopRequestHeaders,
    });
    expect(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ lollipopHeaders: fullLollipopHeaders }),
    );
  });

  it("returns 415-class error for non-PDF attachment bytes", async () => {
    vi.mocked(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).mockResolvedValueOnce(ok(Buffer.from("not a PDF")));

    const result = await makeUseCase()({
      attachmentUrl,
      fiscalCode,
      messageId,
    });

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(
      RemoteContentAttachmentUnsupportedMediaTypeError,
    );
  });

  it("preserves not-found and service-unavailable provider errors", async () => {
    vi.mocked(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).mockResolvedValueOnce(err(new NotFoundError("attachment", "missing")));

    const notFound = await makeUseCase()({
      attachmentUrl,
      fiscalCode,
      messageId,
    });
    expect(notFound._unsafeUnwrapErr()).toBeInstanceOf(NotFoundError);

    vi.mocked(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).mockResolvedValueOnce(
      err(new RemoteContentServiceUnavailableError("45")),
    );
    const unavailable = await makeUseCase()({
      attachmentUrl,
      fiscalCode,
      messageId,
    });
    expect(unavailable._unsafeUnwrapErr()).toBeInstanceOf(
      RemoteContentServiceUnavailableError,
    );
    expect(unavailable._unsafeUnwrapErr()).toMatchObject({ retryAfter: "45" });
  });

  it("defaults Retry-After to 10 when the provider does not send it", async () => {
    vi.mocked(
      remoteContentProxy.getRemoteContentMessageAttachment,
    ).mockResolvedValueOnce(err(new RemoteContentServiceUnavailableError()));

    const result = await makeUseCase()({
      attachmentUrl,
      fiscalCode,
      messageId,
    });

    expect(result._unsafeUnwrapErr()).toBeInstanceOf(
      RemoteContentServiceUnavailableError,
    );
    expect(result._unsafeUnwrapErr()).toMatchObject({ retryAfter: "10" });
  });
});
