import { validateHeaderValue } from "node:http";

import { ParseError, ResponseError } from "@homarr/common/server";
import { fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";

import type { IntegrationTestingInput } from "../base/integration";
import { Integration } from "../base/integration";
import { TestConnectionError } from "../base/test-connection/test-connection-error";
import type { TestingResult } from "../base/test-connection/test-connection-service";

import type { LlamacppStats } from "./llamacpp-types";
import {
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
  protected async testingAsync(input: IntegrationTestingInput): Promise<TestingResult> {
    // llama-server leaves /health public even when /v1/models requires an API key.
    const hasApiKey = this.hasSecretValue("apiKey");
    const response = await input.fetchAsync(this.url(hasApiKey ? "/v1/models" : "/health"), {
      headers: await this.getRequestHeadersAsync(),
      signal: AbortSignal.timeout(LLMACPP_REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      return TestConnectionError.StatusResult(response);
    }

    try {
      if (hasApiKey) {
        await parseLlamacppModelsAsync(response);
      } else {
        await parseLlamacppHealthAsync(response);
      }
    } catch (error) {
      if (error instanceof ParseError) {
        return TestConnectionError.ParseResult(error);
      }
      return TestConnectionError.UnknownResult(error);
    }

    return { success: true };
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
