import z from "zod";

const baseConfigSchema = z.object({
  APPLICATIONINSIGHTS_CONNECTION_STRING: z.string().min(1),
  HOST: z.ipv4(),
  NODE_ENV: z.enum(["development", "production"]),
  PORT: z.coerce.number().int().min(1025).max(65_535), // Read as string, parsed as integer.
  npm_package_name: z.string().min(3),
  npm_package_version: z.string().min(5),
});

// The env is flat, so we intersect the base config with the cosmos
// discriminated union instead of nesting it.
export const configSchema = baseConfigSchema;
export type AppConfig = z.TypeOf<typeof configSchema>;
