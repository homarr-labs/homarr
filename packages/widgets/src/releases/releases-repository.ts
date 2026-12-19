import type { IntegrationKind, ReleaseProviderKind } from "@homarr/definitions";
import type { ReleasesVersionFilter } from "@homarr/validation/widgets/releases";

export interface ReleasesRepository {
  id: string;
  provider?: ReleaseProviderKind;
  identifier: string;
  name?: string;
  versionFilter?: ReleasesVersionFilter;
  excludePrereleases?: boolean;
  iconUrl?: string;
  providerUrl?: string;
  integrationIds?: string[];
}

export interface ReleasesRepositoryIntegration {
  id: string;
  kind: IntegrationKind;
  name: string;
  version: string;
  /** Undefined when either version has an unsupported format. */
  isUpToDate: boolean | undefined;
}
