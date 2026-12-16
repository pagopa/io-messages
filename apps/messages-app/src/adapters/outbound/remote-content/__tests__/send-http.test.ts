import type { Logger } from "@pagopa/hexagonal-core/domain/ports";
import type { LollipopHeaders } from "io-messages-common/adapters/lollipop/definitions/lollipop-headers";
import type { RCAuthenticationConfig } from "io-messages-common/domain/remote-content";

import { FiscalCodeSchema, GenericError } from "@pagopa/hexagonal-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RemoteContentServiceUnavailableError } from "../../../../application/ports/remote-content-message-attachment.js";
import { SendHTTPAdapter } from "../send-http.js";

const baseURL = new URL("https://send.example/api///");
const iun = "ABCD-EFGH-IJKL-123456-Z-7";
const fiscalCode = FiscalCodeSchema.parse("LVTEST00A00A197X");
const authentication: RCAuthenticationConfig = {
  headerKeyName: "x-api-key",
  key: "send-api-key",
  type: "API_KEY",
};
const lollipopHeaders: LollipopHeaders = {
  signature: "sig1=:YWJjZA==:",
  "signature-input":
    'sig1=("x-pagopa-lollipop-original-method" "x-pagopa-lollipop-original-url")',
  "x-pagopa-lollipop-assertion-ref":
    "sha256-6LvipIvFuhyorHpUqK3HjySC5Y6gshXHFBhU9EJ4DoM=",
  "x-pagopa-lollipop-assertion-type": "OIDC",
  "x-pagopa-lollipop-auth-jwt": "a-bearer-token",
  "x-pagopa-lollipop-original-method": "GET",
  "x-pagopa-lollipop-original-url":
    "https://api.io.pagopa.it/api/v1/messages/message-id",
  "x-pagopa-lollipop-public-key": "a-public-key",
  "x-pagopa-lollipop-user-id": FiscalCodeSchema.parse("LVTEST00A00A198X"),
};

const validResponse = {
  attachments: [
    {
      category: null,
      content_type: "application/pdf",
      id: "notification-document",
      name: "Notification",
      url: `/delivery/notifications/received/${iun}/attachments/documents/0`,
    },
  ],
  details: {
    iun,
    notificationStatusHistory: [
      {
        activeFrom: "2026-10-02T10:00:00+02:00",
        relatedTimelineElements: ["timeline-element"],
        status: "DELIVERED",
      },
    ],
    recipients: [
      {
        denomination: "Mario Rossi",
        recipientType: "PF",
        taxId: fiscalCode,
      },
    ],
    subject: "Notification subject",
  },
};

const validPreconditionResponse = {
  markdown: "A valid SEND precondition.",
  title: "SEND precondition",
};

const documentAttachmentURL = `/delivery/notifications/received/${iun}/attachments/documents/0`;
const paymentAttachmentURL = `/delivery/notifications/received/${iun}/attachments/payment/F24/?attachmentIdx=2`;
const attachmentDownloadURL =
  "https://download.send.example/notification-document";
const attachmentContent = "%PDF-1.7 SEND attachment";
const validAttachmentMetadata = {
  contentLength: attachmentContent.length,
  contentType: "application/pdf",
  filename: "notification.pdf",
  sha256: "a-sha256-digest",
  url: attachmentDownloadURL,
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });

const attachmentResponse = (status = 200) =>
  new Response(attachmentContent, {
    headers: { "Content-Type": "application/pdf" },
    status,
  });

const aTimeoutError = new DOMException(
  "The operation was aborted due to timeout",
  "TimeoutError",
);

const fetchMock = vi.fn<typeof fetch>();
const trackEventMock = vi.fn();
const adapter = new SendHTTPAdapter({
  trackEvent: trackEventMock,
} as unknown as Logger);

const getRequest = (): Request => {
  const request = fetchMock.mock.calls[0]?.[0];

  expect(request).toBeInstanceOf(Request);
  return request as Request;
};

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(jsonResponse(validResponse));
  trackEventMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("SendHTTPAdapter - successful responses", () => {
  it("returns a valid SEND notification and sends all configured headers", async () => {
    const result = await adapter.getNotification(
      baseURL,
      authentication,
      iun,
      fiscalCode,
      lollipopHeaders,
    );

    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap()).toEqual({
      ...validResponse,
      attachments: [
        {
          ...validResponse.attachments[0],
          category: "DOCUMENT",
        },
      ],
    });

    const request = getRequest();
    expect(request.url).toBe(
      `https://send.example/api/delivery/notifications/received/${iun}`,
    );
    expect(request.redirect).toBe("manual");
    expect(request.headers.get("accept")).toBe("application/io+json");
    expect(request.headers.get("x-pagopa-cx-taxid")).toBe(fiscalCode);
    expect(request.headers.get(authentication.headerKeyName)).toBe(
      authentication.key,
    );
    expect(request.headers.get("signature")).toBe(lollipopHeaders.signature);
    expect(request.headers.get("x-pagopa-lollipop-user-id")).toBe(
      lollipopHeaders["x-pagopa-lollipop-user-id"],
    );
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it("accepts an application/io+json response", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(validResponse), {
        headers: { "Content-Type": "application/io+json" },
        status: 200,
      }),
    );

    const result = await adapter.getNotification(
      baseURL,
      authentication,
      iun,
      fiscalCode,
    );

    expect(result.isOk()).toBe(true);
  });

  it("sends the fiscal code without Lollipop headers when they are not provided", async () => {
    const result = await adapter.getNotification(
      baseURL,
      authentication,
      iun,
      fiscalCode,
    );

    expect(result.isOk()).toBe(true);

    const request = getRequest();
    expect(request.headers.get("x-pagopa-cx-taxid")).toBe(fiscalCode);
    expect(request.headers.has("signature")).toBe(false);
    expect(request.headers.has("x-pagopa-lollipop-user-id")).toBe(false);
  });
});

describe("SendHTTPAdapter - response validation", () => {
  it("returns a GenericError when a successful response does not match the SEND schema", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ attachments: "invalid" }));

    const result = await adapter.getNotification(
      baseURL,
      authentication,
      iun,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      "Generic error: Invalid response shape from SEND service.",
    );
    expect(trackEventMock).not.toHaveBeenCalled();
  });
});

describe("SendHTTPAdapter - HTTP error responses", () => {
  it.each([400, 500, 503])(
    "maps status %s to GenericError and tracks the failure",
    async (status) => {
      fetchMock.mockResolvedValue(jsonResponse({}, status));

      const result = await adapter.getNotification(
        baseURL,
        authentication,
        iun,
        fiscalCode,
      );

      expect(result.isErr()).toBe(true);
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
      expect(result._unsafeUnwrapErr().message).toBe(
        `Generic error: Failed to fetch PN ReceivedNotification: ${status}`,
      );
      expect(trackEventMock).toHaveBeenCalledExactlyOnceWith({
        name: "SendHTTPAdapter.getNotification.failed",
        properties: {
          baseURL: baseURL.toString(),
          details: "{}",
          iun,
        },
      });
    },
  );
});

describe("SendHTTPAdapter - response-less errors", () => {
  it.each([
    ["string errors", "network error", "network error"],
    ["Error instances", new Error("network error"), "network error"],
    [
      "serializable errors",
      { reason: "network error" },
      '{"reason":"network error"}',
    ],
  ])(
    "returns a GenericError for response-less %s",
    async (_description, fetchError, expectedMessage) => {
      fetchMock.mockRejectedValue(fetchError);

      const result = await adapter.getNotification(
        baseURL,
        authentication,
        iun,
        fiscalCode,
      );

      expect(result.isErr()).toBe(true);
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
      expect(result._unsafeUnwrapErr().message).toBe(
        `Generic error: ${expectedMessage}`,
      );
      expect(trackEventMock).not.toHaveBeenCalled();
    },
  );

  it("returns a GenericError for an unreadable response-less error", async () => {
    const circularError: { self?: unknown } = {};
    circularError.self = circularError;
    fetchMock.mockRejectedValue(circularError);

    const result = await adapter.getNotification(
      baseURL,
      authentication,
      iun,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      "Generic error: unreadable response body",
    );
    expect(trackEventMock).not.toHaveBeenCalled();
  });
});

describe("SendHTTPAdapter - successful precondition responses", () => {
  it("returns a valid precondition and sends all configured headers", async () => {
    fetchMock.mockResolvedValue(jsonResponse(validPreconditionResponse));

    const result = await adapter.getNotificationPrecondition(
      baseURL,
      authentication,
      iun,
      fiscalCode,
      lollipopHeaders,
    );

    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap()).toEqual(validPreconditionResponse);

    const request = getRequest();
    expect(request.url).toBe(
      `https://send.example/api/ext-registry-private/io/v1/notification-disclaimer/${iun}`,
    );
    expect(request.redirect).toBe("manual");
    expect(request.headers.get("x-pagopa-cx-taxid")).toBe(fiscalCode);
    expect(request.headers.get(authentication.headerKeyName)).toBe(
      authentication.key,
    );
    expect(request.headers.get("signature")).toBe(lollipopHeaders.signature);
    expect(request.headers.get("x-pagopa-lollipop-user-id")).toBe(
      lollipopHeaders["x-pagopa-lollipop-user-id"],
    );
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it("accepts empty strings and omits Lollipop headers when they are not provided", async () => {
    const emptyPreconditionResponse = {
      markdown: "",
      title: "",
    };
    fetchMock.mockResolvedValue(jsonResponse(emptyPreconditionResponse));

    const result = await adapter.getNotificationPrecondition(
      baseURL,
      authentication,
      iun,
      fiscalCode,
    );

    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap()).toEqual(emptyPreconditionResponse);

    const request = getRequest();
    expect(request.headers.get("x-pagopa-cx-taxid")).toBe(fiscalCode);
    expect(request.headers.has("signature")).toBe(false);
    expect(request.headers.has("x-pagopa-lollipop-user-id")).toBe(false);
  });
});

describe("SendHTTPAdapter - precondition response validation", () => {
  it.each([
    [{ markdown: validPreconditionResponse.markdown }],
    [{ ...validPreconditionResponse, title: 42 }],
  ])(
    "returns a GenericError when a successful response does not match the precondition schema",
    async (response) => {
      fetchMock.mockResolvedValue(jsonResponse(response));

      const result = await adapter.getNotificationPrecondition(
        baseURL,
        authentication,
        iun,
        fiscalCode,
      );

      expect(result.isErr()).toBe(true);
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
      expect(result._unsafeUnwrapErr().message).toBe(
        "Generic error: Invalid precondition response shape from SEND service.",
      );
      expect(trackEventMock).not.toHaveBeenCalled();
    },
  );
});

describe("SendHTTPAdapter - precondition HTTP error responses", () => {
  it.each([400, 404, 500])(
    "maps precondition status %s to GenericError and tracks the failure",
    async (status) => {
      fetchMock.mockResolvedValue(jsonResponse({}, status));

      const result = await adapter.getNotificationPrecondition(
        baseURL,
        authentication,
        iun,
        fiscalCode,
      );

      expect(result.isErr()).toBe(true);
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
      expect(result._unsafeUnwrapErr().message).toBe(
        `Generic error: Failed to fetch PN ReceivedPrecondition: ${status}`,
      );
      expect(trackEventMock).toHaveBeenCalledExactlyOnceWith({
        name: "SendHTTPAdapter.getNotificationPrecondition.failed",
        properties: {
          baseURL: baseURL.toString(),
          details: "{}",
          iun,
        },
      });
    },
  );
});

describe("SendHTTPAdapter - response-less precondition errors", () => {
  it("returns a GenericError when the precondition request has no response", async () => {
    fetchMock.mockRejectedValue("network error");

    const result = await adapter.getNotificationPrecondition(
      baseURL,
      authentication,
      iun,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      "Generic error: network error",
    );
    expect(trackEventMock).not.toHaveBeenCalled();
  });
});

describe("SendHTTPAdapter - successful attachment responses", () => {
  it("retrieves document metadata, downloads the attachment, and sends all configured headers", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(validAttachmentMetadata))
      .mockResolvedValueOnce(attachmentResponse());

    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      documentAttachmentURL,
      fiscalCode,
      lollipopHeaders,
    );

    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap()).toEqual(Buffer.from(attachmentContent));

    const request = getRequest();
    expect(request.url).toBe(
      `https://send.example/api/delivery/notifications/received/${iun}/attachments/documents/0`,
    );
    expect(request.redirect).toBe("manual");
    expect(request.headers.get("x-pagopa-cx-taxid")).toBe(fiscalCode);
    expect(request.headers.get(authentication.headerKeyName)).toBe(
      authentication.key,
    );
    expect(request.headers.get("signature")).toBe(lollipopHeaders.signature);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(attachmentDownloadURL);
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it("retrieves payment metadata with its index and omits Lollipop headers", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(validAttachmentMetadata))
      .mockResolvedValueOnce(attachmentResponse());

    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      paymentAttachmentURL,
      fiscalCode,
    );

    expect(result.isOk()).toBe(true);

    const request = getRequest();
    expect(request.url).toBe(
      `https://send.example/api/delivery/notifications/received/${iun}/attachments/payment/F24?attachmentIdx=2`,
    );
    expect(request.headers.get("x-pagopa-cx-taxid")).toBe(fiscalCode);
    expect(request.headers.has("signature")).toBe(false);
    expect(request.headers.has("x-pagopa-lollipop-user-id")).toBe(false);
  });
});

describe("SendHTTPAdapter - attachment path validation", () => {
  it.each([documentAttachmentURL, paymentAttachmentURL])(
    "does not fetch attachment metadata for a different notification: %s",
    async (attachmentURL) => {
      const result = await adapter.getNotificationAttachment(
        baseURL,
        authentication,
        "different-notification-id",
        attachmentURL,
        fiscalCode,
      );

      expect(result._unsafeUnwrapErr().message).toContain(
        "Attachment does not belong to this SEND notification",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    `/delivery/notifications/received/${iun}/attachments/unknown/0`,
    `${documentAttachmentURL}?attachmentIdx=0`,
    `/delivery/notifications/received/${iun}/attachments/payment/F24`,
    `/delivery/notifications/received/${iun}/attachments/payment/F24?attachmentIdx=invalid`,
  ])("rejects an unsupported attachment URL: %s", async (attachmentURL) => {
    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      attachmentURL,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      `Generic error: Can not distinguish a PN document URL from a PN payment URL: ${attachmentURL}`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalled();
  });
});

describe("SendHTTPAdapter - attachment metadata failures", () => {
  it.each([
    {
      attachmentURL: documentAttachmentURL,
      operation: "SentNotificationDocument",
      status: 400,
    },
    {
      attachmentURL: paymentAttachmentURL,
      operation: "ReceivedNotificationAttachment",
      status: 404,
    },
  ])(
    "maps a $operation status $status to GenericError and tracks the failure",
    async ({ attachmentURL, operation, status }) => {
      fetchMock.mockResolvedValue(jsonResponse({}, status));

      const result = await adapter.getNotificationAttachment(
        baseURL,
        authentication,
        iun,
        attachmentURL,
        fiscalCode,
      );

      expect(result.isErr()).toBe(true);
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
      expect(result._unsafeUnwrapErr().message).toBe(
        `Generic error: Failed to fetch PN ${operation}: ${status}`,
      );
      expect(trackEventMock).toHaveBeenCalledExactlyOnceWith({
        name: "SendHTTPAdapter.getNotificationAttachment.failed",
        properties: {
          attachmentURL,
          baseURL: baseURL.toString(),
          details: "{}",
          iun,
        },
      });
    },
  );

  it("returns a GenericError when the metadata request has no response", async () => {
    fetchMock.mockRejectedValue("network error");

    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      documentAttachmentURL,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      "Generic error: network error",
    );
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it("returns a GenericError when metadata does not match the SEND schema", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ ...validAttachmentMetadata, contentLength: "invalid" }),
    );

    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      documentAttachmentURL,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      "Generic error: Invalid attachment metadata response from SEND.",
    );
  });

  it("returns a service-unavailable error with retry metadata", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        ...validAttachmentMetadata,
        retryAfter: 10,
        url: undefined,
      }),
    );

    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      documentAttachmentURL,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(
      RemoteContentServiceUnavailableError,
    );
    expect(result._unsafeUnwrapErr()).toMatchObject({ retryAfter: "10" });
    expect(trackEventMock).toHaveBeenCalledExactlyOnceWith({
      name: "SendHTTPAdapter.getNotificationAttachment.failed.serviceUnavailable",
      properties: {
        attachmentURL: documentAttachmentURL,
        baseURL: baseURL.toString(),
        iun,
      },
    });
  });

  it("returns a GenericError when metadata contains neither URL nor retry information", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        contentLength: validAttachmentMetadata.contentLength,
        contentType: validAttachmentMetadata.contentType,
        filename: validAttachmentMetadata.filename,
        sha256: validAttachmentMetadata.sha256,
      }),
    );

    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      documentAttachmentURL,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      "Generic error: The SEND attachment metadata contains neither url nor retryAfter.",
    );
  });
});

describe("SendHTTPAdapter - attachment download failures", () => {
  it("returns a GenericError when the download response is not successful", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(validAttachmentMetadata))
      .mockResolvedValueOnce(attachmentResponse(500));

    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      documentAttachmentURL,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      "Generic error: Failed to fetch PN download attachment: 500",
    );
  });

  it("returns a GenericError when the download request fails", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(validAttachmentMetadata))
      .mockRejectedValueOnce(new Error("download error"));

    const result = await adapter.getNotificationAttachment(
      baseURL,
      authentication,
      iun,
      documentAttachmentURL,
      fiscalCode,
    );

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
    expect(result._unsafeUnwrapErr().message).toBe(
      "Generic error: download error",
    );
  });
});

describe("SendHTTPAdapter - timeouts", () => {
  it.each([
    {
      call: () =>
        adapter.getNotification(baseURL, authentication, iun, fiscalCode),
      name: "notification details",
    },
    {
      call: () =>
        adapter.getNotificationPrecondition(
          baseURL,
          authentication,
          iun,
          fiscalCode,
        ),
      name: "precondition",
    },
    {
      call: () =>
        adapter.getNotificationAttachment(
          baseURL,
          authentication,
          iun,
          documentAttachmentURL,
          fiscalCode,
        ),
      name: "attachment metadata",
    },
  ])(
    "returns a GenericError when the $name request times out after 7.5 seconds",
    async ({ call }) => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      fetchMock.mockRejectedValue(aTimeoutError);

      try {
        const result = await call();

        expect(timeout).toHaveBeenCalledWith(7500);
        expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
        expect(result._unsafeUnwrapErr().message).toMatch(/timeout/i);
      } finally {
        timeout.mockRestore();
      }
    },
  );

  it("returns a GenericError when the attachment download request times out after 7.5 seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchMock
      .mockResolvedValueOnce(jsonResponse(validAttachmentMetadata))
      .mockRejectedValueOnce(aTimeoutError);

    try {
      const result = await adapter.getNotificationAttachment(
        baseURL,
        authentication,
        iun,
        documentAttachmentURL,
        fiscalCode,
      );

      expect(timeout).toHaveBeenCalledWith(7500);
      expect(result._unsafeUnwrapErr()).toBeInstanceOf(GenericError);
      expect(result._unsafeUnwrapErr().message).toMatch(/timeout/i);
    } finally {
      timeout.mockRestore();
    }
  });
});
