import { app, output } from "@azure/functions";
import { DefaultAzureCredential } from "@azure/identity";
import { BlobServiceClient } from "@azure/storage-blob";
import { FiscalCode } from "@pagopa/io-functions-commons/dist/generated/definitions/v2/FiscalCode";
import { HttpsUrl } from "@pagopa/io-functions-commons/dist/generated/definitions/v2/HttpsUrl";
import { getMailerTransporter } from "@pagopa/io-functions-commons/dist/src/mailer";
import {
  ACTIVATION_COLLECTION_NAME,
  ActivationModel,
} from "@pagopa/io-functions-commons/dist/src/models/activation";
import {
  MESSAGE_COLLECTION_NAME,
  MessageModel,
} from "@pagopa/io-functions-commons/dist/src/models/message";
import {
  MESSAGE_STATUS_COLLECTION_NAME,
  MessageStatusModel,
} from "@pagopa/io-functions-commons/dist/src/models/message_status";
import {
  NOTIFICATION_COLLECTION_NAME,
  NotificationModel,
} from "@pagopa/io-functions-commons/dist/src/models/notification";
import {
  PROFILE_COLLECTION_NAME,
  ProfileModel,
} from "@pagopa/io-functions-commons/dist/src/models/profile";
import {
  SERVICE_COLLECTION_NAME,
  ServiceModel,
} from "@pagopa/io-functions-commons/dist/src/models/service";
import {
  SERVICE_PREFERENCES_COLLECTION_NAME,
  ServicesPreferencesModel,
} from "@pagopa/io-functions-commons/dist/src/models/service_preference";
import { agent } from "@pagopa/ts-commons";
import {
  AbortableFetch,
  setFetchTimeout,
  toFetch,
} from "@pagopa/ts-commons/lib/fetch";
import { Millisecond } from "@pagopa/ts-commons/lib/units";
import { Second } from "@pagopa/ts-commons/lib/units";
import * as E from "fp-ts/lib/Either";
import { pipe } from "fp-ts/lib/function";
import { HtmlToTextOptions } from "html-to-text";
import { MessageContentBlobAdapter } from "io-messages-common-legacy/adapters/message-content";
import { upsertBlobFromObject } from "io-messages-common-legacy/adapters/utils";
import { Kafka } from "kafkajs";

import { pagoPaEcommerceClient } from "./clients/pagopa-ecommerce";
import { remoteContentClient } from "./clients/remote-content";
import { makeServicesClient } from "./clients/services";
import { CreateMessage } from "./functions/CreateMessage/handler";
import { makeUpsertBlobFromObject } from "./functions/CreateMessage/utils";
import { getCreateNotificationHandler } from "./functions/CreateNotification/handler";
import { getEmailNotificationHandler } from "./functions/EmailNotification/handler";
import { GetMessage } from "./functions/GetMessage/handler";
import { canAccessMessageReadStatus } from "./functions/GetMessage/userPreferenceChecker/messageReadStatusAuth";
import { Info } from "./functions/Info/handler";
import { getOnFailedProcessMessageHandler } from "./functions/OnFailedProcessMessage/handler";
import { getProcessMessageHandler } from "./functions/ProcessMessage/handler";
import { getNotifyClient } from "./functions/WebhookNotification/client";
import { getWebhookNotificationHandler } from "./functions/WebhookNotification/handler";
import { initTelemetryClient } from "./utils/appinsights";
import { getConfigOrThrow } from "./utils/config";
import { cosmosdbInstance } from "./utils/cosmosdb";
import { CommonMessageData } from "./utils/events/message";
import { makeMessageProcessedPublisher } from "./utils/events/message-processed";
import { makeRetrieveExpandedDataFromBlob } from "./utils/with-expanded-input";

const config = getConfigOrThrow();
const {
  LOCAL_KAFKA_BROKER: localKafkaBroker,
  LOCAL_KAFKA_CONNECTION_STRING: localKafkaConnectionString,
} = config;
if (
  config.isProduction === false &&
  Boolean(localKafkaBroker) !== Boolean(localKafkaConnectionString)
) {
  throw new Error(
    "Set both LOCAL_KAFKA_BROKER and LOCAL_KAFKA_CONNECTION_STRING",
  );
}
const telemetryClient = initTelemetryClient(config);
const servicesClient = makeServicesClient(
  config.SERVICES_API_BASE_URL,
  config.SERVICES_API_SUBSCRIPTION_KEY,
);

const aadCredentials = new DefaultAzureCredential();

// ---------------------------------------------------------------------------
// Output bindings
// ---------------------------------------------------------------------------

const createdMessageOutput = output.storageQueue({
  connection: "IO_COM_STORAGE",
  queueName: config.MESSAGE_CREATED_QUEUE_NAME,
});

const emailNotificationOutput = output.storageQueue({
  connection: "IO_COM_STORAGE",
  queueName: config.NOTIFICATION_CREATED_EMAIL_QUEUE_NAME,
});

const webhookNotificationOutput = output.storageQueue({
  connection: "IO_COM_STORAGE",
  queueName: config.NOTIFICATION_CREATED_WEBHOOK_QUEUE_NAME,
});

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

const messageModel = new MessageModel(
  cosmosdbInstance.container(MESSAGE_COLLECTION_NAME),
  config.MESSAGE_CONTAINER_NAME,
);

const serviceModel = new ServiceModel(
  cosmosdbInstance.container(SERVICE_COLLECTION_NAME),
);

const messageStatusModel = new MessageStatusModel(
  cosmosdbInstance.container(MESSAGE_STATUS_COLLECTION_NAME),
);

const notificationModel = new NotificationModel(
  cosmosdbInstance.container(NOTIFICATION_COLLECTION_NAME),
);

const profileModel = new ProfileModel(
  cosmosdbInstance.container(PROFILE_COLLECTION_NAME),
);

const servicePreferencesModel = new ServicesPreferencesModel(
  cosmosdbInstance.container(SERVICE_PREFERENCES_COLLECTION_NAME),
  SERVICE_PREFERENCES_COLLECTION_NAME,
);

const activationModel = new ActivationModel(
  cosmosdbInstance.container(ACTIVATION_COLLECTION_NAME),
);

// ---------------------------------------------------------------------------
// Blob services
// ---------------------------------------------------------------------------

// Blob service for IO_COM storage (queue items, temporary processing data)
const blobServiceClientForIO = config.isProduction
  ? new BlobServiceClient(config.IO_COM_STORAGE_BLOB_ENDPOINT, aadCredentials)
  : BlobServiceClient.fromConnectionString(
      config.IO_COM_STORAGE_CONNECTION_STRING,
    );

// Blob service for message content storage (reading message body)
const blobServiceClientForMessageContent = config.isProduction
  ? new BlobServiceClient(
      config.MESSAGE_CONTENT_STORAGE_ENDPOINT,
      aadCredentials,
    )
  : BlobServiceClient.fromConnectionString(
      config.MESSAGE_CONTENT_STORAGE_CONNECTION_STRING,
    );
const blobServiceClientForMessageContentAdapter = new MessageContentBlobAdapter(
  blobServiceClientForMessageContent,
  config.MESSAGE_CONTAINER_NAME,
);

// ---------------------------------------------------------------------------
// Shared utilities
// ---------------------------------------------------------------------------

const sandboxFiscalCode = pipe(
  FiscalCode.decode(config.SANDBOX_FISCAL_CODE),
  E.getOrElseW(() => {
    throw new Error(
      "Check that the environment variable SANDBOX_FISCAL_CODE is set to a valid FiscalCode",
    );
  }),
);

const defaultWebhookUrl = pipe(
  HttpsUrl.decode(config.WEBHOOK_CHANNEL_URL),
  E.getOrElseW(() => {
    throw new Error(
      "Check that the environment variable WEBHOOK_CHANNEL_URL is set to a valid URL",
    );
  }),
);

const retrieveProcessingMessageData = makeRetrieveExpandedDataFromBlob(
  CommonMessageData,
  blobServiceClientForIO,
  config.PROCESSING_MESSAGE_CONTAINER_NAME,
);

// ---------------------------------------------------------------------------
// HTTP Trigger: Info
// ---------------------------------------------------------------------------

app.http("Info", {
  authLevel: "anonymous",
  handler: Info(blobServiceClientForMessageContent, blobServiceClientForIO),
  methods: ["GET"],
  route: "info",
});

// ---------------------------------------------------------------------------
// HTTP Trigger: CreateMessage
// ---------------------------------------------------------------------------

app.http("CreateMessage", {
  authLevel: "function",
  extraOutputs: [createdMessageOutput],
  handler: CreateMessage(
    telemetryClient,
    remoteContentClient,
    serviceModel,
    servicesClient,
    config.FF_SERVICE_DETAILS_API_ENABLED,
    messageModel,
    makeUpsertBlobFromObject(
      blobServiceClientForIO,
      config.PROCESSING_MESSAGE_CONTAINER_NAME,
    ),
    config.SANDBOX_FISCAL_CODE,
    createdMessageOutput,
  ),
  methods: ["POST"],
  route: "v1/messages/{fiscalcode?}",
});

// ---------------------------------------------------------------------------
// HTTP Trigger: GetMessage
// ---------------------------------------------------------------------------

app.http("GetMessage", {
  authLevel: "function",
  handler: GetMessage(
    serviceModel,
    messageModel,
    messageStatusModel,
    blobServiceClientForMessageContentAdapter,
    canAccessMessageReadStatus(
      profileModel,
      servicePreferencesModel,
      config.MIN_APP_VERSION_WITH_READ_AUTH,
    ),
    pagoPaEcommerceClient,
  ),
  methods: ["GET"],
  route: "v1/messages/{fiscalcode}/{id}",
});

// ---------------------------------------------------------------------------
// Queue Trigger: ProcessMessage
// ---------------------------------------------------------------------------

const messageProcessedPublisher =
  config.isProduction === false &&
  localKafkaBroker &&
  localKafkaConnectionString
    ? makeMessageProcessedPublisher(
        new Kafka({
          brokers: [localKafkaBroker],
          clientId: "services-func",
          connectionTimeout: 3000,
          requestTimeout: 5000,
          retry: { retries: 0 },
          sasl: {
            mechanism: "plain",
            password: localKafkaConnectionString,
            username: "$ConnectionString",
          },
        }),
        (blobName, payload) =>
          upsertBlobFromObject(
            blobServiceClientForIO,
            config.PROCESSING_MESSAGE_CONTAINER_NAME,
            blobName,
            payload,
          ),
      )
    : undefined;

const processedMessageDestination = messageProcessedPublisher
  ? { messageProcessedPublisher }
  : {
      processedMessageOutput: output.storageQueue({
        connection: "IO_COM_STORAGE",
        queueName: config.MESSAGE_PROCESSED_QUEUE_NAME,
      }),
    };

const processMessageHandler = getProcessMessageHandler({
  TTL_FOR_USER_NOT_FOUND: config.TTL_FOR_USER_NOT_FOUND,
  isOptInEmailEnabled: config.FF_OPT_IN_EMAIL_ENABLED,
  lActivation: activationModel,
  lMessageModel: messageModel,
  lMessageStatusModel: messageStatusModel,
  lProfileModel: profileModel,
  lServicePreferencesModel: servicePreferencesModel,
  messageContentRepository: blobServiceClientForMessageContentAdapter,
  optOutEmailSwitchDate: config.OPT_OUT_EMAIL_SWITCH_DATE,
  pendingActivationGracePeriod:
    config.PENDING_ACTIVATION_GRACE_PERIOD_SECONDS as Second,
  retrieveProcessingMessageData,
  telemetryClient,
  ...processedMessageDestination,
});

app.storageQueue("ProcessMessage", {
  connection: "IO_COM_STORAGE",
  extraOutputs: processedMessageDestination.processedMessageOutput
    ? [processedMessageDestination.processedMessageOutput]
    : [],
  handler: (queueItem, context) => processMessageHandler(context, queueItem),
  queueName: config.MESSAGE_CREATED_QUEUE_NAME,
});

// ---------------------------------------------------------------------------
// Queue Trigger: CreateNotification
// ---------------------------------------------------------------------------

const createNotificationHandler = getCreateNotificationHandler(
  notificationModel,
  defaultWebhookUrl,
  sandboxFiscalCode,
  config.EMAIL_NOTIFICATION_SERVICE_BLACKLIST,
  retrieveProcessingMessageData,
  emailNotificationOutput,
  webhookNotificationOutput,
);

app.storageQueue("CreateNotification", {
  connection: "IO_COM_STORAGE",
  extraOutputs: [emailNotificationOutput, webhookNotificationOutput],
  handler: (queueItem, context) =>
    createNotificationHandler(context, queueItem),
  queueName: config.MESSAGE_PROCESSED_QUEUE_NAME,
});

// ---------------------------------------------------------------------------
// Queue Trigger: EmailNotification
// ---------------------------------------------------------------------------

const HTML_TO_TEXT_OPTIONS: HtmlToTextOptions = {
  selectors: [
    { format: "skip", selector: "img" }, // ignore all document images
    { format: "dataTable", selector: "table.class#id" },
  ],
};

const emailNotificationHandler = getEmailNotificationHandler(
  getMailerTransporter(config),
  notificationModel,
  retrieveProcessingMessageData,
  {
    HTML_TO_TEXT_OPTIONS,
    MAIL_FROM: config.MAIL_FROM,
  },
);

app.storageQueue("EmailNotification", {
  connection: "IO_COM_STORAGE",
  handler: (queueItem, context) => emailNotificationHandler(context, queueItem),
  queueName: config.NOTIFICATION_CREATED_EMAIL_QUEUE_NAME,
});

// ---------------------------------------------------------------------------
// Queue Trigger: WebhookNotification
// ---------------------------------------------------------------------------

const DEFAULT_NOTIFY_REQUEST_TIMEOUT_MS = 10000;

const abortableFetch = AbortableFetch(agent.getHttpsFetch(process.env));
const fetchWithTimeout = setFetchTimeout(
  DEFAULT_NOTIFY_REQUEST_TIMEOUT_MS as Millisecond,
  abortableFetch,
);
const notifyApiCall = getNotifyClient(
  toFetch(fetchWithTimeout),
  config.NOTIFY_API_KEY,
);

const webhookNotificationHandler = getWebhookNotificationHandler(
  notificationModel,
  notifyApiCall,
  retrieveProcessingMessageData,
  `${config.NOTIFY_API_URL}/api/v1/notify` as HttpsUrl,
);

app.storageQueue("WebhookNotification", {
  connection: "IO_COM_STORAGE",
  handler: (queueItem, context) =>
    webhookNotificationHandler(context, queueItem),
  queueName: config.NOTIFICATION_CREATED_WEBHOOK_QUEUE_NAME,
});

// ---------------------------------------------------------------------------
// Queue Trigger: OnFailedProcessMessage
// ---------------------------------------------------------------------------

const onFailedProcessMessageHandler = getOnFailedProcessMessageHandler({
  lMessageModel: messageModel,
  lMessageStatusModel: messageStatusModel,
  messageProcessedPublisher,
  telemetryClient,
});

app.storageQueue("OnFailedProcessMessage", {
  connection: "IO_COM_STORAGE",
  handler: (queueItem, context) =>
    onFailedProcessMessageHandler(context, queueItem),
  queueName: `${config.MESSAGE_CREATED_QUEUE_NAME}-poison`,
});
