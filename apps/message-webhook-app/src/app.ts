import type { AppInsightsTelemetryClient } from "@pagopa/hexagonal-core/adapters/logger";
import type { FastifyInstance } from "fastify";

import { CosmosClient } from "@azure/cosmos";
import { DefaultAzureCredential } from "@azure/identity";
import { SeverityNumber, logs } from "@opentelemetry/api-logs";
import { emitCustomEvent } from "@pagopa/azure-tracing/logger";
import { makeApplicationInsightsLogger } from "@pagopa/hexagonal-core/adapters/logger";
import fastify from "fastify";

import { AppConfig } from "./adapters/inbound/config/config.js";
import { mountGetWebhookHandler } from "./adapters/inbound/fastify/get-webhook.handler.js";
import { mountInfoHandler } from "./adapters/inbound/fastify/info.handler.js";
import { PackageJsonAppInfoReader } from "./adapters/outbound/package-json/package-json-app-info-reader.js";
import { WebhookCosmosAdapter } from "./adapters/outbound/webhook/webhook.adapter.js";
import { WebhookBlocksArchiveCosmosAdapter } from "./adapters/outbound/webhook/webhook-blocks-archive.adapter.js";
import { makeGetWebhookUseCase } from "./application/use-cases/get-webhook.use-case.js";
import { makeGetInfoUseCase } from "./application/use-cases/info.use-case.js";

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
  const client = makeTelemetryClient(logs.getLogger("io-message-webhook-app"));

  const logger = makeApplicationInsightsLogger({
    baseProperties: { service: "io-message-webhook-app" },
    client,
  });

  const appInfoReader = new PackageJsonAppInfoReader(
    config.npm_package_name,
    config.npm_package_version,
  );

  const cosmosClient =
    config.NODE_ENV === "development"
      ? new CosmosClient(config.COMMON_COSMOS_CONNECTION_STRING)
      : new CosmosClient({
          aadCredentials: new DefaultAzureCredential(),
          endpoint: config.COMMON_COSMOS_URI,
        });
  const webhookRepository = new WebhookCosmosAdapter(
    cosmosClient,
    config.COMMON_COSMOS_DATABASE_NAME,
    config.WEBHOOK_CONTAINER_NAME,
    logger,
  );
  const archiveRepository = new WebhookBlocksArchiveCosmosAdapter(
    cosmosClient,
    config.COMMON_COSMOS_DATABASE_NAME,
    config.WEBHOOK_BLOCKS_ARCHIVE_CONTAINER_NAME,
    logger,
  );

  return {
    appInfoReader,
    archiveRepository,
    logger,
    webhookRepository,
  };
};

export const createApp = (config: AppConfig): { server: FastifyInstance } => {
  const server = fastify({
    // We only enable access logs during local development.
    logger: config.NODE_ENV === "development",
  });

  const { appInfoReader, archiveRepository, webhookRepository } =
    makeAppDependencies(config);

  mountInfoHandler(server, makeGetInfoUseCase(appInfoReader));
  mountGetWebhookHandler(
    server,
    makeGetWebhookUseCase(webhookRepository, archiveRepository),
  );

  return { server };
};
