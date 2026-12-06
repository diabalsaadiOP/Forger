import { Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PROJECT_VIEW, type ProjectViewReader } from '../contracts/services.js';
import { Neo4jService } from '../graph/neo4j.service.js';
import { CurrentTeam } from '../session/current-team.js';

export type GraphSearchResult = {
  kind: 'run' | 'decision' | 'artifact';
  id: string;
  title: string;
  summary: string;
  projectId: string;
};

const SEARCH_TIMEOUT_MS = 8_000;

// Fixed Cypher: values only as parameters. Graph tools search across the team's projects, so no projectId filter.
// `coalesce(title, request)` because Run nodes may carry the run request instead of a title.
const SEARCH_CYPHER = `
MATCH (n:Run|Decision|Artifact {teamId: $teamId})
WITH n, coalesce(n.title, n.request, '') AS title, coalesce(n.summary, '') AS summary
WHERE toLower(title) CONTAINS toLower($q) OR toLower(summary) CONTAINS toLower($q)
RETURN CASE WHEN n:Run THEN 'run' WHEN n:Decision THEN 'decision' ELSE 'artifact' END AS kind,
       n.id AS id, title, summary, coalesce(n.projectId, '') AS projectId
ORDER BY title, id
LIMIT toInteger($limit)`;

@Injectable()
export class GraphSearchService {
  private readonly logger = new Logger(GraphSearchService.name);

  constructor(
    private readonly graph: Neo4jService,
    private readonly currentTeam: CurrentTeam,
    @Inject(PROJECT_VIEW) private readonly projects: ProjectViewReader,
  ) {}

  async search(projectId: string, q: string, limit: number): Promise<GraphSearchResult[]> {
    const teamId = this.currentTeam.teamId;
    if (!(await this.projects.get(teamId, projectId))) throw new NotFoundException(`Unknown project ${projectId}`);
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), SEARCH_TIMEOUT_MS);
      });
      return await Promise.race([this.graph.read<GraphSearchResult>(teamId, SEARCH_CYPHER, { q, limit }), timeout]);
    } catch (error) {
      this.logger.error(`Graph search failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException('Graph search is unavailable right now. Try again shortly.');
    } finally {
      clearTimeout(timer);
    }
  }
}
