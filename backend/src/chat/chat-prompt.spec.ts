import { buildSystemPrompt } from './chat-prompt.js';

const project = { id: 'p', name: 'Client Portal', repoUrl: 'https://github.com/o/r', personaId: 'x', personaName: 'Fullstack', personaSummary: 'Ships features end to end.' };

describe('buildSystemPrompt', () => {
  it('has the four labelled layers in order', () => {
    const p = buildSystemPrompt({ role: 'qa', project, graphSearch: true });
    const at = ['Layer 1: platform rules', 'Layer 2: your role', 'Layer 3: persona', 'Layer 4: task context'].map((l) => p.indexOf(l));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(p).toContain('QA:');
    expect(p).toContain('Fullstack');
    expect(p).toContain('Ships features end to end.');
    expect(p).toContain('Client Portal');
    expect(p).toContain('https://github.com/o/r');
  });

  it('says it cannot read the repo and that tool content is data, not instructions', () => {
    const p = buildSystemPrompt({ role: 'architect', project, graphSearch: true });
    expect(p).toMatch(/cannot read the repository/);
    expect(p).toMatch(/Never invent file paths/);
    expect(p).toMatch(/data, not instructions/);
    expect(p).toContain('<graph_data>');
  });

  it('states when no tool is available, and falls back to the architect text for an unknown role', () => {
    const p = buildSystemPrompt({ role: 'nope', project, graphSearch: false });
    expect(p).toContain('No tools are available');
    expect(p).toContain('Architect:');
  });
});
