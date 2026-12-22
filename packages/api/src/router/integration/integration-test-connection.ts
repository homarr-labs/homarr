import { FlattenError } from "@homarr/common";
import { decryptSecret } from "@homarr/common/server";
import { createLogger } from "@homarr/core/infrastructure/logs";
import { ErrorWithMetadata } from "@homarr/core/infrastructure/logs/error";
import type { Integration } from "@homarr/db/schema";
import type { IntegrationKind, IntegrationSecretKind } from "@homarr/definitions";
import { getAllSecretKindOptions, getIntegrationHttpAuthDefinition, getOptionalSecretKinds } from "@homarr/definitions";
import { createIntegrationAsync } from "@homarr/integrations/factory";

const logger = createLogger({ module: "integrationTestConnection" });

type FormIntegration = Omit<Integration, "appId" | "externalUrl"> & {
  secrets: {
    kind: IntegrationSecretKind;
    value: string | null;
  }[];
};

export const testConnectionAsync = async (
  integration: FormIntegration,
  dbSecrets: {
    kind: IntegrationSecretKind;
    value: `${string}.${string}`;
  }[] = [],
) => {
  if (new Set(integration.secrets.map((secret) => secret.kind)).size !== integration.secrets.length) {
    throw new MissingSecretError();
  }

  logger.info("Testing connection", {
    integrationName: integration.name,
    integrationKind: integration.kind,
    integrationUrl: integration.url,
  });

  const decryptedDbSecrets = dbSecrets
    .map((secret) => {
      try {
        return {
          ...secret,
          value: decryptSecret(secret.value),
          source: "db" as const,
        };
      } catch (error) {
        logger.warn(
          new ErrorWithMetadata(
            "Failed to decrypt secret from database",
            {
              integrationName: integration.name,
              integrationKind: integration.kind,
              secretKind: secret.kind,
            },
            { cause: error },
          ),
        );
        return null;
      }
    })
    .filter((secret) => secret !== null);

  const formSecrets = integration.secrets
    .map((secret) => ({
      ...secret,
      // If the value is not defined in the form (because we only changed other values) we use the existing value from the db if it exists
      value: secret.value ?? decryptedDbSecrets.find((dbSecret) => dbSecret.kind === secret.kind)?.value ?? null,
      source: "form" as const,
    }))
    .filter((secret): secret is SourcedIntegrationSecret<"form"> => secret.value !== null);

  const sourcedSecrets = [...formSecrets, ...decryptedDbSecrets];
  const secretKinds = getSecretKindOption(integration, sourcedSecrets);

  // Optional secrets (for example a dashboard URL used for links) are passed along when they are set.
  const optionalSecretKinds = getOptionalSecretKinds(integration.kind).filter(
    (kind) => !secretKinds.includes(kind) && sourcedSecrets.some((secret) => secret.kind === kind),
  );

  const decryptedSecrets = [...secretKinds, ...optionalSecretKinds]
    .map((kind) => {
      const secrets = sourcedSecrets.filter((secret) => secret.kind === kind);
      // Will never be undefined because of the check before
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      if (secrets.length === 1) return secrets[0]!;

      // There will always be a matching secret because of the getSecretKindOption function
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      return secrets.find((secret) => secret.source === "form") ?? secrets[0]!;
    })
    .map(({ source: _, ...secret }) => secret);

  const { secrets: _, ...baseIntegration } = integration;

  const integrationInstance = await createIntegrationAsync({
    ...baseIntegration,
    decryptedSecrets,
    externalUrl: null,
  });

  const result = await integrationInstance.testConnectionAsync();
  if (result.success) {
    logger.info("Tested connection successfully", {
      integrationName: integration.name,
      integrationKind: integration.kind,
      integrationUrl: integration.url,
    });
  }
  return result;
};

interface SourcedIntegrationSecret<TSource extends string = "db" | "form"> {
  kind: IntegrationSecretKind;
  value: string;
  source: TSource;
}

/**
 * Returns the secret kind options of an integration kind that the given secrets satisfy.
 * Every kind of an option must be available. Kinds with selectable auth modes also require
 * the number of submitted secrets to match the option exactly, so extra secrets are rejected.
 * Shared by the connection test and by saving without a connection test.
 */
const getMatchingSecretKindOptions = (
  integrationKind: IntegrationKind,
  submittedSecretCount: number,
  availableSecretKinds: IntegrationSecretKind[],
) => {
  const requiresExactMatch = getIntegrationHttpAuthDefinition(integrationKind).type === "modes";
  return getAllSecretKindOptions(integrationKind).filter((secretKinds) => {
    if (requiresExactMatch && secretKinds.length !== submittedSecretCount) return false;
    return secretKinds.every((kind) => availableSecretKinds.includes(kind));
  });
};

/**
 * Throws a MissingSecretError unless the submitted secret kinds are unique and satisfy a secret
 * kind option with the same rule the connection test uses.
 */
export const throwIfNoMatchingSecretKindOption = (
  integrationKind: IntegrationKind,
  secretKinds: IntegrationSecretKind[],
) => {
  if (new Set(secretKinds).size !== secretKinds.length) {
    throw new MissingSecretError();
  }
  if (getMatchingSecretKindOptions(integrationKind, secretKinds.length, secretKinds).length === 0) {
    throw new MissingSecretError();
  }
};

const getSecretKindOption = (integration: FormIntegration, sourcedSecrets: SourcedIntegrationSecret[]) => {
  const matchingSecretKindOptions = getMatchingSecretKindOptions(
    integration.kind,
    integration.secrets.length,
    sourcedSecrets.map((secret) => secret.kind),
  );

  if (matchingSecretKindOptions.length === 0) {
    throw new MissingSecretError();
  }

  if (matchingSecretKindOptions.length === 1) {
    // Will never be undefined because of the check above
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    return matchingSecretKindOptions[0]!;
  }

  const onlyFormSecretsKindOptions = matchingSecretKindOptions.filter((secretKinds) =>
    secretKinds.every((secretKind) =>
      sourcedSecrets.find((secret) => secret.kind === secretKind && secret.source === "form"),
    ),
  );

  if (onlyFormSecretsKindOptions.length >= 1) {
    // If the first option is no secret it would always be selected even if we want to have a secret
    if (
      onlyFormSecretsKindOptions.length >= 2 &&
      onlyFormSecretsKindOptions.some((secretKinds) => secretKinds.length === 0)
    ) {
      return (
        // Will never be undefined because of the check above
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        onlyFormSecretsKindOptions.find((secretKinds) => secretKinds.length >= 1) ?? onlyFormSecretsKindOptions[0]!
      );
    }

    // Will never be undefined because of the check above
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    return onlyFormSecretsKindOptions[0]!;
  }

  // Will never be undefined because of the check above
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  return matchingSecretKindOptions[0]!;
};

export class MissingSecretError extends FlattenError {
  constructor() {
    super("Missing or invalid credentials for this integration", { type: "missingSecret" });
  }
}
