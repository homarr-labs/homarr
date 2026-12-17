import { validateHeaderValue } from "node:http";
import { errors } from "undici";

import { ParseError, RequestError, ResponseError } from "@homarr/common/server";
import { fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";

import type { IntegrationTestingInput } from "../base/integration";
import { Integration } from "../base/integration";
import { TestConnectionError } from "../base/test-connection/test-connection-error";
import type { TestingResult } from "../base/test-connection/test-connection-service";

import type { LlamacppStats } from "./llamacpp-types";
import {
  llamacppPropsSchema,
  mapContextUsage,
  mapLlamacppModel,
  mapLlamacppPerRequest,
  mapLlamacppStats,
  mapSlotsSummary,
  parseLlamacppHealthAsync,
  parseLlamacppMetricsAsync,
  parseLlamacppModelsAsync,
  parseLlamacppSlotsAsync,
} from "./llamacpp-types";

const LLMACPP_REQUEST_TIMEOUT_MS = 10_000;

export class LlamacppIntegration extends Integration {
  protected async testingAsync(input: Pick<IntegrationTestingInput, "fetchAsync">): Promise<TestingResult> {
    const signal = AbortSignal.timeout(LLMACPP_REQUEST_TIMEOUT_MS);
    if (this.hasSecretValue("apiKey")) {
      return await this.testApiKeyAsync(input.fetchAsync, signal);
    }

    const response = await input.fetchAsync(this.url("/health"), { signal });
    if (!response.ok) {
      return TestConnectionError.StatusResult(response);
    }

    try {
      await parseLlamacppHealthAsync(response);
    } catch (error) {
      if (error instanceof ParseError) {
        return TestConnectionError.ParseResult(error);
      }
      return TestConnectionError.UnknownResult(error);
    }

    return { success: true };
  }

  private async testApiKeyAsync(fetchAsync: IntegrationTestingInput["fetchAsync"], signal: AbortSignal) {
    // With no model query, GET /props reads router-wide properties without loading a model.
    const url = this.url("/props");
    const options = { signal, redirect: "manual", cache: "no-store" } as const;
    try {
      const response = await fetchAsync(url, { ...options, headers: await this.getRequestHeadersAsync() });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 401 || response.status === 403) {
          return TestConnectionError.UnauthorizedResult(response.status);
        }
        return TestConnectionError.CredentialVerificationUnavailableResult();
      }

      const properties: unknown = await response.json();
      if (!llamacppPropsSchema.safeParse(properties).success) {
        return TestConnectionError.CredentialVerificationUnavailableResult();
      }

      // A successful response alone cannot verify a key when authentication is disabled.
      const anonymousResponse = await fetchAsync(url, options);
      await anonymousResponse.body?.cancel().catch(() => undefined);
      if (anonymousResponse.status !== 401 && anonymousResponse.status !== 403) {
        return TestConnectionError.CredentialVerificationUnavailableResult();
      }

      return { success: true } as const;
    } catch (error) {
      if (signal.aborted && signal.reason instanceof Error) {
        throw new RequestError({ type: "timeout", reason: "timeout", code: "ETIMEDOUT" }, { cause: signal.reason });
      }
      if (error instanceof SyntaxError) return TestConnectionError.CredentialVerificationUnavailableResult();
      if (error instanceof TypeError && error.cause instanceof errors.SocketError) {
        throw new RequestError({ type: "connection", reason: "reset", code: "ECONNRESET" }, { cause: error });
      }
      throw error;
    }
  }

  public async getStatsAsync(): Promise<LlamacppStats> {
    const options = { headers: await this.getRequestHeadersAsync(), timeout: LLMACPP_REQUEST_TIMEOUT_MS };
    const [healthResponse, modelsResponse] = await Promise.all([
      fetchWithTrustedCertificatesAsync(this.url("/health"), options),
      fetchWithTrustedCertificatesAsync(this.url("/v1/models"), options),
    ]);

    if (!healthResponse.ok) {
      throw new ResponseError(healthResponse);
    }
    if (!modelsResponse.ok) {
      throw new ResponseError(modelsResponse);
    }

    const [health, models] = await Promise.all([
      parseLlamacppHealthAsync(healthResponse),
      parseLlamacppModelsAsync(modelsResponse),
    ]);
    const firstModelId = models.data[0]?.id;

    const [metricsResponse, slotsResponse] = await Promise.all([
      fetchWithTrustedCertificatesAsync(this.url("/metrics", { model: firstModelId }), options),
      // /slots is not present on every build; a missing endpoint degrades to no context usage.
      fetchWithTrustedCertificatesAsync(this.url("/slots", { model: firstModelId }), options).catch(() => null),
    ]);

    // /metrics only exists when llama-server was started with --metrics; a non-OK
    // response (typically 501 Not Implemented) degrades to no rate counters instead
    // of dropping the health and model data that the other endpoints still provide.
    const metricsAvailable = metricsResponse.ok;

    const [metrics, slots] = await Promise.all([
      metricsAvailable ? parseLlamacppMetricsAsync(metricsResponse) : Promise.resolve([]),
      slotsResponse?.ok ? parseLlamacppSlotsAsync(slotsResponse) : Promise.resolve(null),
    ]);

    const firstModel = models.data[0] ? mapLlamacppModel(models.data[0]) : null;
    const contextUsage = mapContextUsage(slots);
    const slotsSummary = mapSlotsSummary(slots);
    const perRequest = mapLlamacppPerRequest(slots);

    return mapLlamacppStats(health, firstModel, metrics, contextUsage, slotsSummary, perRequest);
  }

  private async getRequestHeadersAsync() {
    const { headers } = await this.getHttpAuthenticationAsync();
    if (headers.Authorization !== undefined) {
      // Undici's error for an invalid header can include the header value.
      validateHeaderValue("Authorization", headers.Authorization);
    }
    return headers;
  }
}
