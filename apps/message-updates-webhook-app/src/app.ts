import type { AppInsightsTelemetryClient } from "@pagopa/hexagonal-core/adapters/logger";
import type { FastifyInstance } from "fastify";

import { SeverityNumber, logs } from "@opentelemetry/api-logs";
import { emitCustomEvent } from "@pagopa/azure-tracing/logger";
import { makeApplicationInsightsLogger } from "@pagopa/hexagonal-core/adapters/logger";
import fastify from "fastify";

import { AppConfig } from "./adapters/inbound/config/config.js";
import { mountInfoHandler } from "./adapters/inbound/fastify/info.handler.js";
import { PackageJsonAppInfoReader } from "./adapters/outbound/package-json/package-json-app-info-reader.js";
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
  const client = makeTelemetryClient(
    logs.getLogger("io-message-updates-webhook-app"),
  );

  const logger = makeApplicationInsightsLogger({
    baseProperties: { service: "io-message-updates-webhook-app" },
    client,
  });

  const appInfoReader = new PackageJsonAppInfoReader(
    config.npm_package_name,
    config.npm_package_version,
  );

  return {
    appInfoReader,
    logger,
  };
};

export const createApp = (config: AppConfig): { server: FastifyInstance } => {
  const server = fastify({
    // We only enable access logs during local development.
    logger: config.NODE_ENV === "development",
  });

  const { appInfoReader } = makeAppDependencies(config);

  mountInfoHandler(server, makeGetInfoUseCase(appInfoReader));

  return { server };
};
