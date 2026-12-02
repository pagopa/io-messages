import { mountInfoHandler } from "./adapters/inbound/functions/info.handler.js";
import { PackageJsonAppInfoReader } from "./adapters/outbound/package-json/package-json-app-info-reader.js";
import { makeGetInfoUseCase } from "./application/use-cases/info.use-case.js";

const appInfoReader = new PackageJsonAppInfoReader(
  new URL("../package.json", import.meta.url),
);

mountInfoHandler(makeGetInfoUseCase(appInfoReader));
