import { FiscalCode } from "@pagopa/hexagonal-core";
import { ok } from "neverthrow";
import { describe, expect, test, vi } from "vitest";

import { CreateOrUpdateInstallationRepository } from "../../installation";
import { makeCreateOrUpdateInstallationUseCase } from "../create-or-update-installation";

const fiscalCode = "LVTEST00A00A197X" as FiscalCode;
const fiscalCodeHash =
  "ab49971d48f7405ff72c4bd595a29793c2cf77fbc68a9db07e0b9d236c85c7b4";

describe("CreateOrUpdateInstallationUseCase", () => {
  test("maps the installation to the notification queue message", async () => {
    const repository: CreateOrUpdateInstallationRepository = {
      createOrUpdateInstallation: vi.fn().mockResolvedValue(ok("message-id")),
    };
    const useCase = makeCreateOrUpdateInstallationUseCase(repository);

    await expect(
      useCase({
        fiscalCode,
        installation: {
          platform: "fcmv1",
          pushChannel: "push-channel",
        },
      }),
    ).resolves.toEqual(ok("message-id"));

    expect(repository.createOrUpdateInstallation).toHaveBeenCalledWith({
      installationId: fiscalCodeHash,
      kind: "CreateOrUpdateInstallation",
      platform: "fcmv1",
      pushChannel: "push-channel",
      tags: [fiscalCodeHash],
    });
  });
});
