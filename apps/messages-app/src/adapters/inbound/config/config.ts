import z from "zod";

// Cosmos is configured with a connection string in local development and with
// Azure credentials (account URI) in production. The NODE_ENV discriminant
// selects which set of variables is required.
const commonCosmosConfigSchema = z.discriminatedUnion("NODE_ENV", [
  z.object({
    COMMON_COSMOS_CONNECTION_STRING: z.string().min(1),
    NODE_ENV: z.literal("development"),
  }),
  z.object({
    COMMON_COSMOS_URI: z.url(),
    NODE_ENV: z.literal("production"),
  }),
]);

// Storage Account is configured with a connection string in local development and with
// Azure credentials (account URI) in production. The NODE_ENV discriminant
// selects which set of variables is required.
const commonStorageAccountConfigSchema = z.discriminatedUnion("NODE_ENV", [
  z.object({
    COMMON_STORAGE_ACCOUNT_CONNECTION_STRING: z.string().min(1),
    NODE_ENV: z.literal("development"),
  }),
  z.object({
    COMMON_STORAGE_ACCOUNT_URI: z.url(),
    NODE_ENV: z.literal("production"),
  }),
]);

// Storage Account is configured with a connection string in local development and with
// Azure credentials (account URI) in production. The NODE_ENV discriminant
// selects which set of variables is required.
const communicationStorageAccountConfigSchema = z.discriminatedUnion(
  "NODE_ENV",
  [
    z.object({
      COMMUNICATION_STORAGE_ACCOUNT_CONNECTION_STRING: z.string().min(1),
      NODE_ENV: z.literal("development"),
    }),
    z.object({
      COMMUNICATION_STORAGE_ACCOUNT_URI: z.url(),
      COMMUNICATION_STORAGE_QUEUE_URI: z.url(),
      NODE_ENV: z.literal("production"),
    }),
  ],
);

const localKafkaConfigSchema = z.union([
  z.object({
    LOCAL_KAFKA_BROKER: z.string().min(1),
    LOCAL_KAFKA_CONNECTION_STRING: z.string().min(1),
    MESSAGE_PROCESSED_QUEUE_NAME: z
      .string()
      .min(3)
      .default("message-processed"),
    NODE_ENV: z.literal("development"),
  }),
  z.object({
    LOCAL_KAFKA_BROKER: z.undefined().optional(),
    LOCAL_KAFKA_CONNECTION_STRING: z.undefined().optional(),
    NODE_ENV: z.literal("development"),
  }),
  z.object({ NODE_ENV: z.literal("production") }),
]);

const serviceToRCConfigMapSchema = z.preprocess(
  (input) => {
    if (typeof input === "string") {
      try {
        return JSON.parse(input);
      } catch {
        // If the input is not  valid JSON, we simply return it in order to make
        // the next zod's step fails with a well structured error.
        return input;
      }
    }
    return input;
  },
  z.record(z.ulid(), z.ulid()).transform((obj) => new Map(Object.entries(obj))),
);
export type ServiceToRCConfigMap = z.infer<typeof serviceToRCConfigMapSchema>;

const baseConfigSchema = z.object({
  APIM_BASE_URL: z.url().transform((val) => new URL(val)),
  APIM_SUBSCRIPTION_KEY: z.string().min(1),
  COMMON_COSMOS_DATABASE_NAME: z.string().min(2),
  FF_AGE_ELIGIBILITY_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  HOST: z.ipv4(),
  LOLLIPOP_API_KEY: z.string().min(1),
  LOLLIPOP_API_URL: z.url().transform((val) => new URL(val)),
  MESSAGE_CONTENT_CONTAINER_NAME: z.string().min(3),
  MESSAGE_CREATED_QUEUE_NAME: z.string().min(3),
  MESSAGE_METADATA_CONTAINER_NAME: z.string().min(3),
  MESSAGE_STATUS_CONTAINER_NAME: z.string().min(3),
  PAGOPA_ECOMMERCE_API_KEY: z.string().min(1),
  PAGOPA_ECOMMERCE_BASE_URL: z.url().transform((val) => new URL(val)),
  PAGOPA_ECOMMERCE_UAT_API_KEY: z.string().min(1),
  PAGOPA_ECOMMERCE_UAT_BASE_URL: z.url().transform((val) => new URL(val)),
  PN_SERVICE_ID: z.string().min(1),
  PORT: z.coerce.number().int().min(1025).max(65_535), // Read as string, parsed as integer.
  PROCESSING_MESSAGE_CONTAINER_NAME: z.string().min(3),
  RC_APP_BASE_URL: z.url().transform((val) => new URL(val)),
  SERVICE_TO_RC_MAP: serviceToRCConfigMapSchema,
  npm_package_name: z.string().min(3),
  npm_package_version: z.string().min(5),
});

// The env is flat, so we intersect the base config with the cosmos
// discriminated union instead of nesting it.
export const configSchema = baseConfigSchema
  .and(commonCosmosConfigSchema)
  .and(commonStorageAccountConfigSchema)
  .and(communicationStorageAccountConfigSchema)
  .and(localKafkaConfigSchema);
export type AppConfig = z.TypeOf<typeof configSchema>;
