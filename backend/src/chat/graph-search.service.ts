import { Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PROJECT_LOOKUP, PROJECT_VIEW, type ProjectLookup, type ProjectViewReader } from '../contracts/services.js';
import { Neo4jService } from '../graph/neo4j.service.js';
import { CurrentTeam } from '../session/current-team.js';

export type GraphSearchResult = {
  kind: 'run' | 'decision' | 'artifact' | 'conversation';
  id: string;
  title: string;
  summary: string;
  projectId: string;
  /** The run the node belongs to (a run's own id for Run nodes); '' when the node does not carry one. */
  runId: string;
};

const SEARCH_TIMEOUT_MS = 8_000;
const MAX_TERMS = 6;

/**
 * The words of a query: lowercase, split on anything that is not a letter or digit, one-letter words dropped, no repeats, at most 6.
 * A model asks in sentences ("503 health readiness checks"), and no title contains that whole phrase, so match word by word.
 */
export function searchTerms(q: string): string[] {
  const words = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  return [...new Set(words)].slice(0, MAX_TERMS);
}

// Fixed Cypher: values only as parameters. `$projectId` is '' to search across the team's projects, or one project id to scope it.
// `coalesce(title, request)` because Run nodes may carry the run request instead of a title.
// A node matches when it contains at least one term; the more terms it contains, the higher it ranks.
const SEARCH_CYPHER = `
MATCH (n:Run|Decision|Artifact|Conversation {teamId: $teamId})
WHERE NOT n:Conversation OR n.useful = true
WITH n, coalesce(n.title, n.request, '') AS title, coalesce(n.summary, '') AS summary
WITH n, title, summary, [t IN $terms WHERE toLower(title) CONTAINS t OR toLower(summary) CONTAINS t] AS hits
WHERE size(hits) > 0 AND ($projectId = '' OR n.projectId = $projectId)
RETURN CASE WHEN n:Run THEN 'run' WHEN n:Decision THEN 'decision' WHEN n:Conversation THEN 'conversation' ELSE 'artifact' END AS kind,
       n.id AS id, title, summary, coalesce(n.projectId, '') AS projectId,
       CASE WHEN n:Run THEN n.id ELSE coalesce(n.runId, '') END AS runId
ORDER BY size(hits) DESC, title, id
LIMIT toInteger($limit)`;

@Injectable()
export class GraphSearchService {
  private readonly logger = new Logger(GraphSearchService.name);

  constructor(
    private readonly graph: Neo4jService,
    private readonly currentTeam: CurrentTeam,
    @Inject(PROJECT_VIEW) private readonly projects: ProjectViewReader,
    @Inject(PROJECT_LOOKUP) private readonly lookup: ProjectLookup,
  ) {}

  /** Project chat: 404 for an unknown project, then the team-wide search. */
  async search(projectId: string, q: string, limit: number): Promise<GraphSearchResult[]> {
    if (!(await this.projects.get(this.currentTeam.teamId, projectId))) throw new NotFoundException(`Unknown project ${projectId}`);
    return this.searchTeam(q, limit);
  }

  /** id to name of every project of the team, to label graph results. Empty when the lookup fails. */
  async projectNames(): Promise<Map<string, string>> {
    try {
      return new Map((await this.lookup.list(this.currentTeam.teamId)).map((p) => [p.id, p.name]));
    } catch {
      return new Map();
    }
  }

  /** Team-wide search, or one project's nodes when `scopeProjectId` is given. Throws 503 when Neo4j fails. */
  async searchTeam(q: string, limit: number, scopeProjectId = ''): Promise<GraphSearchResult[]> {
    const teamId = this.currentTeam.teamId;
    const terms = searchTerms(q);
    if (terms.length === 0) return [];
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), SEARCH_TIMEOUT_MS);
      });
      return await Promise.race([this.graph.read<GraphSearchResult>(teamId, SEARCH_CYPHER, { terms, limit, projectId: scopeProjectId }), timeout]);
    } catch (error) {
      this.logger.error(`Graph search failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException('Graph search is unavailable right now. Try again shortly.');
    } finally {
      clearTimeout(timer);
    }
  }
}
