import { ResponseError } from "@homarr/common/server";
import { fetchWithTrustedCertificatesAsync } from "@homarr/core/infrastructure/http";

import type { IntegrationHttpAuthentication } from "../http-auth";
import type { IntegrationTestingInput } from "../base/integration";
import { Integration } from "../base/integration";
import { TestConnectionError } from "../base/test-connection/test-connection-error";
import type { TestingResult } from "../base/test-connection/test-connection-service";
import {
  isCompletedSpeedtestResult,
  speedtestTrackerLatestResultEnvelopeSchema,
  speedtestTrackerResultsCollectionSchema,
  speedtestTrackerStatsEnvelopeSchema,
} from "./speedtest-tracker-types";
import type {
  SpeedtestTrackerDashboardData,
  SpeedtestTrackerResult,
  SpeedtestTrackerStats,
} from "./speedtest-tracker-types";

// A week of tests every 30 minutes (336), the widget's longest range. Speedtest Tracker allows up to 500 per page.
const RECENT_RESULTS_LIMIT = 400;

// Speedtest Tracker reads page[size] since November 2025; earlier versions also need per_page as the upper limit
const createPageQuery = (size: number) => ({ "page[size]": String(size), per_page: String(size) });

export class SpeedtestTrackerIntegration extends Integration {
  public async getHttpAuthenticationAsync(): Promise<IntegrationHttpAuthentication> {
    return { headers: this.getAuthHeaders(), redactValues: [] };
  }

  protected async testingAsync(input: IntegrationTestingInput): Promise<TestingResult> {
    // The results list also answers on a fresh install, where /results/latest returns 404
    const response = await input.fetchAsync(this.url("/api/v1/results", createPageQuery(1)), {
      headers: this.getAuthHeaders(),
    });

    if (!response.ok) {
      return TestConnectionError.StatusResult(response);
    }

    return { success: true };
  }

  public async getLatestResultAsync(): Promise<SpeedtestTrackerResult | null> {
    const response = await this.getAsync("/api/v1/results/latest");

    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }

    if (!response.ok) {
      throw new ResponseError(response);
    }

    return speedtestTrackerLatestResultEnvelopeSchema.parse(await response.json()).data;
  }

  public async getStatsAsync(): Promise<SpeedtestTrackerStats | null> {
    const response = await this.getAsync("/api/v1/stats");

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ResponseError(response);
    }

    const stats = speedtestTrackerStatsEnvelopeSchema.parse(await response.json()).data;
    return stats.total_results > 0 ? stats : null;
  }

  /** The newest tests of any status, newest first. */
  public async getRecentResultsAsync(limit: number): Promise<SpeedtestTrackerResult[]> {
    let response = await this.getAsync("/api/v1/results", { ...createPageQuery(limit), sort: "-created_at" });

    // API_MAX_RESULTS (500 by default) can lower the largest page Speedtest Tracker accepts, and a larger page
    // size fails with 422. Without a page size it returns its default page, which it keeps within that limit.
    if (response.status === 422) {
      await response.body?.cancel().catch(() => undefined);
      response = await this.getAsync("/api/v1/results", { sort: "-created_at" });
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new ResponseError(response);
    }

    return speedtestTrackerResultsCollectionSchema.parse(await response.json()).data;
  }

  public async getDashboardDataAsync(): Promise<SpeedtestTrackerDashboardData> {
    let stats: SpeedtestTrackerStats | null = null;
    let recentResults: SpeedtestTrackerResult[] = [];
    let failure: { error: unknown } | undefined;

    // Sequential on purpose. Every API request updates one shared rate-limit row, and on SQLite with
    // the default database cache, concurrent requests can fail at once with "database is locked" (HTTP 500).
    try {
      stats = await this.getStatsAsync();
    } catch (error) {
      failure = { error };
    }

    try {
      recentResults = await this.getRecentResultsAsync(RECENT_RESULTS_LIMIT);
    } catch (error) {
      failure ??= { error };
    }

    if (failure && stats === null && recentResults.length === 0) throw failure.error;

    return {
      latestResult: recentResults.find(isCompletedSpeedtestResult) ?? null,
      stats,
      recentResults,
      ...(failure && { isPartial: true }),
    };
  }

  private async getAsync(path: `/api/v1/${string}`, queryParams?: Record<string, string>) {
    return await fetchWithTrustedCertificatesAsync(this.url(path, queryParams), {
      headers: this.getAuthHeaders(),
    });
  }

  private getAuthHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.getSecretValue("apiKey")}`,
      Accept: "application/json",
    };
  }
}
