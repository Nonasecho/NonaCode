import type {
  ClawHubBrowseInput,
  ClawHubBrowseResult,
  ClawHubCapabilities,
  ClawHubDetail,
  ClawHubDetailInput,
  ClawHubMutationInput,
  ClawHubMutationResult,
} from '../domain/clawHub';

export interface ClawHubService {
  getCapabilities(): ClawHubCapabilities;
  browse(input: ClawHubBrowseInput): Promise<ClawHubBrowseResult>;
  loadDetail(input: ClawHubDetailInput): Promise<ClawHubDetail>;
  mutate(input: ClawHubMutationInput): Promise<ClawHubMutationResult>;
}
