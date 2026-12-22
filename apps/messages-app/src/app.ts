import type { AppInsightsTelemetryClient } from "@pagopa/hexagonal-core/adapters/logger";
import type { FastifyInstance } from "fastify";

import { CosmosClient } from "@azure/cosmos";
import { DefaultAzureCredential } from "@azure/identity";
import { BlobServiceClient } from "@azure/storage-blob";
import { QueueClient } from "@azure/storage-queue";
import { SeverityNumber, logs } from "@opentelemetry/api-logs";
import { emitCustomEvent } from "@pagopa/azure-tracing/logger";
import { makeApplicationInsightsLogger } from "@pagopa/hexagonal-core/adapters/logger";
import fastify from "fastify";

import { AppConfig } from "./adapters/inbound/config/config.js";
import { mountCreateMessageHandler } from "./adapters/inbound/fastify/create-message.handler.js";
import { mountGetMessageHandler } from "./adapters/inbound/fastify/get-message.handler.js";
import { mountGetMessageForServiceHandler } from "./adapters/inbound/fastify/get-message-for-service.handler.js";
import { mountGetPaymentInfoHandler } from "./adapters/inbound/fastify/get-payment-info.handler.js";
import { mountGetRemoteContentMessageHandler } from "./adapters/inbound/fastify/get-remote-content-message.handler.js";
import { mountGetRemoteContentMessageAttachmentHandler } from "./adapters/inbound/fastify/get-remote-content-message-attachment.handler.js";
import { mountGetRemoteContentMessagePreconditionHandler } from "./adapters/inbound/fastify/get-remote-content-message-precondition.handler.js";
import { mountGetMessagesByUserHandler } from "./adapters/inbound/fastify/get-user-messages.handler.js";
import { mountHealthcheckHandler } from "./adapters/inbound/fastify/healthcheck.handler.js";
import { mountInfoHandler } from "./adapters/inbound/fastify/info.handler.js";
import { mountUpsertMessageStatusHandler } from "./adapters/inbound/fastify/upsert-message-status.handler.js";
import { CryptoAdapter } from "./adapters/outbound/crypto/crypto.adapter.js";
import { CosmosClientHealthcheckAdapter } from "./adapters/outbound/healthcheckers/cosmos.adapter.js";
import { LoggerHealthcheckAdapter } from "./adapters/outbound/healthcheckers/logger.adapter.js";
import { StorageBlobHealthcheckAdapter } from "./adapters/outbound/healthcheckers/storage-blob.adapter.js";
import { LollipopHttpClientAdapter } from "./adapters/outbound/lollipop/lollipop.adapter.js";
import { MessageContentBlobAdapter } from "./adapters/outbound/message/message-content.adapter.js";
import { MessageCreatedEventQueueAdapter } from "./adapters/outbound/message/message-created-event.adapter.js";
import { MessageMetadataCosmosAdapter } from "./adapters/outbound/message/message-metadata.adapter.js";
import { MessageStatusCosmosAdapter } from "./adapters/outbound/message/message-status.adapter.js";
import { BlobProcessingMessagePayloadStore } from "./adapters/outbound/message/processing-message.adapter.js";
import { PackageJsonAppInfoReader } from "./adapters/outbound/package-json/package-json-app-info-reader.js";
import { PagoPAEcommerceHttpClientAdapter } from "./adapters/outbound/pagopa-ecommerce/pagopa-ecommerce.js";
import { PagoPaEcommercePaymentStatusAdapter } from "./adapters/outbound/pagopa-ecommerce/payment-status.adapter.js";
import { ProfileCosmosAdapter } from "./adapters/outbound/profile/profile.adapter.js";
import { RCConfigurationHttpClientAdapter } from "./adapters/outbound/rc-confguration/rc-configuration.js";
import { RemoteContentHTTPAdapter } from "./adapters/outbound/remote-content/remote-content-http.js";
import { RemoteContentProxyAdapter } from "./adapters/outbound/remote-content/remote-content-proxy.adapter.js";
import { SendHTTPAdapter } from "./adapters/outbound/remote-content/send-http.js";
import { ServicePreferencesCosmosAdapter } from "./adapters/outbound/service-preferences/service-preferences.adapter.js";
import { ServicesCmsHttpClientAdapter } from "./adapters/outbound/services-cms/services-cms.js";
import { makeBuildLollipopHeadersUseCase } from "./application/use-cases/build-lollipop-headers.use-case.js";
import { makeCreateMessageUseCase } from "./application/use-cases/create-message.use-case.js";
import { makeGetMessageUseCase } from "./application/use-cases/get-message.use-case.js";
import { makeGetMessageForServiceUseCase } from "./application/use-cases/get-message-for-service.use-case.js";
import { makeGetPaymentInfoUseCase } from "./application/use-cases/get-payment-info.use-case.js";
import { makeGetRemoteContentMessageUseCase } from "./application/use-cases/get-remote-content-message.use-case.js";
import { makeGetRemoteContentMessageAttachmentUseCase } from "./application/use-cases/get-remote-content-message-attachment.use-case.js";
import { makeGetRemoteContentMessagePreconditionUseCase } from "./application/use-cases/get-remote-content-message-precondition.use-case.js";
import { makeGetMessagesByUserUseCase } from "./application/use-cases/get-user-messages.use-case.js";
import { makeHealthcheckUseCase } from "./application/use-cases/healthcheck.use-case.js";
import { makeGetInfoUseCase } from "./application/use-cases/info.use-case.js";
import { makeUpdateMessageStatusUseCase } from "./application/use-cases/update-message-status.use-case.js";

const getQueueUrl = (queueServiceUri: URL, queueName: string): string => {
  const queueUrl = new URL(queueServiceUri);
  queueUrl.pathname = `${queueUrl.pathname.replace(/\/$/, "")}/${queueName}`;
  return queueUrl.toString();
};

const stringify = (p?: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(p ?? {}).map(([k, v]) => [k, String(v)]));

const makeTelemetryClient = (
  aiLogger: ReturnType<typeof logs.getLogger>,
): AppInsightsTelemetryClient => ({
  trackEvent: ({ name, properties }) =>
    emitCustomEvent(name, stringify(properties))(),
  trackException: ({ exception, properties }) =>
    aiLogger.emit({
      attributes: {
        ...stringify(properties),
        "exception.stack": exception.stack ?? "",
      },
      body: exception.message,
      severityNumber: SeverityNumber.ERROR,
    }),
  trackTrace: ({ message, properties, severity }) =>
    aiLogger.emit({
      attributes: stringify(properties),
      body: message,
      severityNumber: severity as unknown as SeverityNumber,
    }),
});

const makeAppDependencies = (config: AppConfig) => {
  const client = makeTelemetryClient(logs.getLogger("io-messages-app"));

  const logger = makeApplicationInsightsLogger({
    baseProperties: { service: "io-messages-app" },
    client,
  });
  const crypto = new CryptoAdapter();

  const appInfoReader = new PackageJsonAppInfoReader(
    config.npm_package_name,
    config.npm_package_version,
  );

  const aadCredentials =
    config.NODE_ENV === "production" ? new DefaultAzureCredential() : undefined;

  const commonCosmosClient =
    config.NODE_ENV === "development"
      ? new CosmosClient(config.COMMON_COSMOS_CONNECTION_STRING)
      : new CosmosClient({
          aadCredentials,
          endpoint: config.COMMON_COSMOS_URI,
        });

  const commonStorageAccountClient =
    config.NODE_ENV === "development"
      ? BlobServiceClient.fromConnectionString(
          config.COMMON_STORAGE_ACCOUNT_CONNECTION_STRING,
        )
      : new BlobServiceClient(
          config.COMMON_STORAGE_ACCOUNT_URI,
          aadCredentials,
        );

  const communicationStorageAccountClient =
    config.NODE_ENV === "development"
      ? BlobServiceClient.fromConnectionString(
          config.COMMUNICATION_STORAGE_ACCOUNT_CONNECTION_STRING,
        )
      : new BlobServiceClient(
          config.COMMUNICATION_STORAGE_ACCOUNT_URI,
          aadCredentials,
        );

  const messageMetadataCosmosAdapter = new MessageMetadataCosmosAdapter(
    commonCosmosClient,
    config.COMMON_COSMOS_DATABASE_NAME,
    config.MESSAGE_METADATA_CONTAINER_NAME,
    logger,
    crypto,
  );

  const messageStatusCosmosAdapter = new MessageStatusCosmosAdapter(
    commonCosmosClient,
    config.COMMON_COSMOS_DATABASE_NAME,
    config.MESSAGE_STATUS_CONTAINER_NAME,
    logger,
  );

  const messageContentBlobAdapter = new MessageContentBlobAdapter(
    commonStorageAccountClient,
    config.MESSAGE_CONTENT_CONTAINER_NAME,
    logger,
  );

  const processingMessagePayloadStore = new BlobProcessingMessagePayloadStore(
    communicationStorageAccountClient,
    config.PROCESSING_MESSAGE_CONTAINER_NAME,
  );

  const messageCreatedQueueClient =
    config.NODE_ENV === "development"
      ? new QueueClient(
          config.COMMUNICATION_STORAGE_ACCOUNT_CONNECTION_STRING,
          config.MESSAGE_CREATED_QUEUE_NAME,
        )
      : new QueueClient(
          getQueueUrl(
            new URL(config.COMMUNICATION_STORAGE_QUEUE_URI),
            config.MESSAGE_CREATED_QUEUE_NAME,
          ),
          aadCredentials,
        );

  const messageCreatedEventPublisher = new MessageCreatedEventQueueAdapter(
    messageCreatedQueueClient,
  );

  const servicesCmsAdapter = new ServicesCmsHttpClientAdapter(
    config.APIM_BASE_URL,
    config.APIM_SUBSCRIPTION_KEY,
    logger,
  );

  const profileAdapter = new ProfileCosmosAdapter(
    commonCosmosClient,
    config.COMMON_COSMOS_DATABASE_NAME,
    config.PROFILE_CONTAINER_NAME,
  );
  const servicePreferencesAdapter = new ServicePreferencesCosmosAdapter(
    commonCosmosClient,
    config.COMMON_COSMOS_DATABASE_NAME,
    config.SERVICE_PREFERENCES_CONTAINER_NAME,
  );

  const paymentStatusAdapter = new PagoPaEcommercePaymentStatusAdapter(
    config.PAGOPA_ECOMMERCE_BASE_URL,
    config.PAGOPA_ECOMMERCE_API_KEY,
  );

  const remoteContentConfigurationRepository =
    new RCConfigurationHttpClientAdapter(config.RC_APP_BASE_URL);

  const remoteContentProxy = new RemoteContentProxyAdapter(
    new RemoteContentHTTPAdapter(logger),
    new SendHTTPAdapter(logger),
    config.PN_SERVICE_ID,
  );
  const buildLollipopHeadersUseCase = makeBuildLollipopHeadersUseCase(
    new LollipopHttpClientAdapter(
      config.LOLLIPOP_API_KEY,
      config.LOLLIPOP_API_URL,
    ),
  );

  const pagoPAEcommerceAdapter = new PagoPAEcommerceHttpClientAdapter(
    {
      apiKey: config.PAGOPA_ECOMMERCE_API_KEY,
      baseURL: config.PAGOPA_ECOMMERCE_BASE_URL,
    },
    {
      apiKey: config.PAGOPA_ECOMMERCE_UAT_API_KEY,
      baseURL: config.PAGOPA_ECOMMERCE_UAT_BASE_URL,
    },
  );

  return {
    appInfoReader,
    buildLollipopHeadersUseCase,
    commonCosmosClient,
    commonStorageAccountClient,
    logger,
    messageContentBlobAdapter,
    messageCreatedEventPublisher,
    messageMetadataCosmosAdapter,
    messageStatusCosmosAdapter,
    pagoPAEcommerceAdapter,
    paymentStatusAdapter,
    processingMessagePayloadStore,
    profileAdapter,
    remoteContentConfigurationRepository,
    remoteContentProxy,
    servicePreferencesAdapter,
    servicesCmsAdapter,
  };
};

export const createApp = (config: AppConfig): { server: FastifyInstance } => {
  const server = fastify({
    // We only enable access logs during local development.
    logger: config.NODE_ENV === "development",
  });

  const {
    appInfoReader,
    buildLollipopHeadersUseCase,
    commonCosmosClient,
    commonStorageAccountClient,
    logger,
    messageContentBlobAdapter,
    messageCreatedEventPublisher,
    messageMetadataCosmosAdapter,
    messageStatusCosmosAdapter,
    pagoPAEcommerceAdapter,
    paymentStatusAdapter,
    processingMessagePayloadStore,
    profileAdapter,
    remoteContentConfigurationRepository,
    remoteContentProxy,
    servicePreferencesAdapter,
    servicesCmsAdapter,
  } = makeAppDependencies(config);

  mountInfoHandler(server, makeGetInfoUseCase(appInfoReader));
  mountHealthcheckHandler(
    server,
    makeHealthcheckUseCase([
      new LoggerHealthcheckAdapter(logger, "logger"),
      new CosmosClientHealthcheckAdapter(commonCosmosClient, "common-cosmos"),
      new StorageBlobHealthcheckAdapter(
        commonStorageAccountClient,
        config.MESSAGE_CONTENT_CONTAINER_NAME,
        "common-storage-account",
      ),
    ]),
  );
  mountCreateMessageHandler(
    server,
    makeCreateMessageUseCase(
      messageMetadataCosmosAdapter,
      servicesCmsAdapter,
      remoteContentConfigurationRepository,
      processingMessagePayloadStore,
      messageCreatedEventPublisher,
      logger,
      undefined,
      undefined,
      config.FF_AGE_ELIGIBILITY_ENABLED,
    ),
  );
  mountGetMessageHandler(
    server,
    makeGetMessageUseCase(
      messageMetadataCosmosAdapter,
      messageStatusCosmosAdapter,
      messageContentBlobAdapter,
      servicesCmsAdapter,
      config.PN_SERVICE_ID,
      config.SERVICE_TO_RC_MAP,
    ),
  );
  mountGetMessageForServiceHandler(
    server,
    makeGetMessageForServiceUseCase(
      messageMetadataCosmosAdapter,
      messageStatusCosmosAdapter,
      messageContentBlobAdapter,
      profileAdapter,
      servicePreferencesAdapter,
      paymentStatusAdapter,
      config.MIN_APP_VERSION_WITH_READ_AUTH,
    ),
    servicesCmsAdapter,
  );
  mountGetPaymentInfoHandler(
    server,
    makeGetPaymentInfoUseCase(pagoPAEcommerceAdapter),
  );
  mountGetRemoteContentMessageHandler(
    server,
    makeGetRemoteContentMessageUseCase(
      messageMetadataCosmosAdapter,
      messageContentBlobAdapter,
      remoteContentConfigurationRepository,
      remoteContentProxy,
      buildLollipopHeadersUseCase,
      config.PN_SERVICE_ID,
      config.SERVICE_TO_RC_MAP,
      logger,
    ),
  );
  mountGetRemoteContentMessageAttachmentHandler(
    server,
    makeGetRemoteContentMessageAttachmentUseCase(
      messageMetadataCosmosAdapter,
      messageContentBlobAdapter,
      remoteContentConfigurationRepository,
      remoteContentProxy,
      buildLollipopHeadersUseCase,
      config.PN_SERVICE_ID,
      config.SERVICE_TO_RC_MAP,
    ),
  );
  mountGetMessagesByUserHandler(
    server,
    makeGetMessagesByUserUseCase(
      messageMetadataCosmosAdapter,
      messageStatusCosmosAdapter,
      messageContentBlobAdapter,
      servicesCmsAdapter,
      remoteContentConfigurationRepository,
      config.PN_SERVICE_ID,
      config.SERVICE_TO_RC_MAP,
      logger,
    ),
  );
  mountUpsertMessageStatusHandler(
    server,
    makeUpdateMessageStatusUseCase(messageStatusCosmosAdapter),
  );
  mountGetRemoteContentMessagePreconditionHandler(
    server,
    makeGetRemoteContentMessagePreconditionUseCase(
      messageMetadataCosmosAdapter,
      messageContentBlobAdapter,
      remoteContentConfigurationRepository,
      new RemoteContentProxyAdapter(
        new RemoteContentHTTPAdapter(logger),
        new SendHTTPAdapter(logger),
        config.PN_SERVICE_ID,
      ),
      makeBuildLollipopHeadersUseCase(
        new LollipopHttpClientAdapter(
          config.LOLLIPOP_API_KEY,
          config.LOLLIPOP_API_URL,
        ),
      ),
      config.SERVICE_TO_RC_MAP,
    ),
  );

  return { server };
};
