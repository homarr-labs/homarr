import type { fetch as undiciFetch } from "undici";

import { ResponseError } from "@homarr/common/server";
import { cancelBodyAsync, fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";

import type { IntegrationTestingInput } from "../base/integration";
import { Integration } from "../base/integration";
import { TestConnectionError } from "../base/test-connection/test-connection-error";
import type { TestingResult } from "../base/test-connection/test-connection-service";
import type { ISystemHealthMonitoringIntegration } from "../interfaces/health-monitoring/health-monitoring-integration";
import type { SystemHealthMonitoring } from "../interfaces/health-monitoring/health-monitoring-types";
import { recasaosSummarySchema, toSystemHealthMonitoring } from "./recasaos-summary";

export class ReCasaOSIntegration extends Integration implements ISystemHealthMonitoringIntegration {
  protected async testingAsync(input: IntegrationTestingInput): Promise<TestingResult> {
    const response = await this.fetchSummaryAsync(input.fetchAsync);
    if (!response.ok) return TestConnectionError.StatusResult(response);

    await recasaosSummarySchema.parseAsync(await response.json());
    return { success: true };
  }

  public async getSystemInfoAsync(): Promise<SystemHealthMonitoring> {
    const response = await this.fetchSummaryAsync(fetchWithTrustedCertificatesAsync);
    if (!response.ok) throw new ResponseError(response);

    return toSystemHealthMonitoring(await recasaosSummarySchema.parseAsync(await response.json()));
  }

  private async fetchSummaryAsync(fetchAsync: typeof undiciFetch) {
    const response = await fetchAsync(this.url("/v2/mcp/summary"), {
      headers: { Authorization: `Bearer ${this.getSecretValue("apiKey")}` },
    });
    if (!response.ok) await cancelBodyAsync(response);
    return response;
  }
}
