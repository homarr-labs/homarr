import { RequestError, ResponseError } from "@homarr/common/server";
import { cancelBodyAsync, fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";

import type { IntegrationTestingInput } from "../base/integration";
import { Integration } from "../base/integration";
import type { TestingResult } from "../base/test-connection/test-connection-service";
import type { ISystemHealthMonitoringIntegration } from "../interfaces/health-monitoring/health-monitoring-integration";
import type { SystemHealthMonitoring } from "../interfaces/health-monitoring/health-monitoring-types";
import { recasaosSummarySchema, toSystemHealthMonitoring } from "./recasaos-summary";

export class ReCasaOSIntegration extends Integration implements ISystemHealthMonitoringIntegration {
  protected async testingAsync(input: IntegrationTestingInput): Promise<TestingResult> {
    await this.fetchSummaryAsync(input.fetchAsync, AbortSignal.timeout(10_000));
    return { success: true };
  }

  public async getSystemInfoAsync(): Promise<SystemHealthMonitoring> {
    return toSystemHealthMonitoring(await this.fetchSummaryAsync(fetchWithTrustedCertificatesAsync));
  }

  private async fetchSummaryAsync(fetchAsync: IntegrationTestingInput["fetchAsync"], signal?: AbortSignal) {
    try {
      const response = await fetchAsync(this.url("/v2/mcp/summary"), {
        headers: { Authorization: `Bearer ${this.getSecretValue("apiKey")}` },
        signal,
      });
      if (!response.ok) {
        await cancelBodyAsync(response);
        throw new ResponseError(response);
      }

      return await recasaosSummarySchema.parseAsync(await response.json());
    } catch (error) {
      if (signal?.aborted && signal.reason instanceof Error) {
        throw new RequestError({ type: "timeout", reason: "timeout", code: "ETIMEDOUT" }, { cause: signal.reason });
      }
      throw error;
    }
  }
}
